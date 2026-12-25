import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { createDatabase } from "../src/db.js";
import { migrations, runMigrations } from "../src/migrations.js";
import { reveal, seal } from "../src/privateFields.js";
import { createTestApp, signUpCustomer, validCustomer } from "../test-support/helpers.js";

test("fields use fresh nonces and reject altered ciphertext, plaintext and column swaps", (t) => {
  const db = createDatabase(":memory:");
  t.after(() => db.close());
  const value = "İstanbul, Orta Mahallesi";
  const first = seal(db, "delivery_address", value);
  assert.notEqual(first, seal(db, "delivery_address", value));
  assert.equal(reveal(db, "delivery_address", first), value);
  assert.throws(() => reveal(db, "billing_address", first));
  assert.throws(() => reveal(db, "delivery_address", value));
  const changed = first.slice(0, 27) + (first[27] === "X" ? "Y" : "X") + first.slice(28);
  assert.throws(() => reveal(db, "delivery_address", changed));
});

test("registration and checkout encrypt every stored copy but the buyer can read the invoice", async (t) => {
  const { app, db } = createTestApp();
  t.after(() => db.close());
  const buyer = await signUpCustomer(app);
  await buyer.put("/api/cart/items/p-101").send({ quantity: 1 }).expect(200);
  const invoice = { type: "corporate", name: "Example Ltd", taxId: "7384512903", taxOffice: "Kadikoy",
    billingAddress: "Example Sokak 193" };
  const payment = { cardNumber: "4242424242424242", cardHolder: "Example Customer", expiryMonth: 1, expiryYear: 2099, cvc: "123" };
  const { body } = await buyer.post("/api/checkout").set("Idempotency-Key", "private-fields-test")
    .send({ payment, invoice }).expect(201);
  const result = await buyer.get(`/api/orders/${body.order.id}/invoice`).expect(200);
  assert.equal(result.body.invoice.buyer.taxId, invoice.taxId);
  assert.equal(result.body.invoice.buyer.address, invoice.billingAddress);
  assert.equal(result.body.invoice.deliveryAddress, validCustomer().homeAddress);
  const { tax_id, home_address } = db.prepare("SELECT * FROM users").get();
  assert.equal(reveal(db, "tax_id", tax_id), validCustomer().taxId);
  assert.equal(reveal(db, "home_address", home_address), validCustomer().homeAddress);
  const file = db.serialize();
  for (const plain of [validCustomer().taxId, validCustomer().homeAddress, invoice.billingAddress, invoice.taxId, invoice.taxOffice]) {
    assert.equal(file.includes(Buffer.from(plain)), false);
  }
});

test("v18 migration replaces old tax IDs and addresses on disk. Missing or wrong production keys fail closed", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-pii-"));
  const file = join(dir, "old.sqlite");
  const env = { DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY, NODE_ENV: process.env.NODE_ENV };
  t.after(() => {
    for (const [name, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const old = new Database(file);
  runMigrations(old, migrations.filter(({ version }) => version <= 18));
  old.exec(`
    INSERT INTO users (name, email, tax_id, home_address, password_hash)
      VALUES ('Buyer', 'buyer@example.test', '7865123490', 'Legacy road 93', 'h');
    INSERT INTO saved_addresses(user_id, title, full_name, address_line, phone)
      VALUES (1, 'Office', 'Buyer', 'Legacy road 93', '5553798712');
    INSERT INTO orders(user_id, delivery_address, billing_address, billing_tax_id)
      VALUES (1, 'Legacy road 93', 'Old HQ 71', '11022233344');
  `);
  old.close();
  process.env.NODE_ENV = "production";
  delete process.env.DATA_ENCRYPTION_KEY;
  assert.throws(() => createDatabase(file), /DATA_ENCRYPTION_KEY/);
  process.env.DATA_ENCRYPTION_KEY = "malformed";
  assert.throws(() => createDatabase(file), /32 random bytes/);
  const key = randomBytes(32).toString("base64");
  process.env.DATA_ENCRYPTION_KEY = key;
  createDatabase(file).close();
  process.env.DATA_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  assert.throws(() => createDatabase(file), /original DATA_ENCRYPTION_KEY/);
  process.env.DATA_ENCRYPTION_KEY = key;
  const db = createDatabase(file);
  const row = db.prepare("SELECT * FROM orders").get();
  assert.equal(row.billing_tax_id, null);
  assert.equal(reveal(db, "billing_tax_id_encrypted", row.billing_tax_id_encrypted), "11022233344");
  assert.equal(reveal(db, "delivery_address", row.delivery_address), "Legacy road 93");
  assert.deepEqual(db.pragma("foreign_key_check"), []);
  db.close();
  for (const value of ["Legacy road 93", "7865123490", "11022233344", "Old HQ 71", "5553798712", key]) {
    assert.equal(readFileSync(file).includes(Buffer.from(value)), false);
  }
});

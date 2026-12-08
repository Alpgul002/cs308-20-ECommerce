import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { addAddress, deleteAddress, getAddress, listAddresses, updateAddress } from "../src/addresses.js";
import { registerCustomer, validateRegistration } from "../src/auth.js";
import { placeOrder } from "../src/checkout.js";
import { createDatabase } from "../src/db.js";
import { migrations, runMigrations } from "../src/migrations.js";

const delivery = {
  title: "Office", fullName: "Test Recipient", phone: "+90 555 123 45 67", province: "İstanbul",
  district: "Tuzla", neighborhood: "Orta", addressLine: "Örnek Sokak No. 42"
};

async function register(db, email, address = delivery) {
  return registerCustomer(db, validateRegistration({
    name: "Test Buyer", email, password: "test-only-password", taxId: "1234567890", address
  }), { rounds: 4 });
}

test("an existing customer address survives the upgrade as a saved address", (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  runMigrations(db, migrations.filter(({ version }) => version < 10));
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO users (name, email, tax_id, home_address, password_hash)
    VALUES ('Legacy Buyer', 'legacy@example.test', '1234567890', 'Old address in Tuzla', 'hash')
  `).run();
  runMigrations(db);
  runMigrations(db);
  const addresses = listAddresses(db, lastInsertRowid);
  assert.equal(addresses.length, 1);
  assert.equal(addresses[0].title, "Home");
  assert.equal(addresses[0].deliveryAddress, "Old address in Tuzla");
});

test("registration saves the first address and subsequent changes are scoped to its owner", async (t) => {
  const db = createDatabase(":memory:");
  t.after(() => db.close());
  const first = await register(db, "first@example.test");
  const second = await register(db, "second@example.test");
  const [savedAtSignup] = listAddresses(db, first.id);
  assert.equal(savedAtSignup.title, "Office");
  assert.match(savedAtSignup.deliveryAddress, /^Test Recipient · \+90 555 123 45 67/);
  assert.equal(getAddress(db, second.id, savedAtSignup.id), null);
  assert.throws(() => updateAddress(db, second.id, savedAtSignup.id, delivery), { status: 404 });
  assert.throws(() => deleteAddress(db, second.id, savedAtSignup.id), { status: 404 });
  assert.throws(() => addAddress(db, first.id, { ...delivery, phone: "123" }), { status: 400 });

  const home = addAddress(db, first.id, { ...delivery, title: "Home" });
  updateAddress(db, first.id, home.id, { ...delivery, title: "Renamed" });
  deleteAddress(db, first.id, savedAtSignup.id);
  assert.deepEqual(listAddresses(db, first.id).map(({ title }) => title), ["Renamed"]);
  deleteAddress(db, first.id, home.id);
  assert.deepEqual(listAddresses(db, first.id), []);
  assert.equal(db.prepare("SELECT home_address FROM users WHERE id = ?").get(first.id).home_address, "");
});

test("checkout requires the selected address to be current and snapshots it before charging", async (t) => {
  const db = createDatabase(":memory:");
  t.after(() => db.close());
  const user = await register(db, "buyer@example.test");
  const other = await register(db, "other@example.test");
  const [saved] = listAddresses(db, user.id);
  const [otherAddress] = listAddresses(db, other.id);
  const cart = db.prepare("INSERT INTO carts (user_id) VALUES (?)").run(user.id);
  db.prepare("INSERT INTO cart_items (cart_id, product_id, quantity) VALUES (?, 'p-101', 1)").run(cart.lastInsertRowid);

  let charges = 0;
  const attempt = {
    userId: user.id, idempotencyKey: "address-attempt", customerName: user.name,
    deliveryAddressId: saved.id, deliveryAddress: saved.deliveryAddress,
    charge() { charges += 1; return { approved: true, cardLast4: "4242" }; }
  };
  assert.throws(() => placeOrder(db, { ...attempt, deliveryAddressId: otherAddress.id }), { status: 409 });
  assert.throws(() => placeOrder(db, { ...attempt, deliveryAddress: "Changed while paying" }), { status: 409 });
  assert.equal(charges, 0);
  const result = placeOrder(db, attempt);
  assert.equal(result.outcome, "approved");
  deleteAddress(db, user.id, saved.id);
  assert.equal(placeOrder(db, attempt).replayed, true);
  assert.equal(charges, 1);
  assert.equal(db.prepare("SELECT delivery_address FROM orders WHERE id = ?").get(result.orderId).delivery_address, saved.deliveryAddress);
});

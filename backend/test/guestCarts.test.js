import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import request from "supertest";
import { GUEST_CART_TTL_MS, purgeExpiredGuestCarts } from "../src/guestCarts.js";
import { createDatabase } from "../src/db.js";
import { migrations, runMigrations } from "../src/migrations.js";
import { createTestApp, validCustomer } from "../test-support/helpers.js";

const item = "/api/cart/items/p-101";
const guestCount = (db) => db.prepare("SELECT count(*) FROM carts WHERE guest_hash IS NOT NULL").pluck().get();

test("empty imports and removing the last item leave neither guest rows nor usable cookies", async (t) => {
  const { db, app } = createTestApp();
  t.after(() => db.close());
  const guest = request.agent(app);
  for (const items of [[], [{ productId: "p-999", quantity: 1 }]]) {
    const res = await guest.post("/api/cart/import").send({ items }).expect(200, { items: [] });
    assert.equal(res.headers["set-cookie"], undefined);
  }
  await guest.patch(item).send({ change: -1 }).expect(200, { items: [] });
  assert.equal(guestCount(db), 0);
  await guest.put(item).send({ quantity: 1 }).expect(200);
  await guest.patch(item).send({ change: -1 }).expect(200, { items: [] });
  assert.equal(guestCount(db), 0);
  await guest.put(item).send({ quantity: 1 }).expect(200);
  await guest.delete(item).expect(200, { items: [] });
  assert.equal(guestCount(db), 0);
});

test("expired guest cookies cannot load or merge a cart before the next cleanup", async (t) => {
  const { db, app } = createTestApp();
  t.after(() => db.close());
  const guest = request.agent(app);
  await guest.put(item).send({ quantity: 1 }).expect(200);
  db.exec("UPDATE carts SET expires_at = 1");
  await guest.get("/api/cart").expect(200, { items: [] });
  await guest.post("/api/auth/register").send(validCustomer()).expect(201);
  await guest.get("/api/cart").expect(200, { items: [] });
  assert.equal(purgeExpiredGuestCarts(db), 1);
  assert.equal(db.prepare("SELECT count(*) FROM cart_items").pluck().get(), 0);
});

test("expiry excludes active guests and carts adopted during registration", async (t) => {
  const { db, app } = createTestApp();
  t.after(() => db.close());
  const buyer = request.agent(app);
  await buyer.put(item).send({ quantity: 2 }).expect(200);
  await buyer.post("/api/auth/register").send(validCustomer()).expect(201);
  assert.equal(db.prepare("SELECT expires_at FROM carts").pluck().get(), null);
  const before = Date.now();
  const created = await request(app).put(item).send({ quantity: 1 }).expect(200);
  assert.match(created.headers["set-cookie"][0], /Max-Age=2592000/);
  const expires = db.prepare("SELECT expires_at FROM carts WHERE guest_hash IS NOT NULL").pluck().get();
  assert.ok(expires >= before + GUEST_CART_TTL_MS && expires <= Date.now() + GUEST_CART_TTL_MS);
  assert.equal(purgeExpiredGuestCarts(db, expires - 1), 0);
  assert.equal(purgeExpiredGuestCarts(db, expires), 1);
  assert.equal(purgeExpiredGuestCarts(db, expires), 0);
  await buyer.get("/api/cart").expect(200, { items: [{ productId: "p-101", quantity: 2 }] });
});

test("reopening cleans legacy empty carts and expires 1,000 populated carts exactly once", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-guest-upgrade-"));
  const path = join(dir, "store.sqlite");
  const legacy = new Database(path);
  runMigrations(legacy, migrations.filter(({ version }) => version <= 13));
  legacy.exec(`
    WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i + 1 FROM ids WHERE i < 1000)
    INSERT INTO carts(guest_hash) SELECT 'guest-' || i FROM ids;
    INSERT INTO cart_items(cart_id, product_id, quantity) SELECT id, 'p-101', 1 FROM carts;
    INSERT INTO carts(guest_hash) VALUES ('empty');
  `);
  legacy.close();
  const db = createDatabase(path);
  // Windows cannot delete the folder while the database in it is open.
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.equal(guestCount(db), 1000);
  assert.equal(purgeExpiredGuestCarts(db), 0);
  assert.equal(purgeExpiredGuestCarts(db, Date.now() + GUEST_CART_TTL_MS), 1000);
  assert.equal(guestCount(db), 0);
  assert.equal(db.prepare("SELECT count(*) FROM cart_items").pluck().get(), 0);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
});

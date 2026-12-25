// Migrations 14 to 16: cancelled orders, the cost at the time of sale, guest cart expiry, and the
// tables for wishlists, discounts, returns and support chat.
import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import request from "supertest";
import { ROLES } from "../src/auth.js";
import { createDatabase } from "../src/db.js";
import { migrations, runMigrations } from "../src/migrations.js";
import { createTestApp, signInAsStaff, signUpCustomer } from "../test-support/helpers.js";

const DAY_MS = 86400000;
const card = { cardNumber: "4242424242424242", cardHolder: "Ayse Yilmaz", expiryMonth: 12, expiryYear: 2030, cvc: "123" };

async function buy(customer, key, quantity = 1) {
  await customer.put("/api/cart/items/p-101").send({ quantity }).expect(200);
  const { body } = await customer.post("/api/checkout").set("Idempotency-Key", key).send({ payment: card }).expect(201);
  return body.order.id;
}

function setUp(t) {
  const { app, db } = createTestApp();
  t.after(() => db.close());
  return { app, db };
}

// A database with one customer and one paid order of two p-101, for the table rules below.
function shopWithOrder(t) {
  const db = createDatabase(":memory:");
  t.after(() => db.close());
  const addUser = db.prepare(`
    INSERT INTO users (name, email, tax_id, home_address, password_hash, role) VALUES ('U', ?, '1234567890', 'Addr 1', 'h', ?)
  `);
  const customer = addUser.run("c@b.co", ROLES.CUSTOMER).lastInsertRowid;
  const staff = addUser.run("s@b.co", ROLES.SALES_MANAGER).lastInsertRowid;
  const order = db.prepare("INSERT INTO orders (user_id) VALUES (?)").run(customer).lastInsertRowid;
  db.prepare(`
    INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, quantity)
    VALUES (?, 'p-101', 'Studio Headphones', 12999, 2)
  `).run(order);
  return { db, customer, staff, order };
}

// ---- Upgrade ------------------------------------------------------------------------------

test("the upgrade keeps every order, payment, invoice email and cart", (t) => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  t.after(() => db.close());
  runMigrations(db, migrations.filter(({ version }) => version <= 13));
  const user = db.prepare(`
    INSERT INTO users (name, email, tax_id, home_address, password_hash) VALUES ('A', 'a@b.co', '1234567890', 'Addr 1', 'h')
  `).run().lastInsertRowid;
  for (const [id, status] of [[1, "processing"], [2, "in-transit"], [3, "delivered"]]) {
    db.prepare("INSERT INTO orders (id, user_id, status, total_cents) VALUES (?, ?, ?, 12999)").run(id, user, status);
    db.prepare("INSERT INTO order_items VALUES (?, 'p-101', 'Studio Headphones', 12999, 1)").run(id);
    db.prepare("INSERT INTO payments (order_id, amount_cents, status) VALUES (?, 12999, 'completed')").run(id);
    db.prepare("INSERT INTO invoice_email_jobs (order_id, recipient) VALUES (?, 'a@b.co')").run(id);
    db.prepare(`
      INSERT INTO checkout_attempts (user_id, idempotency_key, outcome, order_id) VALUES (?, ?, 'approved', ?)
    `).run(user, `old-key-${id}`, id);
  }
  db.prepare("UPDATE products SET cost_cents = 7000 WHERE id = 'p-101'").run();
  db.prepare("INSERT INTO carts (user_id) VALUES (?)").run(user);
  db.prepare("INSERT INTO carts (guest_hash) VALUES ('g')").run();

  runMigrations(db);
  assert.deepEqual(db.prepare("SELECT id, status, cancelled_at FROM orders ORDER BY id").raw().all(),
    [[1, "processing", null], [2, "in-transit", null], [3, "delivered", null]]);
  for (const table of ["order_items", "payments", "invoice_email_jobs", "checkout_attempts"]) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 3, table);
  }
  assert.deepEqual(db.prepare("SELECT DISTINCT unit_cost_cents FROM order_items").pluck().all(), [7000]);
  assert.equal(db.prepare("SELECT expires_at FROM carts WHERE user_id IS NOT NULL").get().expires_at, null);
  const left = db.prepare("SELECT expires_at FROM carts WHERE guest_hash = 'g'").get().expires_at - Date.now();
  assert.ok(left > 29 * DAY_MS && left <= 30 * DAY_MS);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
  assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
});

// ---- Cancelled orders ----------------------------------------------------------------------

test("a cancelled order needs its date, and only a cancelled order has one", (t) => {
  const { db, order } = shopWithOrder(t);
  assert.throws(() => db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(order), /CHECK/);
  assert.throws(() => db.prepare("UPDATE orders SET cancelled_at = 'now' WHERE id = ?").run(order), /CHECK/);
  assert.throws(() => db.prepare("UPDATE orders SET status = 'canceled' WHERE id = ?").run(order), /CHECK/);
  db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = 'now' WHERE id = ?").run(order);
});

test("a cancelled order leaves the delivery list, cannot be shipped, and stays in the customer's history", async (t) => {
  const { app, db } = setUp(t);
  const customer = await signUpCustomer(app);
  const manager = await signInAsStaff(app, db, ROLES.PRODUCT_MANAGER);
  const id = await buy(customer, "cancel-key-1");
  await manager.patch(`/api/deliveries/${id}`).send({ status: "cancelled" }).expect(400);
  db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = 'now' WHERE id = ?").run(id);

  for (const paymentStatus of ["completed", "refunded"]) {
    db.prepare("UPDATE payments SET status = ? WHERE order_id = ?").run(paymentStatus, id);
    assert.deepEqual((await manager.get("/api/deliveries").expect(200)).body.deliveries, []);
    const refused = await manager.patch(`/api/deliveries/${id}`).send({ status: "in-transit" }).expect(409);
    assert.equal(refused.body.reason, "order_cancelled");
    assert.equal(refused.body.currentStatus, "cancelled");
    assert.equal(refused.body.allowedNext, null);
  }
  const { body } = await customer.get("/api/orders").expect(200);
  assert.deepEqual(body.orders.map((order) => order.status), ["cancelled"]);
});

// ---- Cost at the time of sale ---------------------------------------------------------------

test("an order keeps the cost it was sold at when the cost changes later", async (t) => {
  const { app, db } = setUp(t);
  const customer = await signUpCustomer(app);
  const manager = await signInAsStaff(app, db, ROLES.PRODUCT_MANAGER);
  const first = await buy(customer, "cost-key-1");
  await manager.patch("/api/products/p-101").send({ costCents: 9000 }).expect(200);
  const second = await buy(customer, "cost-key-2");
  db.prepare("UPDATE products SET cost_cents = NULL WHERE id = 'p-101'").run();
  const third = await buy(customer, "cost-key-3");
  const costs = db.prepare("SELECT order_id, unit_cost_cents FROM order_items ORDER BY order_id").raw().all();
  assert.deepEqual(costs, [[first, 6499], [second, 9000], [third, 6499]]);
  // The shop's cost is not the customer's business.
  for (const path of ["/api/orders", `/api/orders/${first}`, `/api/orders/${first}/invoice`]) {
    assert.doesNotMatch(JSON.stringify((await customer.get(path).expect(200)).body), /cost/i);
  }
});

test("a price change during checkout is refused instead of charged", async (t) => {
  const { app, db } = setUp(t);
  const customer = await signUpCustomer(app);
  const sales = await signInAsStaff(app, db, ROLES.SALES_MANAGER);
  await customer.put("/api/cart/items/p-101").send({ quantity: 1 }).expect(200);
  await sales.patch("/api/products/p-101").send({ priceCents: 19999 }).expect(200);
  const refused = await customer.post("/api/checkout").set("Idempotency-Key", "price-key-1")
    .send({ payment: card, expectedTotalCents: 12999 }).expect(409);
  assert.equal(refused.body.code, "price_changed");
  assert.equal(refused.body.totalCents, 19999);
});

// ---- Guest carts -----------------------------------------------------------------------------

test("expired guest carts are deleted when a new one is created; other carts stay", async (t) => {
  const { app, db } = setUp(t);
  const add = (agent) => agent.put("/api/cart/items/p-101").send({ quantity: 1 }).expect(200);
  const account = await signUpCustomer(app);
  await add(account);
  const current = request.agent(app);
  await add(current);
  const left = db.prepare("SELECT expires_at FROM carts WHERE guest_hash IS NOT NULL").get().expires_at - Date.now();
  assert.ok(left > 29 * DAY_MS && left <= 30 * DAY_MS);
  for (let i = 0; i < 20; i++) await add(request(app));
  db.prepare("UPDATE carts SET expires_at = ? WHERE id > 2").run(Date.now() - 1);

  await add(request(app));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM carts").get().n, 3);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM cart_items").get().n, 3);
  for (const agent of [account, current]) {
    assert.deepEqual((await agent.get("/api/cart").expect(200)).body.items, [{ productId: "p-101", quantity: 1 }]);
  }
});

test("a guest cart that becomes an account cart no longer expires", async (t) => {
  const { app, db } = setUp(t);
  const agent = request.agent(app);
  await agent.put("/api/cart/items/p-101").send({ quantity: 1 }).expect(200);
  await agent.post("/api/auth/register").send({
    name: "Ayse Yilmaz", email: "new@example.com", password: "correct-horse-1", taxId: "1234567890", homeAddress: "42 Example Street"
  }).expect(201);
  assert.deepEqual(db.prepare("SELECT user_id IS NOT NULL AS owned, expires_at FROM carts").raw().all(), [[1, null]]);
});

// ---- Wishlist, discounts, returns, support chat -------------------------------------------------

test("a product is on a wishlist once", (t) => {
  const { db, customer } = shopWithOrder(t);
  const wish = db.prepare("INSERT INTO wishlist_items (user_id, product_id) VALUES (?, ?)");
  wish.run(customer, "p-101");
  assert.throws(() => wish.run(customer, "p-101"), /UNIQUE/);
  assert.throws(() => wish.run(customer, "p-999"), /FOREIGN KEY/);
});

test("a product has one active discount of 1 to 99 percent", (t) => {
  const { db, staff } = shopWithOrder(t);
  const discount = db.prepare(`
    INSERT INTO discounts (product_id, percent, original_price_cents, created_by) VALUES ('p-101', ?, 12999, ?)
  `);
  for (const percent of [0, 100, -5]) assert.throws(() => discount.run(percent, staff), /CHECK/);
  discount.run(20, staff);
  assert.throws(() => discount.run(30, staff), /UNIQUE/);
  db.prepare("UPDATE discounts SET ended_at = 'now'").run();
  discount.run(30, staff);
});

test("a return belongs to a bought product, is open once, and records who decided", (t) => {
  const { db, staff, order } = shopWithOrder(t);
  db.prepare("UPDATE orders SET status = 'delivered' WHERE id = ?").run(order);
  db.prepare("INSERT INTO payments (order_id, amount_cents, status) VALUES (?, 25998, 'completed')").run(order);
  const ask = db.prepare("INSERT INTO return_requests (order_id, product_id, quantity) VALUES (?, ?, 1)");
  assert.throws(() => ask.run(order, "p-102"), /FOREIGN KEY/);
  const { lastInsertRowid: id } = ask.run(order, "p-101");
  assert.throws(() => ask.run(order, "p-101"), /UNIQUE/);
  assert.throws(() => db.prepare("UPDATE return_requests SET status = 'approved' WHERE id = ?").run(id), /CHECK/);
  db.prepare("UPDATE return_requests SET status = 'approved', decided_by = ?, decided_at = 'now' WHERE id = ?").run(staff, id);
  assert.throws(() => ask.run(order, "p-101"), /UNIQUE/);
  assert.throws(() => db.prepare("UPDATE return_requests SET status = 'refunded' WHERE id = ?").run(id), /CHECK/);
  db.prepare("UPDATE return_requests SET status = 'refunded', refunded_at = 'now' WHERE id = ?").run(id);
  ask.run(order, "p-101");
});

test("a chat has one owner, one open conversation, and an agent once it is active", (t) => {
  const { db, customer, staff } = shopWithOrder(t);
  const open = db.prepare("INSERT INTO support_chats (user_id, guest_hash) VALUES (?, ?)");
  assert.throws(() => open.run(null, null), /CHECK/);
  assert.throws(() => open.run(customer, "g"), /CHECK/);
  const { lastInsertRowid: chat } = open.run(customer, null);
  assert.throws(() => open.run(customer, null), /UNIQUE/);
  open.run(null, "guest-1");
  open.run(null, "guest-2");
  assert.throws(() => open.run(null, "guest-1"), /UNIQUE/);
  assert.throws(() => db.prepare("UPDATE support_chats SET status = 'active' WHERE id = ?").run(chat), /CHECK/);
  db.prepare("UPDATE support_chats SET status = 'active', agent_id = ? WHERE id = ?").run(staff, chat);

  const { lastInsertRowid: message } = db.prepare("INSERT INTO support_messages (chat_id, sender) VALUES (?, 'customer')").run(chat);
  const attach = db.prepare("INSERT INTO support_attachments (message_id, file_name, media_type, content) VALUES (?, 'a.png', 'image/png', ?)");
  attach.run(message, Buffer.from("image"));
  assert.throws(() => attach.run(message, Buffer.alloc(0)), /CHECK/);
  assert.throws(() => attach.run(message, Buffer.alloc(10485761)), /CHECK/);
  db.prepare("UPDATE support_chats SET status = 'closed', closed_at = 'now' WHERE id = ?").run(chat);
  open.run(customer, null);
  db.prepare("DELETE FROM support_chats WHERE id = ?").run(chat);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM support_attachments").get().n, 0);
});

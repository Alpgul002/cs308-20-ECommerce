// S3-23 delivery list and status changes, plus the S3-19 permission checks for them.
// Real HTTP and an in-memory database: integration tests, counted apart from unit tests.
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import request from "supertest";
import { ROLES, SESSION_TTL_MS, createSession } from "../src/auth.js";
import { migrations, runMigrations } from "../src/migrations.js";
import { STAFF_PASSWORD, createTestApp, signInAsStaff, signUpCustomer, validCustomer } from "../test-support/helpers.js";

let db, app, customer, manager;
beforeEach(async () => {
  ({ db, app } = createTestApp());
  customer = await signUpCustomer(app);
  manager = await signInAsStaff(app, db, ROLES.PRODUCT_MANAGER);
});
afterEach(() => db.close());

let keyCounter = 0;
async function buy(agent, lines) {
  for (const [productId, quantity] of lines) {
    await agent.put(`/api/cart/items/${productId}`).send({ quantity }).expect(200);
  }
  const response = await agent.post("/api/checkout").set("Idempotency-Key", `delivery-test-${++keyCounter}`)
    .send({ payment: { cardNumber: "4242424242424242", cardHolder: "Ayse Yilmaz", expiryMonth: 12, expiryYear: 2030, cvc: "123" } })
    .expect(201);
  return response.body.order;
}

const move = (agent, id, status) => agent.patch(`/api/deliveries/${id}`).send({ status });
const statusOf = (id) => db.prepare("SELECT status FROM orders WHERE id = ?").get(id).status;

// ---- S3-19: who may use deliveries --------------------------------------------------------

test("guests cannot see or change deliveries", async () => {
  const order = await buy(customer, [["p-101", 1]]);
  await request(app).get("/api/deliveries").expect(401);
  await move(request(app), order.id, "in-transit").expect(401);
});

for (const role of [ROLES.CUSTOMER, ROLES.SALES_MANAGER, ROLES.SUPPORT_AGENT]) {
  test(`${role} cannot see or change deliveries`, async () => {
    const order = await buy(customer, [["p-101", 1]]);
    const agent = role === ROLES.CUSTOMER ? customer : await signInAsStaff(app, db, role);
    await agent.get("/api/deliveries").expect(403);
    await move(agent, order.id, "in-transit").expect(403);
    assert.equal(statusOf(order.id), "processing");
  });
}

test("an expired session gets a clean 401 at checkout and at deliveries", async () => {
  const userId = db.prepare("SELECT id FROM users WHERE role = 'product_manager'").get().id;
  const { token } = createSession(db, userId, Date.now() - SESSION_TTL_MS - 1000);
  const cookie = `orbit_session=${token}`;
  await request(app).get("/api/deliveries").set("Cookie", cookie).expect(401);
  await request(app).post("/api/checkout").set("Cookie", cookie).set("Idempotency-Key", "expired-key-1").send({}).expect(401);
});

test("a status change from a foreign origin cannot use the manager's session", async () => {
  const order = await buy(customer, [["p-101", 1]]);
  await move(manager, order.id, "in-transit").set("Origin", "https://evil.example").expect(403);
  assert.equal(statusOf(order.id), "processing");
});

// ---- Delivery list ------------------------------------------------------------------------

test("the delivery list has the fields of the PDF delivery list", async () => {
  const order = await buy(customer, [["p-101", 2], ["p-106", 1]]);
  const { body } = await manager.get("/api/deliveries").expect(200);
  assert.equal(body.deliveries.length, 1);
  const [delivery] = body.deliveries;
  assert.equal(delivery.deliveryId, order.id);
  assert.deepEqual(delivery.customer, {
    id: db.prepare("SELECT id FROM users WHERE email = 'ayse@example.com'").get().id,
    name: "Ayse Yilmaz", email: "ayse@example.com"
  });
  assert.deepEqual(delivery.items.map((i) => [i.productId, i.quantity]), [["p-101", 2], ["p-106", 1]]);
  assert.equal(delivery.totalCents, 31497);
  assert.equal(delivery.deliveryAddress, order.deliveryAddress);
  assert.deepEqual([delivery.status, delivery.completed, delivery.nextStatus], ["processing", false, "in-transit"]);
});

test("unpaid orders are not deliveries", async () => {
  const userId = db.prepare("SELECT id FROM users WHERE email = 'ayse@example.com'").get().id;
  const orderId = db.prepare("INSERT INTO orders (user_id) VALUES (?)").run(userId).lastInsertRowid;
  await manager.get("/api/deliveries").expect(200, { deliveries: [] });
  await move(manager, orderId, "in-transit").expect(404);
});

test("a cancelled order stays in history but leaves delivery, popularity and review eligibility", async () => {
  const order = await buy(customer, [["p-101", 2]]);
  const cancel = db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE id = ?");
  await move(manager, order.id, "cancelled").expect(400);
  cancel.run(order.id);
  await manager.get("/api/deliveries").expect(200, { deliveries: [] });
  await move(manager, order.id, "in-transit").expect(409);
  assert.equal((await customer.get("/api/orders").expect(200)).body.orders[0].status, "cancelled");
  assert.equal((await customer.get("/api/products/p-101").expect(200)).body.product.popularity, 0);
  assert.equal((await customer.get("/api/products/p-101/feedback").expect(200)).body.eligibility.reason, "purchase_required");
  assert.throws(() => db.prepare("UPDATE orders SET status = 'processing', cancelled_at = NULL WHERE id = ?").run(order.id),
    /Invalid cancellation transition/);

  const shipped = await buy(customer, [["p-102", 1]]);
  for (const status of ["in-transit", "delivered"]) {
    await move(manager, shipped.id, status).expect(200);
    assert.throws(() => cancel.run(shipped.id), /Invalid cancellation transition/);
  }
});

test("open deliveries come first: processing, then in transit, then delivered", async () => {
  const first = await buy(customer, [["p-101", 1]]);
  const second = await buy(customer, [["p-102", 1]]);
  const third = await buy(customer, [["p-103", 1]]);
  await move(manager, first.id, "in-transit").expect(200);
  await move(manager, first.id, "delivered").expect(200);
  await move(manager, second.id, "in-transit").expect(200);
  const { body } = await manager.get("/api/deliveries").expect(200);
  assert.deepEqual(body.deliveries.map((d) => d.deliveryId), [third.id, second.id, first.id]);
});

test("the list can be filtered by status, and an unknown filter is refused", async () => {
  const first = await buy(customer, [["p-101", 1]]);
  await buy(customer, [["p-102", 1]]);
  await move(manager, first.id, "in-transit").expect(200);
  const { body } = await manager.get("/api/deliveries?status=in-transit").expect(200);
  assert.deepEqual(body.deliveries.map((d) => d.deliveryId), [first.id]);
  await manager.get("/api/deliveries?status=shipped").expect(400);
});

test("the list keeps purchase-time names after the product is removed", async () => {
  const order = await buy(customer, [["p-105", 1]]);
  await manager.delete("/api/products/p-105").expect(200);
  const { body } = await manager.get("/api/deliveries").expect(200);
  assert.equal(body.deliveries.find((d) => d.deliveryId === order.id).items[0].name, "Mechanical Keyboard");
});

// ---- Status changes -----------------------------------------------------------------------

test("E05 processing to in-transit to delivered, seen by the customer in a new session", async () => {
  const order = await buy(customer, [["p-101", 1]]);
  const shipped = await move(manager, order.id, "in-transit").expect(200);
  assert.equal(shipped.body.delivery.status, "in-transit");
  assert.match(shipped.body.delivery.inTransitAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(shipped.body.delivery.deliveredAt, null);
  const done = await move(manager, order.id, "delivered").expect(200);
  assert.equal(done.body.delivery.completed, true);
  assert.match(done.body.delivery.deliveredAt, /^\d{4}-\d{2}-\d{2}T/);

  const fresh = request.agent(app);
  const { email, password } = validCustomer();
  await fresh.post("/api/auth/login").send({ email, password }).expect(200);
  const { body } = await fresh.get("/api/orders").expect(200);
  assert.equal(body.orders[0].status, "delivered");
  assert.equal(body.orders[0].deliveredAt, done.body.delivery.deliveredAt);
});

test("U19 over HTTP: processing cannot jump to delivered", async () => {
  const order = await buy(customer, [["p-101", 1]]);
  const response = await move(manager, order.id, "delivered").expect(409);
  assert.deepEqual([response.body.code, response.body.reason, response.body.allowedNext],
    ["invalid_transition", "skipped_step", "in-transit"]);
  assert.equal(statusOf(order.id), "processing");
});

test("an order cannot go back, repeat a status or change after delivery", async () => {
  const order = await buy(customer, [["p-101", 1]]);
  await move(manager, order.id, "in-transit").expect(200);
  assert.equal((await move(manager, order.id, "processing").expect(409)).body.reason, "backward");
  assert.equal((await move(manager, order.id, "in-transit").expect(409)).body.reason, "already_in_status");
  await move(manager, order.id, "delivered").expect(200);
  assert.equal((await move(manager, order.id, "in-transit").expect(409)).body.reason, "already_delivered");
  assert.equal(statusOf(order.id), "delivered");
});

for (const body of [{ status: "shipped" }, { status: "in_transit" }, {}, { status: 1 }]) {
  test(`status ${JSON.stringify(body)} is refused as invalid input`, async () => {
    const order = await buy(customer, [["p-101", 1]]);
    await manager.patch(`/api/deliveries/${order.id}`).send(body).expect(400);
    assert.equal(statusOf(order.id), "processing");
  });
}

for (const id of ["999", "0", "abc", "1.5"]) {
  test(`delivery id ${JSON.stringify(id)} answers 404`, async () => {
    await move(manager, id, "in-transit").expect(404);
  });
}

test("two managers moving the same order at once: one wins, one is told", async () => {
  const order = await buy(customer, [["p-101", 1]]);
  const other = request.agent(app); // The same manager account signed in on a second device.
  await other.post("/api/auth/login").send({ email: "product_manager@orbit.test", password: STAFF_PASSWORD }).expect(200);
  const responses = await Promise.all([move(manager, order.id, "in-transit"), move(other, order.id, "in-transit")]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  assert.equal(statusOf(order.id), "in-transit");
});

// ---- Effect on reviews (S3-28 needs a delivered purchase) --------------------------------

test("a customer can rate only after the manager marks the order delivered", async () => {
  const order = await buy(customer, [["p-101", 1]]);
  const before = await customer.get("/api/products/p-101/feedback").expect(200);
  assert.deepEqual([before.body.canRate, before.body.reviewReason], [false, "delivery_required"]);
  await customer.put("/api/products/p-101/feedback/rating").send({ value: 5 }).expect(403);
  await move(manager, order.id, "in-transit").expect(200);
  await customer.put("/api/products/p-101/feedback/rating").send({ value: 5 }).expect(403);
  await move(manager, order.id, "delivered").expect(200);
  const after = await customer.get("/api/products/p-101/feedback").expect(200);
  assert.equal(after.body.canRate, true);
  await customer.put("/api/products/p-101/feedback/rating").send({ value: 5 }).expect(200);
});

// ---- Migration ----------------------------------------------------------------------------

test("migration 9 keeps existing orders and leaves their timestamps empty", () => {
  const legacy = new Database(":memory:");
  legacy.pragma("foreign_keys = ON");
  runMigrations(legacy, migrations.filter((m) => m.version <= 8));
  const userId = legacy.prepare(`
    INSERT INTO users (name, email, tax_id, home_address, password_hash) VALUES ('A', 'a@b.co', '1234567890', 'Addr 1', 'h')
  `).run().lastInsertRowid;
  legacy.prepare("INSERT INTO orders (user_id, status) VALUES (?, 'in-transit')").run(userId);
  runMigrations(legacy);
  const row = legacy.prepare("SELECT status, in_transit_at, delivered_at FROM orders").get();
  assert.deepEqual({ ...row }, { status: "in-transit", in_transit_at: null, delivered_at: null });
  legacy.close();
});

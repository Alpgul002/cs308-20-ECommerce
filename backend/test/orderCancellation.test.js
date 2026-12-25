// PDF item 14: an order can be cancelled only while it is processing.
import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { ROLES } from "../src/auth.js";
import { createTestApp, signInAsStaff, signUpCustomer } from "../test-support/helpers.js";

const card = { cardNumber: "4242424242424242", cardHolder: "Ayse Yilmaz", expiryMonth: 12, expiryYear: 2030, cvc: "123" };
let db, app, customer, manager, keys = 0;
beforeEach(async () => {
  ({ db, app } = createTestApp());
  customer = await signUpCustomer(app);
  manager = await signInAsStaff(app, db, ROLES.PRODUCT_MANAGER);
});
afterEach(() => db.close());

async function buy(lines) {
  for (const [id, quantity] of lines) await customer.put(`/api/cart/items/${id}`).send({ quantity }).expect(200);
  const { body } = await customer.post("/api/checkout").set("Idempotency-Key", `cancel-key-${++keys}`).send({ payment: card }).expect(201);
  return body.order.id;
}
const cancel = (id, agent = customer) => agent.post(`/api/orders/${id}/cancel`);
const ship = (id, status = "in-transit") => manager.patch(`/api/deliveries/${id}`).send({ status });
const stock = (id) => db.prepare("SELECT stock FROM products WHERE id = ?").get(id).stock;
const popularity = (id) => request(app).get(`/api/products/${id}`).then(({ body }) => body.product.popularity);

test("cancelling a processing order returns every unit to stock and refunds the payment", async () => {
  const before = [stock("p-101"), stock("p-102")];
  const id = await buy([["p-101", 2], ["p-102", 3]]);
  assert.deepEqual([stock("p-101"), stock("p-102")], [before[0] - 2, before[1] - 3]);
  assert.equal(await popularity("p-101"), 2);

  const { body } = await cancel(id).expect(200);
  assert.equal(body.order.status, "cancelled");
  assert.ok(body.order.cancelledAt);
  assert.equal(body.order.payment.status, "refunded");
  assert.deepEqual([stock("p-101"), stock("p-102")], before);
  assert.equal(await popularity("p-101"), 0);
  assert.deepEqual((await manager.get("/api/deliveries").expect(200)).body.deliveries, []);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM invoice_email_jobs").get().n, 0);
  assert.equal((await customer.get("/api/orders").expect(200)).body.orders[0].status, "cancelled");
});

test("a shipped or delivered order cannot be cancelled and nothing changes", async () => {
  const id = await buy([["p-101", 1]]);
  const left = stock("p-101");
  for (const status of ["in-transit", "delivered"]) {
    await ship(id, status).expect(200);
    const { body } = await cancel(id).expect(409);
    assert.equal(body.code, "order_not_cancellable");
    assert.equal(body.currentStatus, status);
    assert.match(body.error, status === "delivered" ? /already delivered/ : /already shipped/);
    assert.equal(stock("p-101"), left);
    assert.equal(db.prepare("SELECT status FROM payments").get().status, "completed");
  }
});

test("a cancelled order can no longer ship, and a second cancel does not return stock twice", async () => {
  const before = stock("p-101");
  const id = await buy([["p-101", 1]]);
  const responses = await Promise.all(Array.from({ length: 6 }, () => cancel(id)));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409, 409, 409, 409, 409]);
  assert.equal(stock("p-101"), before);
  assert.equal((await ship(id).expect(409)).body.reason, "order_cancelled");
});

test("when shipping and cancelling happen together, exactly one wins", async () => {
  for (let round = 0; round < 6; round++) {
    const id = await buy([["p-102", 1]]);
    const left = stock("p-102");
    const pair = round % 2 ? [cancel(id), ship(id)] : [ship(id), cancel(id)];
    const statuses = (await Promise.all(pair)).map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409]);
    const { status } = db.prepare("SELECT status FROM orders WHERE id = ?").get(id);
    assert.equal(stock("p-102"), status === "cancelled" ? left + 1 : left);
  }
});

test("only the buyer can cancel an order", async () => {
  const id = await buy([["p-101", 1]]);
  await cancel(id, request(app)).expect(401);
  await cancel(id, manager).expect(403);
  await cancel(id, await signUpCustomer(app, { email: "other@example.com" })).expect(404);
  await cancel(999).expect(404);
  await cancel("1x").expect(404);
  await cancel(id).set("Origin", "https://evil.example").expect(403);
  assert.equal(db.prepare("SELECT status FROM orders WHERE id = ?").get(id).status, "processing");
});

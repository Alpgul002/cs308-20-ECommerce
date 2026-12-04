import assert from "node:assert/strict";
import test from "node:test";
import request from "supertest";
import { TEST_CARDS } from "../src/bank.js";
import { createTestApp, signUpCustomer } from "../test-support/helpers.js";

test("a customer can reconcile an approved or declined attempt without another payment", async (t) => {
  const { app, db } = createTestApp();
  t.after(() => db.close());
  const buyer = await signUpCustomer(app);
  const other = await signUpCustomer(app, { email: "another@example.test" });
  await buyer.put("/api/cart/items/p-101").send({ quantity: 1 }).expect(200);
  const pay = (key, cardNumber) => buyer.post("/api/checkout").set("Idempotency-Key", key)
    .send({ payment: { cardNumber, cardHolder: "Test Buyer", expiryMonth: 12, expiryYear: 2099, cvc: "123" } });
  await pay("receipt-declined", TEST_CARDS.declined).expect(402);
  const decline = await buyer.get("/api/checkout/attempts/receipt-declined").expect(200);
  assert.equal(decline.body.outcome, "declined");
  assert.ok(decline.body.reason);
  const { body: { order } } = await pay("receipt-approved", TEST_CARDS.approved).expect(201);
  const path = "/api/checkout/attempts/receipt-approved";
  await buyer.get(path).expect("Cache-Control", "no-store").expect(200, { outcome: "approved", order });
  await other.get(path).expect(404);
  await request(app).get(path).expect(401);
  await buyer.get("/api/checkout/attempts/no-record").expect(404);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM payments").get().n, 1);
});

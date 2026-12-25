// Delivery transitions and their relationship to the order schema.
import test from "node:test";
import assert from "node:assert/strict";
import { createDatabase } from "../src/db.js";
import { DELIVERY_STATUSES, ORDER_STATUSES, nextStatus, timestampColumnFor, transitionProblem } from "../src/deliveryStatus.js";

test("U19 jumping from processing straight to delivered is refused", () => {
  assert.equal(transitionProblem("processing", "delivered"), "skipped_step");
});

test("processing may move to in-transit", () => {
  assert.equal(transitionProblem("processing", "in-transit"), null);
});

test("in-transit may move to delivered", () => {
  assert.equal(transitionProblem("in-transit", "delivered"), null);
});

test("a status can never move backwards", () => {
  assert.equal(transitionProblem("in-transit", "processing"), "backward");
});

test("a delivered order is final", () => {
  assert.equal(transitionProblem("delivered", "in-transit"), "already_delivered");
  assert.equal(transitionProblem("delivered", "processing"), "already_delivered");
});

test("setting the status an order already has is refused", () => {
  for (const status of DELIVERY_STATUSES) assert.equal(transitionProblem(status, status), "already_in_status");
});

test("unknown target statuses are refused, including near misses", () => {
  for (const to of ["shipped", "in_transit", "Delivered", "", undefined, null, 2]) {
    assert.equal(transitionProblem("processing", to), "unknown_status", String(to));
  }
});

test("cancellation is outside the delivery sequence", () => {
  assert.equal(transitionProblem("cancelled", "in-transit"), "unknown_current_status");
  assert.equal(transitionProblem("processing", "cancelled"), "unknown_status");
  assert.equal(nextStatus("cancelled"), null);
});

test("nextStatus walks the chain and stops after delivered", () => {
  assert.equal(nextStatus("processing"), "in-transit");
  assert.equal(nextStatus("in-transit"), "delivered");
  assert.equal(nextStatus("delivered"), null);
  assert.equal(nextStatus("unknown"), null);
});

test("each reached status has its own timestamp column", () => {
  assert.equal(timestampColumnFor("in-transit"), "in_transit_at");
  assert.equal(timestampColumnFor("delivered"), "delivered_at");
  assert.equal(timestampColumnFor("processing"), null);
});

test("the status list is frozen and matches the migrated database CHECK constraint", (t) => {
  assert.ok(Object.isFrozen(ORDER_STATUSES));
  const db = createDatabase(":memory:");
  t.after(() => db.close());
  const schema = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'orders'").get().sql;
  const check = schema.match(/status IN \(([^)]*)\)/)[1];
  assert.deepEqual(check.split(",").map((value) => value.trim().replace(/'/g, "")), [...ORDER_STATUSES]);
});

// Unit tests for the delivery status rule (S3-23). Pure functions: no database, no HTTP.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ORDER_STATUSES, nextStatus, timestampColumnFor, transitionProblem } from "../src/deliveryStatus.js";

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
  for (const status of ORDER_STATUSES) assert.equal(transitionProblem(status, status), "already_in_status");
});

test("unknown target statuses are refused, including near misses", () => {
  for (const to of ["shipped", "in_transit", "Delivered", "", undefined, null, 2]) {
    assert.equal(transitionProblem("processing", to), "unknown_status", String(to));
  }
});

test("an order in an unexpected stored status cannot be moved", () => {
  assert.equal(transitionProblem("cancelled", "in-transit"), "unknown_current_status");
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

test("the status list is frozen and matches the database CHECK constraint", () => {
  assert.ok(Object.isFrozen(ORDER_STATUSES));
  const schema = readFileSync(new URL("../src/orderSchema.js", import.meta.url), "utf8");
  const check = schema.match(/status IN \(([^)]*)\)/)[1];
  assert.deepEqual(check.split(",").map((value) => value.trim().replace(/'/g, "")), [...ORDER_STATUSES]);
});

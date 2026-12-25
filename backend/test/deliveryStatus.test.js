// Unit tests for the delivery status rule (S3-23). Only the last test opens a database.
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

test("an order in an unexpected stored status cannot be moved", () => {
  assert.equal(transitionProblem("lost", "in-transit"), "unknown_current_status");
});

test("a cancelled order never moves again, and a delivery can never be set to cancelled", () => {
  for (const to of DELIVERY_STATUSES) assert.equal(transitionProblem("cancelled", to), "order_cancelled");
  assert.equal(nextStatus("cancelled"), null);
  assert.equal(transitionProblem("processing", "cancelled"), "unknown_status");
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
  assert.equal(timestampColumnFor("cancelled"), "cancelled_at");
  assert.equal(timestampColumnFor("processing"), null);
});

test("the status list is frozen and matches the database CHECK constraint", () => {
  assert.ok(Object.isFrozen(ORDER_STATUSES));
  const db = createDatabase(":memory:");
  const { sql } = db.prepare("SELECT sql FROM sqlite_schema WHERE name = 'orders'").get();
  db.close();
  const check = sql.match(/\bstatus"? IN \(([^)]*)\)/)[1];
  assert.deepEqual(check.split(",").map((value) => value.trim().replace(/'/g, "")), [...ORDER_STATUSES]);
});

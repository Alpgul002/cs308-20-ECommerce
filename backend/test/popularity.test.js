import assert from "node:assert/strict";
import test from "node:test";
import { getProduct, getProducts } from "../src/catalog.js";
import { ROLES } from "../src/auth.js";
import { createTestApp, signInAsStaff, signUpCustomer } from "../test-support/helpers.js";

const order = (db) => getProducts(db, { sort: "popular" }).map((product) => product.id);

function setup(t) {
  const { app, db } = createTestApp();
  t.after(() => db.close());
  return { app, db };
}

async function buy(customer, productId, quantity, cardNumber = "4242424242424242") {
  await customer.put(`/api/cart/items/${productId}`).send({ quantity }).expect(200);
  return customer.post("/api/checkout").set("Idempotency-Key", crypto.randomUUID()).send({
    payment: { cardNumber, cardHolder: "Ayse Yilmaz", expiryMonth: 12, expiryYear: 2030, cvc: "123" }
  });
}

test("a store without sales keeps its launch order and reports zero popularity", (t) => {
  const { db } = setup(t);
  assert.deepEqual(order(db).slice(0, 3), ["p-101", "p-104", "p-103"]);
  assert.ok(getProducts(db).every((product) => product.popularity === 0));
});

test("paid units decide the order, not the number of orders", async (t) => {
  const { app, db } = setup(t);
  const customer = await signUpCustomer(app);
  assert.equal((await buy(customer, "p-106", 5)).status, 201);
  assert.equal((await buy(customer, "p-105", 1)).status, 201);
  assert.equal((await buy(customer, "p-105", 1)).status, 201);
  assert.deepEqual(order(db).slice(0, 3), ["p-106", "p-105", "p-101"]);
  assert.equal(getProduct(db, "p-106").popularity, 5);
  assert.equal(getProduct(db, "p-105").popularity, 2);
});

test("declined, pending and refunded payments do not count as sales", async (t) => {
  const { app, db } = setup(t);
  const customer = await signUpCustomer(app);
  assert.equal((await buy(customer, "p-106", 2, "4000000000000002")).status, 402);
  assert.equal(getProduct(db, "p-106").popularity, 0);
  const { body } = await buy(customer, "p-106", 2);
  assert.equal(getProduct(db, "p-106").popularity, 2);
  for (const status of ["pending", "refunded"]) {
    db.prepare("UPDATE payments SET status = ? WHERE order_id = ?").run(status, body.order.id);
    assert.equal(getProduct(db, "p-106").popularity, 0);
  }
});

test("the average rating separates products with equal sales", async (t) => {
  const { app, db } = setup(t);
  const customer = await signUpCustomer(app);
  await buy(customer, "p-105", 1);
  await buy(customer, "p-106", 1);
  assert.deepEqual(order(db).slice(0, 2), ["p-105", "p-106"]);
  const { body: { user } } = await customer.get("/api/auth/me").expect(200);
  db.prepare("INSERT INTO product_ratings (product_id, user_id, value) VALUES ('p-106', ?, 5)").run(user.id);
  assert.deepEqual(order(db).slice(0, 2), ["p-106", "p-105"]);
});

test("a product the manager adds climbs once it sells", async (t) => {
  const { app, db } = setup(t);
  const manager = await signInAsStaff(app, db, ROLES.PRODUCT_MANAGER);
  const { body: { product } } = await manager.post("/api/products").send({
    name: "New Lamp", brand: "Glow", model: "L-1", serialNumber: "LAMP-1", description: "Desk lamp", stock: 5,
    priceCents: 2000, warrantyMonths: 12, warrantyStatus: "Active", distributor: "Glow Ltd", categorySlug: "computing"
  }).expect(201);
  assert.equal(order(db).at(-1), product.id);
  const customer = await signUpCustomer(app);
  assert.equal((await buy(customer, product.id, 1)).status, 201);
  assert.equal(order(db)[0], product.id);
});

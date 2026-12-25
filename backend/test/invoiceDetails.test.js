// SCRUM-45: individual and corporate invoices. Validation, the VAT inside the price,
// the billing snapshot written by checkout, and orders that existed before migration 10.
import test, { afterEach, beforeEach } from "node:test";
import { seal } from "../src/privateFields.js";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { TEST_CARDS } from "../src/bank.js";
import { HttpError } from "../src/errors.js";
import { invoiceForOrder } from "../src/invoice.js";
import { SELLER, VAT_RATE_PERCENT, invoiceDetailsFrom, vatIncluded } from "../src/invoiceDetails.js";
import { migrations, runMigrations } from "../src/migrations.js";
import { getOrder } from "../src/orders.js";
import { createTestApp, signUpCustomer } from "../test-support/helpers.js";

const account = { accountName: "Ayse Yilmaz", deliveryAddress: "Orta Mah. 27, Tuzla, Istanbul" };
const corporate = {
  type: "corporate", name: "Yilmaz Bilisim Ltd. Sti.", taxId: "1234567890", taxOffice: "Kadikoy"
};

function rejectedFields(input) {
  try {
    invoiceDetailsFrom(input, account);
  } catch (error) {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 400);
    return error.fields;
  }
  assert.fail("expected the invoice details to be rejected");
}

// ---- Validation --------------------------------------------------------------------------

test("without invoice details the buyer gets an individual invoice at the delivery address", () => {
  assert.deepEqual(invoiceDetailsFrom(undefined, account), {
    type: "individual", name: "Ayse Yilmaz", taxId: null, taxOffice: null, address: account.deliveryAddress
  });
});

test("an individual invoice accepts an optional TCKN and rejects a malformed one", () => {
  assert.equal(invoiceDetailsFrom({ type: "individual" }, account).taxId, null);
  assert.equal(invoiceDetailsFrom({ type: "individual", taxId: "10000000146" }, account).taxId, "10000000146");
  for (const taxId of ["1234567890", "01234567890", "1234567890a"]) {
    assert.ok(rejectedFields({ type: "individual", taxId }).invoiceTaxId, taxId);
  }
});

test("a corporate invoice needs a company title, tax office and 10-digit VKN", () => {
  assert.deepEqual(invoiceDetailsFrom(corporate, account), {
    ...corporate, address: account.deliveryAddress
  });
  assert.deepEqual(Object.keys(rejectedFields({ type: "corporate" })).sort(),
    ["invoiceName", "invoiceTaxId", "invoiceTaxOffice"]);
  assert.ok(rejectedFields({ ...corporate, taxId: "12345678901" }).invoiceTaxId, "an 11-digit TCKN is not a VKN");
});

test("a separate billing address is used, and must be 5 to 300 characters", () => {
  const billingAddress = "Ataturk Cad. No: 5, Besiktas, Istanbul";
  assert.equal(invoiceDetailsFrom({ ...corporate, billingAddress }, account).address, billingAddress);
  assert.ok(rejectedFields({ ...corporate, billingAddress: "abc" }).billingAddress);
});

test("unknown invoice types and non-object payloads are rejected", () => {
  assert.ok(rejectedFields({ type: "government" }).invoiceType);
  assert.ok(rejectedFields("corporate").invoiceType);
  assert.ok(rejectedFields({ ...corporate, taxId: 1234567890 }).invoiceTaxId);
});

// ---- VAT included in the price -----------------------------------------------------------

test("the VAT inside a price always adds back up to the amount paid", () => {
  assert.deepEqual(vatIncluded(12000), { ratePercent: 20, netCents: 10000, vatCents: 2000 });
  assert.deepEqual(vatIncluded(12999), { ratePercent: 20, netCents: 10833, vatCents: 2166 });
  assert.deepEqual(vatIncluded(0), { ratePercent: 20, netCents: 0, vatCents: 0 });
  for (let total = 1; total <= 5000; total += 7) {
    const { netCents, vatCents } = vatIncluded(total);
    assert.ok(Number.isSafeInteger(netCents) && Number.isSafeInteger(vatCents));
    assert.equal(netCents + vatCents, total);
  }
});

// ---- Checkout writes the snapshot --------------------------------------------------------

let db, app, ayse;
let keyCounter = 0;
beforeEach(async () => {
  ({ db, app } = createTestApp());
  ayse = await signUpCustomer(app);
});
afterEach(() => db.close());

async function pay(invoice, expect = 201, delivery = {}) {
  await ayse.put("/api/cart/items/p-101").send({ quantity: 1 }).expect(200);
  const response = await ayse.post("/api/checkout")
    .set("Idempotency-Key", `invoice-test-${++keyCounter}`)
    .send({
      invoice,
      ...delivery,
      payment: { cardNumber: TEST_CARDS.approved, cardHolder: "Card Holder", expiryMonth: 12, expiryYear: 2030, cvc: "123" }
    })
    .expect(expect);
  return response.body;
}

test("a corporate checkout issues a corporate invoice that later profile edits cannot change", async () => {
  const { order } = await pay(corporate);
  const { body: { invoice } } = await ayse.get(`/api/orders/${order.id}/invoice`).expect(200);
  assert.deepEqual(invoice.buyer, { ...corporate, address: order.deliveryAddress });
  assert.deepEqual(invoice.seller, SELLER);
  assert.deepEqual(invoice.vat, { pricesIncludeVat: true, ...vatIncluded(order.totalCents) });

  db.prepare("UPDATE users SET name = 'Changed', home_address = ? WHERE email = 'ayse@example.com'")
    .run(seal(db, "home_address", "Changed address"));
  const { body: after } = await ayse.get(`/api/orders/${order.id}/invoice`).expect(200);
  assert.deepEqual(after.invoice.buyer, invoice.buyer);
});

test("invalid corporate details are rejected before payment and change nothing", async () => {
  const stock = db.prepare("SELECT stock FROM products WHERE id = 'p-101'").get().stock;
  const body = await pay({ type: "corporate", name: "X" }, 400);
  assert.equal(body.fields.invoiceName, "Enter the company title (2 to 150 characters).");
  assert.ok(body.fields.invoiceTaxId && body.fields.invoiceTaxOffice);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM orders").get().n, 0);
  assert.equal(db.prepare("SELECT stock FROM products WHERE id = 'p-101'").get().stock, stock);
});

test("checkout without invoice details still produces an individual invoice", async () => {
  const { order } = await pay(undefined);
  const { body: { invoice } } = await ayse.get(`/api/orders/${order.id}/invoice`).expect(200);
  assert.deepEqual(invoice.buyer, {
    type: "individual", name: "Ayse Yilmaz", taxId: null, taxOffice: null, address: order.deliveryAddress
  });
});

test("checkout uses a saved address ID and preserves a separate billing address when provided", async () => {
  const { body: { addresses: [saved] } } = await ayse.get("/api/addresses").expect(200);
  const delivery = { deliveryAddressId: saved.id };
  const { order: defaultOrder } = await pay(corporate, 201, delivery);
  const { body: { invoice: defaultInvoice } } = await ayse.get(`/api/orders/${defaultOrder.id}/invoice`).expect(200);
  assert.equal(defaultInvoice.buyer.address, saved.deliveryAddress);
  const billingAddress = "Billing office, Kadikoy, Istanbul";
  const { order: separateOrder } = await pay({ ...corporate, billingAddress }, 201, delivery);
  const { body: { invoice: separateInvoice } } = await ayse.get(`/api/orders/${separateOrder.id}/invoice`).expect(200);
  assert.equal(separateOrder.deliveryAddress, saved.deliveryAddress);
  assert.equal(separateInvoice.buyer.address, billingAddress);
});

// ---- Orders placed before migration 10 ---------------------------------------------------

test("migration 10 turns existing orders into individual invoices without losing data", () => {
  const old = new Database(":memory:");
  old.pragma("foreign_keys = ON");
  try {
    runMigrations(old, migrations.filter((migration) => migration.version < 10));
    const userId = old.prepare(`
      INSERT INTO users (name, email, tax_id, home_address, password_hash)
      VALUES ('Mert Kaya', 'mert@example.com', '1234567890', 'Old address 12', 'hash')
    `).run().lastInsertRowid;
    const orderId = Number(old.prepare(`
      INSERT INTO orders (user_id, status, total_cents, customer_name, delivery_address)
      VALUES (?, 'delivered', 12999, 'Mert Kaya', 'Old address 12')
    `).run(userId).lastInsertRowid);
    old.prepare("INSERT INTO order_items (order_id, product_id, product_name, unit_price_cents, quantity) VALUES (?, 'p-101', 'Studio Headphones', 12999, 1)").run(orderId);
    old.prepare("INSERT INTO payments (order_id, amount_cents, status) VALUES (?, 12999, 'completed')").run(orderId);

    runMigrations(old);

    const invoice = invoiceForOrder(old, getOrder(old, orderId).order);
    assert.deepEqual(invoice.buyer, {
      type: "individual", name: "Mert Kaya", taxId: null, taxOffice: null, address: "Old address 12"
    });
    assert.equal(invoice.vat.ratePercent, VAT_RATE_PERCENT);
    assert.equal(invoice.totalCents, 12999);
    assert.equal(old.prepare("SELECT status FROM orders WHERE id = ?").get(orderId).status, "delivered");
  } finally {
    old.close();
  }
});

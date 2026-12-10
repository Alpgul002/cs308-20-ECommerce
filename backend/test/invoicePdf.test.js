// SCRUM-45: the formal invoice layout. The content is tested through invoiceDocument(),
// which renderInvoicePdf() draws, so no PDF parsing is needed.
import test from "node:test";
import assert from "node:assert/strict";
import { SELLER, vatIncluded } from "../src/invoiceDetails.js";
import { invoiceDocument, renderInvoicePdf } from "../src/invoicePdf.js";

const delivery = "Orta Mah. Universite Cad. No: 27, Tuzla, Istanbul";

function invoice({ buyer = {}, items, ...overrides } = {}) {
  const lines = items ?? [
    { productId: "p-101", name: "Studio Headphones", quantity: 1, unitPriceCents: 12999, lineTotalCents: 12999 },
    { productId: "p-106", name: "Wireless Earbuds", quantity: 2, unitPriceCents: 7999, lineTotalCents: 15998 }
  ];
  const totalCents = lines.reduce((sum, line) => sum + line.lineTotalCents, 0);
  return {
    number: "INV-000007", orderId: 7, issuedAt: "2026-12-09T13:05:00.000Z",
    customer: { name: "Ayse Yilmaz", email: "ayse@example.com" },
    seller: SELLER,
    buyer: { type: "individual", name: "Ayse Yilmaz", taxId: null, taxOffice: null, address: delivery, ...buyer },
    deliveryAddress: delivery,
    items: lines,
    totalCents,
    vat: { pricesIncludeVat: true, ...vatIncluded(totalCents) },
    currency: "USD",
    payment: { status: "completed", amountCents: totalCents, cardLast4: "4242" },
    ...overrides
  };
}

const pageCount = (pdf) => pdf.toString("latin1").match(/\/Type \/Page\b/g).length;

test("the invoice header carries number, issue date, order and payment", () => {
  const content = invoiceDocument(invoice());
  assert.equal(content.type, "Individual invoice");
  assert.deepEqual(content.meta, [
    ["Invoice number", "INV-000007"],
    ["Date of issue", "9 December 2026"],
    ["Order number", "#7"],
    ["Payment", "Paid by card"]
  ]);
  assert.doesNotMatch(JSON.stringify(content), /4242/);
  assert.deepEqual(content.seller.slice(2, 4), [`Tax office: ${SELLER.taxOffice}`, `VKN: ${SELLER.taxId}`]);
});

test("a corporate buyer is printed with company title, tax office and VKN", () => {
  const content = invoiceDocument(invoice({
    buyer: { type: "corporate", name: "Yilmaz Bilisim Ltd. Sti.", taxId: "1234567890", taxOffice: "Kadikoy" }
  }));
  assert.equal(content.type, "Corporate invoice");
  assert.deepEqual(content.billTo, [
    "Yilmaz Bilisim Ltd. Sti.", delivery, "Tax office: Kadikoy", "VKN: 1234567890", "ayse@example.com"
  ]);
});

test("an individual buyer shows a TCKN only when one was given", () => {
  assert.ok(!invoiceDocument(invoice()).billTo.some((line) => line.startsWith("TCKN")));
  assert.ok(invoiceDocument(invoice({ buyer: { taxId: "10000000146" } })).billTo.includes("TCKN: 10000000146"));
});

test("a separate delivery address appears under Ship to; the same address is not repeated", () => {
  assert.equal(invoiceDocument(invoice()).shipTo, null);
  const billedElsewhere = invoiceDocument(invoice({ buyer: { address: "Ataturk Cad. 5, Besiktas" } }));
  assert.equal(billedElsewhere.shipTo, delivery);
});

test("lines show the VAT rate and totals split the VAT out of the paid amount", () => {
  const content = invoiceDocument(invoice());
  assert.deepEqual(content.columns, ["Description", "Qty", "Unit price", "VAT", "Amount"]);
  assert.deepEqual(content.rows[1], ["Wireless Earbuds", "2", "$79.99", "20%", "$159.98"]);
  assert.deepEqual(content.totals, [
    ["Total excluding VAT", "$241.64"],
    ["VAT (20% on $241.64)", "$48.33"],
    ["Total", "$289.97"],
    ["Amount paid", "$289.97"]
  ]);
  assert.match(content.notes.join(" "), /Not a legal tax document/);
});

test("an invoice that does not add up is refused", () => {
  const broken = [
    invoice({ payment: { status: "completed", amountCents: 1, cardLast4: "4242" } }),
    invoice({ vat: { pricesIncludeVat: true, ratePercent: 20, netCents: 1, vatCents: 1 } }),
    invoice({ totalCents: 1 })
  ];
  for (const value of broken) {
    assert.throws(() => invoiceDocument(value), { status: 409 });
  }
});

test("the PDF is identical on every render and long orders continue on a numbered second page", async () => {
  const first = await renderInvoicePdf(invoice());
  assert.equal(first.subarray(0, 5).toString(), "%PDF-");
  assert.ok(first.equals(await renderInvoicePdf(invoice())));
  assert.equal(pageCount(first), 1);

  const many = Array.from({ length: 30 }, (_, index) => ({
    productId: `p-${index}`, name: `Product ${index + 1}`, quantity: 1, unitPriceCents: 1000, lineTotalCents: 1000
  }));
  assert.equal(pageCount(await renderInvoicePdf(invoice({ items: many }))), 2);
});

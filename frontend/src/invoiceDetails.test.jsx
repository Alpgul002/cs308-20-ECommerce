// @vitest-environment jsdom
// SCRUM-45: the individual/corporate invoice choice at checkout.
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import InvoiceDetailsFields from "./InvoiceDetailsFields.jsx";
import { EMPTY_INVOICE, invoicePayload, validateInvoiceDraft } from "./invoiceDetails.js";
import { placeMockOrder } from "./payment.js";

const corporate = { type: "corporate", name: " Yilmaz  Bilisim Ltd. ", taxId: "123 456 7890", taxOffice: "Kadikoy" };

describe("invoice details validation", () => {
  it("accepts an individual invoice with only the account name", () => {
    expect(validateInvoiceDraft(EMPTY_INVOICE, "Ayse Yilmaz")).toEqual({});
  });

  it("accepts an optional TCKN and rejects a malformed one", () => {
    expect(validateInvoiceDraft({ ...EMPTY_INVOICE, taxId: "10000000146" }, "Ayse")).toEqual({});
    for (const taxId of ["1234567890", "01234567890", "12345abcdef"]) {
      expect(validateInvoiceDraft({ ...EMPTY_INVOICE, taxId }, "Ayse")).toHaveProperty("invoiceTaxId");
    }
  });

  it("requires company title, 10-digit VKN and tax office for a corporate invoice", () => {
    expect(validateInvoiceDraft(corporate, "Ayse")).toEqual({});
    expect(Object.keys(validateInvoiceDraft({ ...EMPTY_INVOICE, type: "corporate" }, "Ayse")).sort())
      .toEqual(["invoiceName", "invoiceTaxId", "invoiceTaxOffice"]);
    expect(validateInvoiceDraft({ ...corporate, taxId: "12345678901" }, "Ayse")).toHaveProperty("invoiceTaxId");
  });
});

describe("invoice payload", () => {
  it("leaves out empty optional fields of an individual invoice", () => {
    expect(invoicePayload(EMPTY_INVOICE)).toEqual({ type: "individual" });
    expect(invoicePayload({ ...EMPTY_INVOICE, name: " Ayse  Yilmaz ", taxId: "100 000 00146" }))
      .toEqual({ type: "individual", name: "Ayse Yilmaz", taxId: "10000000146" });
  });

  it("sends tidy corporate details with the checkout request", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ order: { id: 3 } }, { status: 201 }));
    vi.stubGlobal("fetch", fetch);
    await placeMockOrder({ deliveryAddress: "27 Test Street", totalCents: 100, invoice: corporate }, { cardNumber: "x" }, "key-0001");
    expect(JSON.parse(fetch.mock.calls[0][1].body).invoice).toEqual({
      type: "corporate", name: "Yilmaz Bilisim Ltd.", taxId: "1234567890", taxOffice: "Kadikoy"
    });
    vi.unstubAllGlobals();
  });
});

describe("invoice details fields", () => {
  let root;
  let container;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function Harness({ errors = {} }) {
    const [value, setValue] = useState(EMPTY_INVOICE);
    const refs = { invoiceName: { current: null }, invoiceTaxId: { current: null }, invoiceTaxOffice: { current: null } };
    return <InvoiceDetailsFields value={value} onChange={setValue} errors={errors} accountName="Ayse Yilmaz" fieldRefs={refs} />;
  }
  const labels = () => [...container.querySelectorAll("label.checkout-field")].map((label) => label.firstChild.textContent);

  it("switches between individual and corporate fields", async () => {
    await act(async () => root.render(<Harness />));
    expect(labels()).toEqual(["Name on invoice", "Turkish ID number (TCKN, optional)"]);
    expect(container.querySelector("input[placeholder]").placeholder).toBe("Ayse Yilmaz");

    await act(async () => container.querySelector('input[value="corporate"]').click());
    expect(labels()).toEqual(["Company title", "Tax number (VKN)", "Tax office"]);
  });

  it("shows field errors next to the matching input", async () => {
    await act(async () => root.render(<Harness errors={{ invoiceTaxId: "A Turkish ID number (TCKN) has 11 digits and does not start with 0." }} />));
    const input = container.querySelector('input[inputmode="numeric"]');
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector(`#${input.getAttribute("aria-describedby")}`).textContent).toContain("11 digits");
  });
});

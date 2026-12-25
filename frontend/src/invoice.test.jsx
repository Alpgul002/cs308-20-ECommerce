// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import InvoiceActions from "./InvoiceActions.jsx";
import OrderConfirmationPage, { confirmationDetails } from "./OrderConfirmationPage.jsx";
import OrderHistory from "./OrderHistory.jsx";
import { invoiceFilename, loadInvoice } from "./invoice.js";

const order = {
  id: 17, status: "processing", createdAt: "2026-12-02T10:00:00Z", currency: "USD",
  deliveryAddress: "42 Example Street", totalCents: 25998,
  items: [{ productId: "p-101", name: "Studio Headphones", quantity: 2, unitPriceCents: 12999, lineTotalCents: 25998 }],
  payment: { status: "completed", cardLast4: "9876", cardNumber: "card-secret", cvc: "cvv-secret" }
};
const invoice = {
  orderId: order.id, number: "INV-000017", issuedAt: order.createdAt, currency: order.currency,
  totalCents: order.totalCents, deliveryAddress: order.deliveryAddress,
  items: [{ ...order.items[0], token: "line-secret" }],
  payment: order.payment, customer: { taxId: "tax-secret", name: "buyer-secret" }, token: "invoice-secret"
};
const path = "/api/orders/17/invoice";
const json = (data, status = 200) => Response.json(data, { status });
const pdfResponse = (filename = 'attachment; filename="INV-000017.pdf"') => new Response("%PDF-1.7\n", {
  headers: { "Content-Type": "application/pdf", "Content-Disposition": filename }
});

let root;
let container;

function stubFetch(handler) {
  const fetch = vi.fn(handler);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function button(name, node = container) {
  const match = [...node.querySelectorAll("button")].find((item) => item.textContent.trim() === name);
  expect(match).toBeDefined();
  return match;
}

async function click(name, node) {
  const target = button(name, node);
  await act(async () => target.click());
}

async function render(element = <InvoiceActions orderId={17} />) {
  await act(async () => root.render(element));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("invoice view", () => {
  it("loads an invoice lazily from confirmation and displays the complete invoice", async () => {
    let resolve;
    const fetch = stubFetch(() => new Promise((done) => { resolve = done; }));
    const onDone = vi.fn();
    const onMyOrders = vi.fn();
    await render(<OrderConfirmationPage order={confirmationDetails(order)} onDone={onDone} onMyOrders={onMyOrders} />);
    expect(fetch).not.toHaveBeenCalled();
    await click("View invoice");
    expect(container.querySelector('[role="status"]').textContent).toBe("Loading invoice…");
    await act(async () => resolve(json({ invoice })));
    const details = container.querySelector('[aria-label="Invoice for order #17"]');
    for (const value of ["INV-000017", "#17", "Studio Headphones", "Quantity", "2", "$129.99", "$259.98", "42 Example Street"]) {
      expect(details.textContent).toContain(value);
    }
    expect(details.querySelector("time").dateTime).toBe(invoice.issuedAt);
    expect(details.textContent).not.toMatch(/9876|secret/);
    await click("Continue shopping");
    await click("My orders");
    expect(onDone).toHaveBeenCalledOnce();
    expect(onMyOrders).toHaveBeenCalledOnce();
  });

  it("projects only display fields from invoice JSON and confirmation orders", async () => {
    stubFetch(() => json({ invoice }));
    const result = await loadInvoice(17);
    expect(result).toEqual({
      number: invoice.number, orderId: 17, issuedAt: invoice.issuedAt, deliveryAddress: order.deliveryAddress,
      currency: "USD", totalCents: 25998, items: order.items
    });
    expect(confirmationDetails(order)).not.toHaveProperty("payment");
    expect(JSON.stringify(result)).not.toMatch(/9876|secret/);
  });

  it("offers invoice actions only for paid orders and isolates a failed invoice", async () => {
    const fetch = stubFetch((url) => {
      if (url === "/api/orders") return json({ orders: [order, { ...order, id: 18, payment: null }, { ...order, id: 19 }] });
      return url === path ? json({}, 503) : json({ invoice: { ...invoice, orderId: 19 } });
    });
    await render(<OrderHistory />);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/orders"]);
    const [first, unpaid, other] = container.querySelectorAll("article");
    expect(unpaid.textContent).not.toContain("View invoice");
    await click("View invoice", first);
    expect(first.querySelector('[role="alert"]').textContent).toContain("Could not load");
    await click("View invoice", other);
    expect(other.textContent).toContain("INV-000017");
    expect(first.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("retries a recoverable network error", async () => {
    stubFetch(vi.fn().mockRejectedValueOnce(new TypeError("Offline")).mockImplementation(() => json({ invoice })));
    await render();
    await click("View invoice");
    expect(container.querySelector('[role="alert"]').textContent).toContain("Check your connection");
    await click("Try again");
    expect(container.textContent).toContain("INV-000017");
  });

  it.each([[403, "permission"], [404, "unavailable"]])("reports invoice HTTP %s", async (status, message) => {
    stubFetch(() => json({}, status));
    await render();
    await click("View invoice");
    expect(container.querySelector('[role="alert"]').textContent).toContain(message);
  });

  it("shows an unavailable state for a null invoice", async () => {
    stubFetch(() => json({ invoice: null }));
    await render();
    await click("View invoice");
    expect(container.querySelector('[role="status"]').textContent).toContain("unavailable");
  });

  it.each(["View invoice", "Download PDF invoice"])("offers sign-in recovery after 401 from %s", async (action) => {
    stubFetch(() => json({}, 401));
    const onSignIn = vi.fn();
    await render(<InvoiceActions orderId={17} onSignIn={onSignIn} />);
    await click(action);
    expect(container.querySelector('[role="alert"]').textContent).toContain("session expired");
    await click("Sign in again");
    expect(onSignIn).toHaveBeenCalledOnce();
  });
});

describe("PDF download", () => {
  it.each([
    ['attachment; filename="INV-000017.pdf"', "INV-000017.pdf"],
    ["attachment; filename*=UTF-8''Receipt%2017.pdf", "Receipt 17.pdf"],
    ['attachment; filename="../../unsafe.pdf"', "invoice-order-17.pdf"],
    [null, "invoice-order-17.pdf"]
  ])("resolves a safe filename from %s", (header, filename) => {
    expect(invoiceFilename(header, 17)).toBe(filename);
  });

  it("blocks duplicate downloads, uses the server filename, and revokes the object URL", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let resolve;
    const fetch = stubFetch(() => new Promise((done) => { resolve = done; }));
    const createObjectURL = vi.fn(() => "blob:demo");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    });
    const downloads = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      downloads.push({ href: this.href, filename: this.download });
    });
    await render();
    const download = button("Download PDF invoice");
    await act(async () => { download.click(); download.click(); });
    expect(download.disabled).toBe(true);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(path + ".pdf", expect.objectContaining({ credentials: "include" }));
    expect(container.querySelector('[role="status"]').textContent).toContain("Preparing");
    const response = pdfResponse();
    vi.spyOn(response, "blob").mockResolvedValue({ slice: () => ({ text: async () => "%PDF-" }) });
    await act(async () => resolve(response));
    expect(downloads).toEqual([{ href: "blob:demo", filename: "INV-000017.pdf" }]);
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(document.querySelector('a[href="blob:demo"]')).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:demo");
  });

  it.each([
    () => json({ invalid: true }),
    () => new Response("not a PDF", { headers: { "Content-Type": "application/pdf" } }),
    () => json({}, 503)
  ])("reports invalid or failed downloads without starting a browser download", async (response) => {
    stubFetch(response);
    const anchor = vi.spyOn(HTMLAnchorElement.prototype, "click");
    await render();
    await click("Download PDF invoice");
    expect(container.querySelector('[role="alert"]').textContent).toContain("Could not download");
    expect(anchor).not.toHaveBeenCalled();
    expect(button("Download PDF invoice").disabled).toBe(false);
  });
});

describe("formal invoice (SCRUM-45)", () => {
  const formal = {
    ...invoice,
    seller: { name: "Orbit Store Elektronik A.Ş.", address: "Tuzla, İstanbul", taxOffice: "Tuzla", taxId: "6400000027", email: "billing@orbit.test" },
    buyer: { type: "corporate", name: "Yilmaz Bilisim Ltd. Sti.", taxId: "1234567890", taxOffice: "Kadikoy", address: "Moda Cad. 5, Kadikoy" },
    vat: { pricesIncludeVat: true, ratePercent: 20, netCents: 21665, vatCents: 4333 }
  };

  it("shows seller, corporate buyer, ship-to address and the VAT inside the total", async () => {
    stubFetch(() => json({ invoice: formal }));
    await render();
    await click("View invoice");
    const details = container.querySelector('[aria-label="Invoice for order #17"]');
    for (const value of [
      "Corporate invoice", "Orbit Store Elektronik A.Ş.", "VKN: 6400000027",
      "Yilmaz Bilisim Ltd. Sti.", "Tax office: Kadikoy", "VKN: 1234567890",
      "Ship to", "42 Example Street", "Total excluding VAT", "$216.65", "VAT (20% on $216.65)", "$43.33", "$259.98"
    ]) {
      expect(details.textContent).toContain(value);
    }
    expect([...details.querySelectorAll("thead th")].map((cell) => cell.textContent))
      .toEqual(["Description", "Quantity", "Unit price", "VAT", "Amount"]);
    expect(details.textContent).not.toMatch(/9876|secret|billing@orbit/);
  });

  it("does not repeat the delivery address when it is also the billing address", async () => {
    stubFetch(() => json({ invoice: { ...formal, buyer: { ...formal.buyer, type: "individual", taxId: null, address: invoice.deliveryAddress } } }));
    await render();
    await click("View invoice");
    const details = container.querySelector('[aria-label="Invoice for order #17"]');
    expect(details.textContent).toContain("Individual invoice");
    expect(details.textContent).not.toContain("Ship to");
    expect(details.textContent).not.toMatch(/TCKN|VKN: 1234567890/);
  });

  it("projects only the printed invoice fields", async () => {
    stubFetch(() => json({ invoice: formal }));
    const result = await loadInvoice(17);
    expect(result.buyer).toEqual(formal.buyer);
    expect(result.vat).toEqual({ ratePercent: 20, netCents: 21665, vatCents: 4333 });
    expect(result.seller).not.toHaveProperty("email");
    expect(JSON.stringify(result)).not.toMatch(/9876|secret/);
  });
});

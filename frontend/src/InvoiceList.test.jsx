// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SalesInvoices from "./SalesInvoices.jsx";

vi.mock("./invoiceListing.js", async (original) => ({ ...await original(), invoiceListingEnabled: true }));

const row = { orderId: 42, number: "INV-42", customerName: "Example Buyer",
  purchasedAt: "2026-12-18T23:59:59Z", currency: "USD", totalCents: 3500 };
let root, host, api, user;
const button = (text) => [...host.querySelectorAll("button")].find((node) => node.textContent.trim() === text);
const click = (text) => act(async () => button(text).click());
const change = (field, value) => act(async () => {
  const input = host.querySelector(`[name="${field}"]`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  user = { id: 1, role: "sales_manager" };
  api = vi.fn(async () => Response.json({ invoices: [row] }));
  vi.stubGlobal("fetch", async (url, options) => url === "/api/auth/me" ? Response.json({ user }) : api(url, options));
  await act(async () => root.render(<SalesInvoices userId={1} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("rejects reversed dates, accepts equal dates, and clears to an unfiltered search", async () => {
  await change("startDate", "2026-12-18");
  await change("endDate", "2026-12-17");
  expect(button("List invoices").disabled).toBe(true);
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
  expect(api).not.toHaveBeenCalled();
  await change("endDate", "2026-12-18");
  await click("List invoices");
  expect(api.mock.calls[0][0]).toBe("/api/invoices?startDate=2026-12-18&endDate=2026-12-18");
  for (const text of ["INV-42", "#42", "Example Buyer", "2026-12-18", "$35.00"]) expect(host.textContent).toContain(text);
  await click("Clear dates");
  expect(host.textContent).not.toContain("INV-42");
  await click("List invoices");
  expect(api.mock.calls[1][0]).toBe("/api/invoices");
});

it("blocks duplicate submissions and rejects late results after editing", async () => {
  const pending = Promise.withResolvers();
  api.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json({ invoices: [] }));
  const submit = button("List invoices");
  await act(async () => { submit.click(); submit.click(); });
  expect(api).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Loading invoices");
  await change("startDate", "2027-01-01");
  expect(api.mock.calls[0][1].signal.aborted).toBe(true);
  await click("List invoices");
  await act(async () => pending.resolve(Response.json({ invoices: [row] })));
  expect(host.textContent).toContain("No invoices found");
  expect(host.textContent).not.toContain("Example Buyer");
});

it("retries failed reads and opens the selected order using SCRUM-73", async () => {
  api.mockRejectedValueOnce(new TypeError());
  await click("List invoices");
  await click("Retry");
  api.mockResolvedValueOnce(Response.json({ invoice: { ...row, issuedAt: row.purchasedAt, items: [] } }));
  await click("View invoice");
  expect(api.mock.calls.at(-1)[0]).toBe("/api/orders/42/invoice");
  expect(button("Print invoice")).toBeTruthy();
  expect(button("Download PDF invoice")).toBeTruthy();
  await click("Clear dates");
  expect(host.querySelector(".formal-invoice")).toBeNull();
});

it.each([401, 403])("clears both interfaces on HTTP %i", async (status) => {
  await click("List invoices");
  api.mockResolvedValueOnce(Response.json({}, { status }));
  await click("View invoice");
  expect(host.textContent).not.toContain(row.customerName);
  expect(host.querySelector("form")).toBeNull();
  expect(host.textContent).toContain(status === 401 ? "Sign in again" : "do not have permission");
});

it.each([{ id: 2, role: "sales_manager" }, { id: 1, role: "customer" }])("blocks a changed identity %j", async (next) => {
  await click("List invoices");
  user = next;
  await click("List invoices");
  expect(api).toHaveBeenCalledOnce();
  expect(host.textContent).not.toContain(row.customerName);
});

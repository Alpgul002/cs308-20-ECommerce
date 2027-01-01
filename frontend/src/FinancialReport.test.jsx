// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SalesDashboard from "./SalesDashboard.jsx";

vi.mock("./financialReports.js", async (original) => ({ ...await original(), financialReportsEnabled: true }));

const date = "2026-12-31";
function report(revenueCents = 1000, costCents = 400) {
  const totals = { revenueCents, costCents, profitCents: revenueCents - costCents };
  return Response.json({ totals, days: [{ date, ...totals }] });
}
let host, root, read, user;
const panel = () => host.querySelector(".financial-report");
const click = (selector = ".primary-button") => act(async () => panel().querySelector(selector).click());
const enter = (index, value) => act(async () => {
  const input = panel().querySelectorAll("input")[index];
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  user = { id: 1, role: "sales_manager" };
  read = vi.fn(async () => report());
  vi.stubGlobal("fetch", async (url, options) => {
    if (url === "/api/auth/me") return Response.json({ user });
    if (url === "/api/products?sort=name") return Response.json({ products: [] });
    return read(url, options);
  });
  await act(async () => root.render(<SalesDashboard />));
  await enter(0, date);
  await enter(1, date);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("rejects reversed dates, accepts a single UTC day and resets", async () => {
  await enter(1, "2026-12-30");
  await click();
  expect(read).not.toHaveBeenCalled();
  expect(panel().querySelector('[role="alert"]')).toBeTruthy();
  await enter(1, date);
  await click();
  expect(read.mock.calls[0][0]).toBe("/api/reports/financial?startDate=2026-12-31&endDate=2026-12-31");
  await click(".outline-button");
  expect(panel().querySelector("input").value).toBe("");
  expect(panel().querySelector("dl")).toBeNull();
});

it.each([[1000, 400, "gain", "$6.00"], [100, 400, "loss", "-$3.00"], [0, 0, "even", "$0.00"]])(
  "shows %i revenue and %i costs in cards, charts and table", async (revenue, cost, tone, amount) => {
    read.mockResolvedValueOnce(report(revenue, cost));
    await click();
    expect(panel().querySelector("dd." + tone).textContent).toBe(amount);
    expect(panel().querySelector("tbody td:last-child").textContent).toBe(amount);
    expect(panel().querySelectorAll("svg")).toHaveLength(2);
    const bar = panel().querySelector("rect." + tone);
    expect(Number(bar.getAttribute("height"))).toBe(tone === "even" ? 0 : 100);
  });

it("distinguishes missing amounts, no transactions and a valid zero report", async () => {
  read.mockResolvedValueOnce(Response.json({ totals: {}, days: [] }))
    .mockResolvedValueOnce(Response.json({ totals: null, days: [] }));
  await click();
  expect(panel().textContent).toContain("Retry");
  await click();
  expect(panel().textContent).toContain("No transactions");
  expect(panel().textContent).not.toContain("$0.00");
});

it("blocks duplicate requests and ignores late data after resetting", async () => {
  const pending = Promise.withResolvers();
  read.mockReturnValueOnce(pending.promise);
  await click();
  await click();
  expect(read).toHaveBeenCalledOnce();
  expect(panel().textContent).toContain("Loading");
  await click(".outline-button");
  expect(read.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => pending.resolve(report()));
  expect(panel().querySelector("dl")).toBeNull();
});

it.each([401, 403])("clears results on HTTP %i", async (status) => {
  await click();
  read.mockResolvedValueOnce(Response.json({}, { status }));
  await click();
  expect(panel()).toBeNull();
  expect(host.textContent).toContain(status === 401 ? "Sign in again" : "Only sales managers");
});

it.each([{ id: 1, role: "customer" }, { id: 2, role: "sales_manager" }])("rejects a changed session %j", async (next) => {
  await click();
  user = next;
  await click();
  expect(read).toHaveBeenCalledOnce();
  expect(panel()).toBeNull();
});

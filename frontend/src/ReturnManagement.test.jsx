// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SalesDashboard from "./SalesDashboard.jsx";

vi.mock("./returnManagement.js", async (original) => ({ ...await original(), returnManagementEnabled: true }));

const request = { id: 8, orderId: 17, customerName: "Test Buyer", purchasedAt: "2026-10-01T00:00:00Z",
  name: "Radio", productId: "p1", quantity: 2, unitPriceCents: 799, currency: "USD",
  status: "requested", allowedActions: ["approve", "reject", "refund"] };
let host, root, user, read, write;
const panel = () => host.querySelector(".sales-returns");
const button = (name) => [...panel().querySelectorAll("button")].find((node) => node.textContent === name);
const click = (name) => act(async () => button(name).click());
const rows = (...requests) => Response.json({ requests });
const render = () => act(async () => root.render(<SalesDashboard key={user.id} />));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  user = { id: 1, role: "sales_manager" };
  read = vi.fn(() => rows(request));
  write = vi.fn();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubGlobal("fetch", vi.fn(async (path, options) => {
    if (path === "/api/auth/me") return Response.json({ user });
    if (path === "/api/products?sort=name") return Response.json({ products: [{ id: "p1", stock: 1, priceCents: 3000, name: "Radio" }] });
    if (path === "/api/sales/returns") return read();
    return write(path, options);
  }));
  await render();
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("filters all statuses and only offers server-permitted transitions", async () => {
  read.mockImplementation(() => rows(...["requested", "approved", "rejected", "refunded"].map((status, id) =>
    ({ ...request, id: id + 1, status, allowedActions: ["reject"] }))));
  await click("View returns");
  expect(button("Approve")).toBeUndefined();
  expect(button("Reject")).toBeDefined();
  const select = panel().querySelector("select");
  for (const option of [...select.options].slice(1)) {
    await act(() => {
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(panel().querySelectorAll("article")).toHaveLength(1);
    expect(panel().textContent).toContain(option.textContent);
  }
});

it.each([["Approve", "approved"], ["Reject", "rejected"]])("confirms %s once and refreshes", async (label, status) => {
  await click("View returns");
  expect(button("Issue refund")).toBeUndefined();
  window.confirm.mockReturnValueOnce(false);
  await click(label);
  expect(write).not.toHaveBeenCalled();
  const pending = Promise.withResolvers();
  write.mockReturnValue(pending.promise);
  const control = button(label);
  await act(async () => { control.click(); control.click(); });
  expect(write).toHaveBeenCalledTimes(1);
  expect(write.mock.calls[0][0]).toBe("/api/sales/returns/8/" + label.toLowerCase());
  read.mockImplementation(() => rows({ ...request, status }));
  await act(async () => pending.resolve(Response.json({ id: 8, status })));
  expect(read).toHaveBeenCalledTimes(2);
  expect(panel().textContent).toContain(label + (label === "Approve" ? "d" : "ed"));
});

it("requires receipt for a partial refund at the discounted price paid", async () => {
  read.mockImplementation(() => rows({ ...request, status: "approved" }));
  await click("View returns");
  expect(panel().textContent).toContain("$15.98");
  expect(button("Issue refund").disabled).toBe(true);
  await act(() => panel().querySelector("input").click());
  write.mockResolvedValue(Response.json({ id: 8, status: "refunded" }));
  read.mockImplementation(() => rows({ ...request, status: "refunded" }));
  await click("Issue refund");
  expect(write).toHaveBeenCalledWith("/api/sales/returns/8/refund", expect.objectContaining({
    method: "POST", body: JSON.stringify({ received: true })
  }));
  expect(panel().textContent).toContain("Refunded");
  expect(button("Issue refund")).toBeUndefined();
});

it.each([401, 403])("clears private data on %i", async (status) => {
  await click("View returns");
  write.mockResolvedValue(Response.json({}, { status }));
  await click("Reject");
  expect(panel()).toBeNull();
  expect(host.textContent).not.toContain("Test Buyer");
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
});

it("blocks a changed session before writing", async () => {
  await click("View returns");
  user.id++;
  await click("Approve");
  expect(write).not.toHaveBeenCalled();
  expect(panel()).toBeNull();
});

it("ignores late reads after an account switch", async () => {
  const pending = Promise.withResolvers();
  read.mockReturnValue(pending.promise);
  await click("View returns");
  user.id++;
  await render();
  await act(async () => pending.resolve(rows(request)));
  expect(panel().textContent).not.toContain("Test Buyer");
});

it("retries a conflict by reading rather than repeating the decision", async () => {
  await click("View returns");
  write.mockResolvedValue(Response.json({}, { status: 409 }));
  await click("Approve");
  read.mockImplementation(() => rows());
  await click("Retry");
  expect(write).toHaveBeenCalledTimes(1);
  expect(panel().textContent).toContain("No return requests");
});

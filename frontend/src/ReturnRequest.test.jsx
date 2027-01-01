// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import OrderHistory from "./OrderHistory.jsx";
import { returnableItems } from "./returnRequests.js";

vi.mock("./returnRequests.js", async (original) => ({ ...await original(), returnWritesEnabled: true }));

const item = { productId: 4, name: "Radio", quantity: 3, lineTotalCents: 2397,
  returnInfo: { eligibleQuantity: 3, requests: [] } };
const order = { id: 9, currency: "USD", createdAt: new Date().toISOString(), status: "delivered",
  payment: { status: "completed" }, hasInvoice: true, totalCents: 2397, items: [item] };

it("includes the exact 30-day purchase deadline only for paid delivered orders", () => {
  const end = Date.parse(order.createdAt) + 30 * 86400000;
  expect(returnableItems(order, end)).toHaveLength(1);
  expect(returnableItems(order, end + 1)).toEqual([]);
  for (const change of [{ status: "cancelled" }, { status: "in-transit" }, { hasInvoice: false }, { refunded: true }]) {
    expect(returnableItems({ ...order, ...change }, end)).toEqual([]);
  }
});

it("respects server limits, refunded quantities and open requests", () => {
  function remaining(status, quantity, eligibleQuantity = 3) {
    const returnInfo = { eligibleQuantity, requests: [{ status, quantity }] };
    return returnableItems({ ...order, items: [{ ...item, returnInfo }] })[0]?.max ?? 0;
  }
  expect(remaining("requested", 1)).toBe(0);
  expect(remaining("approved", 1)).toBe(0);
  expect(remaining("refunded", 3)).toBe(0);
  expect(remaining("refunded", 1)).toBe(2);
  expect(remaining("rejected", 2)).toBe(3);
  expect(remaining("rejected", 1, 1)).toBe(1);
});

let root;
afterEach(async () => {
  if (root) await act(() => root.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function mount(post) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.stubGlobal("fetch", vi.fn(async (url, options) =>
    url === "/api/orders" ? Response.json({ orders: [order] }) : post(url, options)));
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<OrderHistory />));
  await act(() => host.querySelector(".return-line input").click());
  return host;
}

it("previews discounted amounts paid, validates partial quantities, confirms once and refreshes", async () => {
  const pending = Promise.withResolvers();
  const post = vi.fn(() => pending.promise);
  const host = await mount(post);
  const input = host.querySelector('input[type="number"]');
  const button = host.querySelector(".return-request button");
  function change(value) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  await act(() => change("4"));
  expect(button.disabled).toBe(true);
  await act(() => change("2"));
  expect(host.textContent).toContain("Estimated refund $15.98");
  window.confirm.mockReturnValueOnce(false);
  await act(() => button.click());
  expect(post).not.toHaveBeenCalled();
  await act(() => { button.click(); button.click(); });
  expect(post).toHaveBeenCalledTimes(1);
  expect(button.disabled).toBe(true);
  const [url, options] = post.mock.calls[0];
  expect(url).toBe("/api/orders/9/returns");
  expect(JSON.parse(options.body)).toEqual({ items: [{ productId: 4, quantity: 2 }] });
  await act(async () => pending.resolve(Response.json({ submitted: true })));
  expect(fetch.mock.calls.filter(([path]) => path === "/api/orders")).toHaveLength(2);
});

it.each([[401, "session expired"], [403, "customer accounts"]])("clears orders on %i", async (status, message) => {
  const host = await mount(() => Response.json({}, { status }));
  await act(async () => host.querySelector(".return-request button").click());
  expect(host.textContent).toContain(message);
  expect(host.textContent).not.toContain("Radio");
});

it("aborts an old account's request and ignores its late response", async () => {
  const pending = Promise.withResolvers();
  const post = vi.fn(() => pending.promise);
  const host = await mount(post);
  await act(() => host.querySelector(".return-request button").click());
  fetch.mockResolvedValueOnce(Response.json({ orders: [] }));
  await act(async () => root.render(<OrderHistory key="another" />));
  expect(post.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => pending.resolve(Response.json({ submitted: true })));
  expect(host.textContent).toContain("haven’t placed");
});

// @vitest-environment jsdom
// PDF item 14: a customer can cancel an order only while it is processing.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import OrderHistory from "./OrderHistory.jsx";

const order = {
  id: 17, status: "processing", createdAt: "2026-12-02T10:00:00Z", currency: "USD", deliveryAddress: "42 Example Street",
  totalCents: 25998, items: [{ productId: "p-101", name: "Studio Headphones", quantity: 2, lineTotalCents: 25998 }],
  payment: { status: "completed", cardLast4: "4242" }
};
let root, host, cancel, changed, signIn, orders;
const button = (text) => [...host.querySelectorAll("button")].filter((node) => node.textContent.trim() === text);
const click = (node) => act(async () => node.click());
const render = () => act(async () => root.render(<OrderHistory onSignIn={signIn} onCatalogChange={changed} />));
async function confirm() {
  await render();
  await click(button("Cancel order")[0]);
  await click(host.querySelector("dialog .remove-product"));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true; } },
    close: { configurable: true, value() { this.open = false; } }
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  changed = vi.fn();
  signIn = vi.fn();
  orders = [order];
  cancel = vi.fn(() => Response.json({ order: { ...order, status: "cancelled" } }));
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    if (url === "/api/orders") return Response.json({ orders });
    if (url === "/api/orders/17/cancel" && options.method === "POST") return cancel();
    throw new Error("Unexpected request");
  }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
  vi.unstubAllGlobals();
});

it("only a processing order has a cancel button", async () => {
  orders = [order, { ...order, id: 18, status: "in-transit" }, { ...order, id: 19, status: "delivered" },
    { ...order, id: 20, status: "cancelled", payment: { status: "refunded" } }];
  await render();
  const cards = [...host.querySelectorAll("article")].map((card) => card.textContent);
  expect(cards.map((text) => text.includes("Cancel order"))).toEqual([true, false, false, false]);
  expect(cards[1]).toContain("has shipped, so it can no longer be cancelled");
  expect(cards[3]).toContain("$259.98 was refunded");
  expect(cards[3]).not.toContain("View invoice");
});

it("asks first, then shows the cancelled order and the refund", async () => {
  await render();
  await click(button("Cancel order")[0]);
  expect(host.querySelector("dialog").textContent).toContain("$259.98 is refunded");
  await click(button("Keep order")[0]);
  expect(host.querySelector("dialog")).toBeNull();
  expect(cancel).not.toHaveBeenCalled();
  await confirm();
  expect(cancel).toHaveBeenCalledOnce();
  expect(host.querySelector("article").textContent).toContain("Cancelled");
  expect(host.querySelector("article").textContent).toContain("$259.98 was refunded to your card.");
  expect(button("Cancel order")).toEqual([]);
  expect(button("View invoice")).toEqual([]);
  expect(changed).toHaveBeenCalledOnce();
});

it("explains when the order shipped while the page was open", async () => {
  cancel.mockReturnValue(Response.json({
    error: "This order has already shipped, so it can no longer be cancelled.",
    code: "order_not_cancellable", currentStatus: "in-transit"
  }, { status: 409 }));
  await confirm();
  expect(host.querySelector("dialog")).toBeNull();
  expect(host.querySelector('[role="alert"]').textContent).toContain("already shipped");
  expect(host.querySelector("article").textContent).toContain("In transit");
  expect(button("Cancel order")).toEqual([]);
  expect(changed).not.toHaveBeenCalled();
});

it("keeps the dialog open after a network error and asks for sign-in when the session ended", async () => {
  cancel.mockRejectedValueOnce(new TypeError("Offline"));
  await confirm();
  expect(host.querySelector('dialog [role="alert"]').textContent).toBeTruthy();
  cancel.mockReturnValueOnce(Response.json({ error: "Please sign in." }, { status: 401 }));
  await click(host.querySelector("dialog .remove-product"));
  expect(signIn).toHaveBeenCalledOnce();
});

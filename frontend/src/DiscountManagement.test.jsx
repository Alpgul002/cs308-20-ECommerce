// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SalesDashboard from "./SalesDashboard.jsx";
import { discountedCents } from "./DiscountManagement.jsx";

vi.mock("./discountApi.js", async (original) => ({ ...await original(), discountWritesEnabled: true }));

let host, root, products, submit, confirm, refresh;
const checks = () => host.querySelectorAll('[type="checkbox"]');
const click = (node) => act(async () => node.click());
const apply = () => host.querySelector(".discount-panel .primary-button");
const rate = (value) => act(async () => {
  const input = host.querySelector(".discount-panel input");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const render = () => act(async () => root.render(<SalesDashboard onCatalogChange={refresh} />));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  products = [
    { id: "a", name: "Radio", priceCents: 1999, discount: null },
    { id: "b", name: "Speaker", priceCents: 500, discount: null },
    { id: "c", name: "Camera", priceCents: 900, discount: { percent: 10, originalPriceCents: 1000 } }
  ];
  confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  submit = vi.fn();
  refresh = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    if (url === "/api/auth/me") return Response.json({ user: { role: "sales_manager", id: 1 } });
    if (url === "/api/products?sort=name") return Response.json({ products });
    return submit(url, options);
  }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("rounds new prices half up and computes savings from the rounded cents", async () => {
  expect(discountedCents(1999, 50)).toBe(1000);
  expect(discountedCents(1999, 15)).toBe(1699);
  await render();
  await click(checks()[0]);
  await rate("50");
  expect(host.textContent).toContain("Preview $10.00 · Save $9.99");
  expect(checks()[2].disabled).toBe(true);
  expect(host.textContent).toContain("10% off · originally $10.00");
});

it("requires selection, whole percentages and a positive reduced price", async () => {
  await render();
  await rate("10");
  expect(apply().disabled).toBe(true);
  await click(checks()[1]);
  for (const value of ["", "0", "-1", "1.5", "100", "1e1", " "]) {
    await rate(value);
    expect(apply().disabled).toBe(true);
  }
  for (const value of ["1", "99"]) {
    await rate(value);
    expect(apply().disabled).toBe(false);
  }
});

it("prevents reductions to zero or unchanged prices", async () => {
  products[0].priceCents = 1;
  await render();
  await click(checks()[0]);
  for (const value of ["1", "99"]) {
    await rate(value);
    expect(apply().disabled).toBe(true);
  }
});

it("confirms once per attempt, serializes multi-product submission and refreshes real prices", async () => {
  await render();
  await click(checks()[0]);
  await click(checks()[1]);
  await rate("20");
  confirm.mockReturnValueOnce(false);
  await click(apply());
  expect(submit).not.toHaveBeenCalled();
  const pending = Promise.withResolvers();
  submit.mockReturnValueOnce(pending.promise);
  await click(apply());
  await click(apply());
  expect(submit).toHaveBeenCalledOnce();
  expect(submit.mock.calls[0][0]).toBe("/api/discounts");
  expect(JSON.parse(submit.mock.calls[0][1].body)).toEqual({ percent: 20, items: [
    { productId: "a", expectedPriceCents: 1999 }, { productId: "b", expectedPriceCents: 500 }
  ] });
  products[1].priceCents = 400;
  await act(async () => pending.resolve(Response.json({ applied: true }, { status: 201 })));
  expect(host.textContent).toContain("Current $4.00");
  expect(refresh).toHaveBeenCalledOnce();
});

it.each([401, 403, 409])("handles HTTP %i without claiming success", async (status) => {
  await render();
  await click(checks()[0]);
  await rate("10");
  submit.mockResolvedValueOnce(Response.json({}, { status }));
  await click(apply());
  expect(host.textContent).not.toContain("Discount applied");
  expect(host.textContent).toContain({ 401: "Sign in again", 403: "Only sales managers", 409: "Reload prices" }[status]);
  if (status === 409) expect(apply().disabled).toBe(true);
  else expect(host.querySelector(".discount-panel")).toBeNull();
});

it("rejects a non-sales account before loading the catalog", async () => {
  fetch.mockResolvedValueOnce(Response.json({ user: { role: "product_manager" } }));
  await render();
  expect(host.querySelector(".discount-panel")).toBeNull();
  expect(fetch).toHaveBeenCalledOnce();
});

it("handles an empty catalog", async () => {
  products = [];
  await render();
  expect(host.textContent).toContain("No products available");
  expect(apply()).toBeNull();
});

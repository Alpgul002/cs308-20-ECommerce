// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import InventoryPage from "./InventoryPage.jsx";

const products = [
  { id: "p-101", name: "Headphones", categorySlug: "audio", categoryName: "Audio", priceCents: 12999, stock: 7 },
  { id: "p-102", name: "Speaker", categorySlug: "audio", categoryName: "Audio", priceCents: 4999, stock: 0 },
  { id: "p-103", name: "Camera", categorySlug: "photo", categoryName: "Photography", priceCents: 8900, stock: 0 }
];
const categories = [{ slug: "audio", name: "Audio" }, { slug: "photo", name: "Photography" }];
const manager = { role: "product_manager" };
let root, host, api;
const render = ({ key, ...props } = {}) => act(async () => root.render(<InventoryPage key={key} {...props} />));
const rows = () => [...host.querySelectorAll("tbody tr")].map((row) => row.textContent);
const click = (text) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent.trim() === text).click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  api = vi.fn(async (url) => {
    if (url === "/api/auth/me") return Response.json({ user: manager });
    if (url === "/api/products?sort=name") return Response.json({ products });
    if (url === "/api/categories") return Response.json({ categories });
    throw new Error("Unexpected inventory request");
  });
  vi.stubGlobal("fetch", api);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("renders every product with its ID, category, USD price, quantity and availability", async () => {
  await render();
  expect(rows()).toHaveLength(3);
  expect(rows()[0]).toMatch(/Headphones.*p-101.*Audio.*\$129\.99.*7In stock/);
  expect(rows()[2]).toContain("0Out of stock");
});

it("combines name or ID search with both filters and clears them without refetching", async () => {
  await render();
  const input = host.querySelector("input");
  const [category, availability] = host.querySelectorAll("select");
  const search = (value) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const select = (node, value) => act(async () => {
    node.value = value;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await search("  P-102 ");
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toContain("Speaker");
  await search("PHONE");
  expect(rows()[0]).toContain("Headphones");
  await search("");
  await select(category, "audio");
  expect(rows()).toHaveLength(2);
  await select(availability, "out");
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toContain("Speaker");
  await search("camera");
  expect(host.textContent).toContain("No matching products");
  await click("Clear filters");
  expect(rows()).toHaveLength(3);
  expect(api).toHaveBeenCalledTimes(3);
});

it.each(["customer", "support_agent", "sales_manager", "unknown"])("denies a stale manager session now reporting %s", async (role) => {
  api.mockResolvedValueOnce(Response.json({ user: { role } }));
  await render();
  expect(host.querySelector('[role="alert"]').textContent).toContain("Only product managers");
  expect(api).toHaveBeenCalledTimes(1);
  expect(rows()).toHaveLength(0);
});

it("offers sign-in recovery for an expired session", async () => {
  api.mockResolvedValueOnce(Response.json({}, { status: 401 }));
  const onSignIn = vi.fn();
  await render({ onSignIn });
  await click("Sign in again");
  expect(onSignIn).toHaveBeenCalledOnce();
  expect(rows()).toHaveLength(0);
});

it("distinguishes empty inventory from filtered results", async () => {
  api.mockResolvedValueOnce(Response.json({ user: manager })).mockResolvedValueOnce(Response.json({ products: [] }));
  await render();
  expect(host.textContent).toContain("No products in inventory");
  expect(host.querySelector("input")).toBeNull();
});

it("recovers from a failed category request by retrying the full load", async () => {
  api.mockResolvedValueOnce(Response.json({ user: manager }))
    .mockResolvedValueOnce(Response.json({ products })).mockRejectedValueOnce(new TypeError());
  await render();
  expect(host.querySelector('[role="alert"]').textContent).toContain("Could not load");
  expect(rows()).toHaveLength(0);
  await click("Retry");
  expect(rows()).toHaveLength(3);
});

it("shows loading and ignores a late response after a new workspace opens", async () => {
  let finish;
  api.mockResolvedValueOnce(Response.json({ user: manager }))
    .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await render({ key: "first" });
  expect(host.textContent).toContain("Loading inventory");
  const signal = api.mock.calls[1][1].signal;
  await render({ key: "second" });
  expect(signal.aborted).toBe(true);
  await act(async () => finish(Response.json({ products: [] })));
  expect(rows()).toHaveLength(3);
});

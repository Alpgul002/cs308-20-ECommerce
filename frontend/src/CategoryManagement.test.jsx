// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import InventoryPage from "./InventoryPage.jsx";

vi.mock("./categoryApi.js", async (original) => ({ ...await original(), categoryWritesEnabled: true }));
const audio = { slug: "audio", name: "Audio", productCount: 1 };
const home = { slug: "home", name: "Home Office", productCount: 0 };
let root, host, categories, mutate, changed;
const panel = () => host.querySelector(".category-management");
const click = (selector) => act(async () => panel().querySelector(selector).click());
const create = () => click("form button");
const remove = () => click('[aria-label="Remove category Home Office"]');
async function enter(name) {
  const input = panel().querySelector("input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const render = (mode = "inventory") => act(async () => root.render(<InventoryPage mode={mode} onCatalogChange={changed} />));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  categories = [audio, home];
  changed = vi.fn();
  mutate = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    if (url === "/api/auth/me") return Response.json({ user: { role: "product_manager" } });
    if (url === "/api/products?sort=name") return Response.json({ products: [] });
    if (url === "/api/categories" && !options.method) return Response.json({ categories });
    return mutate(url, options);
  }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("blocks blank and case-insensitive duplicate names", async () => {
  await render();
  await enter("  ");
  await create();
  expect(panel().textContent).toContain("Enter a category name");
  await enter(" HOME   office ");
  await create();
  expect(panel().textContent).toContain("already exists");
  expect(mutate).not.toHaveBeenCalled();
});

it("creates from empty, prevents duplicate writes and refreshes both catalogs", async () => {
  categories = [];
  const pending = Promise.withResolvers();
  mutate.mockReturnValueOnce(pending.promise);
  await render();
  expect(panel().textContent).toContain("No categories");
  await enter("  Audio ");
  await create();
  await create();
  expect(mutate).toHaveBeenCalledOnce();
  expect(mutate).toHaveBeenCalledWith("/api/categories", expect.objectContaining({ method: "POST", body: '{"name":"Audio"}' }));
  categories = [audio];
  await act(async () => pending.resolve(Response.json({ category: audio }, { status: 201 })));
  expect(panel().textContent).toContain("Audio");
  expect(changed).toHaveBeenCalledOnce();
});

it("protects occupied categories, honors cancellation and removes only after confirmation", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  await render();
  expect(panel().querySelector('[aria-label="Remove category Audio"]').disabled).toBe(true);
  await remove();
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Home Office"));
  expect(mutate).not.toHaveBeenCalled();
  categories = [audio];
  mutate.mockResolvedValueOnce(Response.json({ removed: true }));
  await remove();
  expect(mutate).toHaveBeenCalledWith("/api/categories/home", expect.objectContaining({ method: "DELETE" }));
  expect(panel().textContent).not.toContain("Home Office");
  expect(changed).toHaveBeenCalledOnce();
});

it("handles a conflict without reporting success", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  mutate.mockResolvedValueOnce(Response.json({}, { status: 409 }));
  await render();
  await remove();
  expect(panel().textContent).toContain("still in use");
  expect(changed).not.toHaveBeenCalled();
});

it.each([401, 403])("closes the panel on HTTP %i", async (status) => {
  mutate.mockResolvedValueOnce(Response.json({}, { status }));
  await render();
  await enter("New");
  await create();
  expect(panel()).toBeNull();
  expect(host.textContent).toContain(status === 401 ? "Sign in again" : "Only product managers");
});

it("does not expose categories in the Sales Manager prices workspace", async () => {
  fetch.mockResolvedValueOnce(Response.json({ user: { role: "sales_manager" } }));
  await render("prices");
  expect(host.textContent).toContain("Prices");
  expect(panel()).toBeNull();
});

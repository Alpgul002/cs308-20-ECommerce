// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import InventoryPage from "./InventoryPage.jsx";

const radio = { id: "p-111", name: "Orbit Radio", categorySlug: "audio", categoryName: "Audio", stock: 3, priceCents: 1200 };
const watch = { ...radio, id: "p-112", name: "Watch", categorySlug: "wearables", categoryName: "Wearables" };
const success = () => Response.json({ deleted: true, id: radio.id });
let root, host, remove, changed, signIn, products, role;
const button = (text) => [...host.querySelectorAll("button")].find((node) => node.textContent.trim() === text);
const click = (text) => act(async () => button(text).click());
const render = () => act(async () => root.render(<InventoryPage onCatalogChange={changed} onSignIn={signIn} />));
async function open() {
  await render();
  await click("Remove product");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom does not implement native modal dialogs. Playwright covers the real focus trap and Escape.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value() { this.open = true; } },
    close: { configurable: true, value() { this.open = false; } }
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  remove = vi.fn();
  changed = vi.fn();
  signIn = vi.fn();
  products = [radio, watch];
  role = "product_manager";
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    if (url === "/api/auth/me") return Response.json({ user: { role } });
    if (url === "/api/products?sort=name") return Response.json({ products });
    if (url === "/api/categories") return Response.json({ categories: [{ slug: "audio", name: "Audio" }] });
    if (options.method === "DELETE") return remove(url);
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

it.each(["customer", "sales_manager", "support_agent", "unknown"])("blocks removal for %s", async (current) => {
  role = current;
  await render();
  expect(button("Remove product")).toBeUndefined();
  expect(host.querySelector("dialog")).toBeNull();
  expect(remove).not.toHaveBeenCalled();
});

it("identifies the selected row, focuses Cancel and restores the trigger without a request", async () => {
  await render();
  const trigger = host.querySelectorAll("tbody .remove-product")[1];
  await act(async () => trigger.click());
  expect(host.querySelector("dialog").textContent).toContain("Watch (p-112)");
  expect(document.activeElement).toBe(button("Cancel"));
  await click("Cancel");
  expect(document.activeElement).toBe(trigger);
  expect(remove).not.toHaveBeenCalled();
});

it("locks a pending request, refreshes once and handles an empty inventory", async () => {
  let finish;
  products = [radio];
  remove.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await open();
  const confirm = button("Confirm removal");
  await act(async () => { confirm.click(); confirm.click(); });
  expect(confirm.disabled).toBe(true);
  expect(button("Cancel").disabled).toBe(true);
  expect(remove).toHaveBeenCalledExactlyOnceWith("/api/products/p-111");
  expect(changed).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("Removed Orbit Radio");
  products = [];
  await act(async () => finish(success()));
  expect(changed).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Removed Orbit Radio (p-111)");
  expect(host.textContent).toContain("No products in inventory yet");
  expect(button("Add product")).toBeDefined();
});

it("preserves search, category and availability when the last matching row disappears", async () => {
  await render();
  const input = host.querySelector("input");
  const [category, stock] = host.querySelectorAll("select");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "radio");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  for (const [select, value] of [[category, "audio"], [stock, "in"]]) {
    await act(async () => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  await click("Remove product");
  products = [watch];
  remove.mockImplementation(success);
  await click("Confirm removal");
  expect(host.querySelector("input").value).toBe("radio");
  expect([...host.querySelectorAll("select")].map((node) => node.value)).toEqual(["audio", "in"]);
  expect(host.textContent).toContain("No matching products");
  await click("Clear filters");
  expect(host.querySelector("tbody").textContent).toContain("Watch");
  expect(fetch.mock.calls.filter(([url]) => url === "/api/products?sort=name")).toHaveLength(2);
});

it("allows retry after network failure without prematurely removing the row", async () => {
  remove.mockRejectedValueOnce(new TypeError()).mockImplementationOnce(success);
  await open();
  await click("Confirm removal");
  expect(host.querySelector("dialog [role=alert]")).not.toBeNull();
  expect(host.querySelector("tbody").textContent).toContain("Orbit Radio");
  expect(changed).not.toHaveBeenCalled();
  products = [watch];
  await click("Confirm removal");
  expect(changed).toHaveBeenCalledOnce();
  expect(host.querySelector("tbody").textContent).not.toContain("Orbit Radio");
});

it.each([{ deleted: false, id: "p-111" }, { deleted: true, id: "p-112" }])("rejects unconfirmed response %j", async (response) => {
  remove.mockResolvedValue(Response.json(response));
  await open();
  await click("Confirm removal");
  expect(host.textContent).toContain("could not be confirmed");
  expect(changed).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("Removed Orbit Radio");
});

it("reconciles a 404 without claiming success", async () => {
  remove.mockResolvedValue(Response.json({}, { status: 404 }));
  await open();
  products = [watch];
  await click("Confirm removal");
  expect(host.textContent).toContain("already removed");
  expect(host.textContent).not.toContain("Removed Orbit Radio");
  expect(changed).toHaveBeenCalledOnce();
  expect(host.querySelector("tbody").textContent).not.toContain("Orbit Radio");
});

it.each([401, 403])("closes restricted inventory on HTTP %s", async (status) => {
  remove.mockResolvedValue(Response.json({}, { status }));
  await open();
  await click("Confirm removal");
  expect(host.querySelector("dialog")).toBeNull();
  expect(button("Remove product")).toBeUndefined();
  expect(changed).not.toHaveBeenCalled();
  if (status === 401) {
    await click("Sign in again");
    expect(signIn).toHaveBeenCalledOnce();
  } else expect(host.textContent).toContain("Only product managers");
});

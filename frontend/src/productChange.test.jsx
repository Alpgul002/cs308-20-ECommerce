// @vitest-environment jsdom
// Changing stock, price and details from the manager screens (PDF items 11 and 12).
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import InventoryPage from "./InventoryPage.jsx";
import PriceManagementPage from "./PriceManagementPage.jsx";
import { parseUsd } from "./productCreation.js";

const radio = {
  id: "p-111", name: "Orbit Radio", brand: "Orbit", model: "R1", serialNumber: "SN-1", description: "A small radio.",
  distributor: "Orbit Supply", categorySlug: "audio", categoryName: "Audio", stock: 3, priceCents: 1200,
  warrantyMonths: 24, warrantyStatus: "Covered", imageKey: "speaker", accent: "blue"
};
let root, host, patch, changed, signIn, products, role;
const button = (text) => [...host.querySelectorAll("button")].find((node) => node.textContent.trim() === text);
const click = (text) => act(async () => button(text).click());
const type = (selector, value) => act(async () => {
  const input = host.querySelector(selector);
  const prototype = input.tagName === "SELECT" ? HTMLSelectElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(prototype.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
});
const alertText = () => host.querySelector('[role="alert"]')?.textContent;
const sent = () => patch.mock.calls.map(([body]) => body);
async function open(Page, action) {
  await act(async () => root.render(<Page onCatalogChange={changed} onSignIn={signIn} />));
  await click(action);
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
  products = [radio];
  role = "product_manager";
  // Saves the change like the server does, so the reloaded list shows it.
  patch = vi.fn((body) => {
    const { stockChange = 0, ...fields } = body;
    products = [{ ...products[0], ...fields, stock: products[0].stock + stockChange }];
    return Response.json({ product: products[0] });
  });
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    if (url === "/api/auth/me") return Response.json({ user: { role } });
    if (url === "/api/products?sort=name") return Response.json({ products });
    if (url === "/api/categories") return Response.json({ categories: [{ slug: "audio", name: "Audio" }] });
    if (url === "/api/products/p-111" && options.method === "PATCH") return patch(JSON.parse(options.body));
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

it("each manager sees only their own actions", async () => {
  await act(async () => root.render(<InventoryPage />));
  expect(["Change stock", "Edit details", "Remove product", "Add product"].every(button)).toBe(true);
  expect(button("Change price")).toBeUndefined();
  role = "sales_manager";
  await act(async () => root.render(<PriceManagementPage key="prices" />));
  expect(host.querySelector("h1").textContent).toBe("Prices");
  expect(button("Change price")).toBeDefined();
  expect(["Change stock", "Edit details", "Remove product", "Add product"].some(button)).toBe(false);
  role = "customer";
  await act(async () => root.render(<PriceManagementPage key="denied" />));
  expect(alertText()).toBe("Only sales managers can change prices.");
});

it("adds and removes units, showing the stock that will result", async () => {
  await open(InventoryPage, "Change stock");
  await type("#change-value", "5");
  expect(host.querySelector("dialog").textContent).toContain("New stock: 8");
  await click("Save stock");
  expect(host.querySelector(".inventory-success").textContent).toBe("Orbit Radio (p-111) now has 8 in stock.");
  expect(changed).toHaveBeenCalledOnce();
  await click("Change stock");
  await type("#change-direction", "-1");
  await type("#change-value", "2");
  await click("Save stock");
  expect(sent()).toEqual([{ stockChange: 5 }, { stockChange: -2 }]);
  expect(host.querySelector('td[data-label="Stock"]').textContent).toBe("6");
});

it("refuses bad unit counts without a request", async () => {
  await open(InventoryPage, "Change stock");
  for (const value of ["", "0", "1.5", "-2", "ten"]) {
    await type("#change-value", value);
    await click("Save stock");
    expect(alertText()).toMatch(/at least 1/);
  }
  await type("#change-direction", "-1");
  await type("#change-value", "4");
  await click("Save stock");
  expect(alertText()).toBe("Only 3 in stock, so 4 cannot be removed.");
  expect(patch).not.toHaveBeenCalled();
});

it("shows the real stock when customers bought some meanwhile", async () => {
  patch.mockReturnValue(Response.json({ error: "Only 1 in stock.", code: "insufficient_stock", stock: 1 }, { status: 409 }));
  await open(InventoryPage, "Change stock");
  await type("#change-direction", "-1");
  await type("#change-value", "3");
  await click("Save stock");
  expect(alertText()).toBe("Only 1 in stock.");
  expect(host.querySelector("#change-product").textContent).toContain("1 in stock");
  expect(button("Save stock").disabled).toBe(false);
});

it("does not offer to resend a stock change whose result is unknown", async () => {
  patch.mockRejectedValue(new TypeError("Offline"));
  await open(InventoryPage, "Change stock");
  await type("#change-value", "5");
  await click("Save stock");
  expect(host.querySelector("dialog")).toBeNull();
  expect(alertText()).toMatch(/could not be confirmed. Check the list/);
  expect(patch).toHaveBeenCalledOnce();
});

it("the sales manager sets a price in dollars", async () => {
  role = "sales_manager";
  await open(PriceManagementPage, "Change price");
  expect(host.querySelector("#change-value").value).toBe("12.00");
  await click("Save price");
  expect(alertText()).toBe("This is already the price.");
  for (const value of ["0", "12.345", "abc", "1000000.01"]) {
    await type("#change-value", value);
    await click("Save price");
    expect(alertText()).toMatch(/\$0.01 to \$1,000,000/);
  }
  await type("#change-value", "19.9");
  await click("Save price");
  expect(sent()).toEqual([{ priceCents: 1990 }]);
  expect(host.querySelector(".inventory-success").textContent).toContain("now costs $19.90");
});

it("money text becomes exact cents", () => {
  expect(["0.29", "19.9", "1000000", "0", "", "1e3"].map((text) => parseUsd(text, 1))).toEqual([29, 1990, 100000000, null, null, null]);
  expect(parseUsd("0", 0)).toBe(0);
});

it("editing opens the current details and sends only what changed", async () => {
  await open(InventoryPage, "Edit details");
  expect(host.querySelector("h1").textContent).toBe("Edit product");
  expect(host.querySelector("#name").value).toBe("Orbit Radio");
  expect(host.querySelector("#categorySlug").value).toBe("audio");
  expect(host.querySelector("#description").value).toBe("A small radio.");
  expect(host.querySelector("#stock, #priceCents")).toBeNull();
  await click("Save changes");
  expect(alertText()).toBe("Nothing has changed yet.");
  await type("#name", "Orbit Radio 2");
  await type("#costCents", "4.50");
  await click("Save changes");
  expect(sent()).toEqual([{ name: "Orbit Radio 2", costCents: 450 }]);
  expect(host.querySelector(".inventory-success").textContent).toBe("Saved Orbit Radio 2 (p-111).");
});

it("asks for a new sign-in or reports a removed product", async () => {
  patch.mockReturnValueOnce(Response.json({ error: "Product not found" }, { status: 404 }));
  await open(InventoryPage, "Change stock");
  await type("#change-value", "1");
  await click("Save stock");
  expect(alertText()).toMatch(/already removed or could not be found/);
  products = [radio];
  patch.mockReturnValueOnce(Response.json({ error: "Please sign in." }, { status: 401 }));
  await click("Change stock");
  await type("#change-value", "1");
  await click("Save stock");
  await click("Sign in again");
  expect(signIn).toHaveBeenCalledOnce();
});

// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import InventoryPage from "./InventoryPage.jsx";
import { validateProduct } from "./productCreation.js";

const categories = [{ slug: "audio", name: "Audio" }];
const draft = {
  name: "  Radio  ", brand: "Orbit", model: "RX", categorySlug: "audio", serialNumber: "RX01",
  distributor: "Orbit", description: "Portable radio", stock: "0", warrantyMonths: "120",
  warrantyStatus: "Active", priceCents: "19.99", costCents: "", imageKey: "speaker", accent: "rose"
};
const product = { ...draft, id: "p-110", name: "Radio", categoryName: "Audio", priceCents: 1999, costCents: 999, stock: 0, warrantyMonths: 120 };

it.each([
  ["name", "   "], ["model", "m".repeat(61)], ["description", " "], ["serialNumber", ""],
  ["stock", "-1"], ["stock", "1.5"], ["stock", "1000001"], ["warrantyMonths", "121"],
  ["warrantyMonths", " "], ["priceCents", "0"], ["priceCents", "1.001"], ["priceCents", "1e4"],
  ["priceCents", "1000000.01"], ["costCents", "-1"], ["costCents", " "], ["categorySlug", "unknown"]
])("rejects invalid %s (%s)", (key, value) => {
  expect(validateProduct({ ...draft, [key]: value }, categories).fields[key]).toBeTruthy();
});

it("accepts boundary quantities and distinguishes zero cost from an omitted cost", () => {
  const result = validateProduct({ ...draft, stock: "1000000", priceCents: "1000000", costCents: "0" }, categories);
  expect(result.fields).toEqual({});
  expect(result.product).toMatchObject({ stock: 1000000, priceCents: 100000000, costCents: 0 });
});

let host, root, post, onSignIn, onCatalogChange;
const button = (text) => [...host.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
const click = (text) => act(async () => button(text).click());
const field = (name) => host.querySelector("form").elements.namedItem(name);

async function open(role = "product_manager") {
  await act(async () => root.render(<InventoryPage onSignIn={onSignIn} onCatalogChange={onCatalogChange} />));
  if (role === "product_manager") await click("Add product");
}

function fill() {
  for (const [key, value] of Object.entries(draft)) field(key).value = value;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  post = vi.fn();
  onSignIn = vi.fn();
  onCatalogChange = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    if (url === "/api/auth/me") return Response.json({ user: { role: "product_manager" } });
    if (url === "/api/categories") return Response.json({ categories });
    if (url === "/api/products?sort=name") return Response.json({ products: post.mock.calls.length ? [product] : [] });
    if (url === "/api/products" && options.method === "POST") return post(JSON.parse(options.body));
    throw new Error("Unexpected request");
  }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each(["customer", "sales_manager", "support_agent"])("never offers creation to %s", async (role) => {
  fetch.mockResolvedValueOnce(Response.json({ user: { role } }));
  await open(role);
  expect(button("Add product")).toBeUndefined();
  expect(host.querySelector("form")).toBeNull();
});

it("focuses the first invalid field and cancels without submitting", async () => {
  await open();
  fill();
  field("name").value = "  ";
  await click("Create product");
  expect(document.activeElement).toBe(field("name"));
  expect(field("name").getAttribute("aria-invalid")).toBe("true");
  await click("Cancel");
  expect(document.activeElement).toBe(button("Add product"));
  expect(post).not.toHaveBeenCalled();
});

it("sends one request with integer cents, waits for confirmation and reloads inventory", async () => {
  let resolve;
  post.mockImplementation(() => new Promise((done) => { resolve = done; }));
  await open();
  fill();
  await click("Create product");
  expect(button("Creating…").disabled).toBe(true);
  await act(async () => host.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0][0]).toEqual({
    ...Object.fromEntries(Object.entries(draft).filter(([key]) => key !== "costCents")),
    name: "Radio", stock: 0, warrantyMonths: 120, priceCents: 1999
  });
  expect(onCatalogChange).not.toHaveBeenCalled();
  await act(async () => resolve(Response.json({ product }, { status: 201 })));
  expect(onCatalogChange).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Created Radio (p-110)");
  expect(host.querySelector("tbody").textContent).toContain("Radio");
});

it.each([400, 409])("retains data and focuses the server-rejected field on %s", async (status) => {
  post.mockResolvedValue(Response.json({ error: "Check serial", fields: { serialNumber: "Already used" } }, { status }));
  await open();
  fill();
  await click("Create product");
  expect(document.activeElement).toBe(field("serialNumber"));
  expect(host.textContent).toContain("Already used");
  expect(field("description").value).toBe(draft.description);
  expect(button("Create product").disabled).toBe(false);
});

it("preserves the form after network failure and allows retry", async () => {
  post.mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(Response.json({ product }, { status: 201 }));
  await open();
  fill();
  await click("Create product");
  expect(field("priceCents").value).toBe("19.99");
  expect(onCatalogChange).not.toHaveBeenCalled();
  await click("Create product");
  expect(onCatalogChange).toHaveBeenCalledOnce();
});

it.each([401, 403])("stops submission on access failure %s", async (status) => {
  post.mockResolvedValue(Response.json({}, { status }));
  await open();
  fill();
  await click("Create product");
  expect(button("Create product")).toBeUndefined();
  expect(host.querySelector("[role=alert]")).not.toBeNull();
  if (status === 401) {
    await click("Sign in again");
    expect(onSignIn).toHaveBeenCalledOnce();
  }
});

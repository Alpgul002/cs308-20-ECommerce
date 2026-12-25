// @vitest-environment jsdom
// BUG-09: one customer with the same bag open in two tabs.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App.jsx";

const product = {
  id: "p-101", name: "Studio Headphones", description: "Test headphones", brand: "Sonic",
  imageKey: "headphones", categoryName: "Audio", categorySlug: "audio", popularity: 0, priceCents: 12999, stock: 17
};

let host, root, stored, writes, readCart;
const bag = (quantity) => ({ items: [{ productId: "p-101", quantity }] });
const labelled = (name) => host.querySelector(`button[aria-label="${name}"]`);
const press = (name) => act(async () => labelled(name).click());
const focus = () => act(async () => window.dispatchEvent(new Event("focus")));
const shown = () => host.querySelector(".quantity-control span").textContent;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  stored = 1;
  writes = [];
  readCart = async () => Response.json(bag(stored));
  vi.stubGlobal("fetch", async (url, { method = "GET", body } = {}) => {
    if (url === "/api/cart/items/p-101") {
      writes.push([method, JSON.parse(body)]);
      if (stored + JSON.parse(body).change > product.stock) {
        return Response.json({ error: "The requested quantity is unavailable." }, { status: 409 });
      }
      stored += JSON.parse(body).change;
      return Response.json(bag(stored));
    }
    if (url === "/api/cart") return readCart();
    if (url === "/api/auth/me") return Response.json({ error: "Signed out" }, { status: 401 });
    if (url === "/api/categories") return Response.json({ categories: [] });
    return Response.json({ products: [product] });
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<App />));
  await press("Open bag with 1 items");
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("sends a step, so an old bag on screen cannot overwrite the stored quantity", async () => {
  stored = 5; // changed in the other tab
  expect(shown()).toBe("1");
  await press("Increase Studio Headphones quantity");
  expect(writes).toEqual([["PATCH", { change: 1 }]]);
  expect(shown()).toBe("6");
  await press("Decrease Studio Headphones quantity");
  expect(shown()).toBe("5");
});

it("shows the other tab's change when the customer returns", async () => {
  stored = 4;
  await focus();
  expect(shown()).toBe("4");
  expect(writes).toEqual([]);
});

it("drops a bag that was read before a newer change", async () => {
  let answer;
  readCart = () => new Promise((resolve) => { answer = resolve; });
  await focus();
  await press("Increase Studio Headphones quantity");
  expect(shown()).toBe("2");
  await act(async () => answer(Response.json(bag(1))));
  expect(shown()).toBe("2");
});

it("corrects the bag on screen after a refused step", async () => {
  stored = 17;
  await press("Increase Studio Headphones quantity");
  expect(host.textContent).toContain("The requested quantity is unavailable.");
  expect(shown()).toBe("17");
});

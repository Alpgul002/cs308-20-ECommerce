// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App.jsx";

let host, root, role, requests;
const button = (name) => [...host.querySelectorAll("button")].find((node) => node.textContent.trim() === name);
const click = (name) => act(async () => button(name).click());
const focus = () => act(async () => window.dispatchEvent(new Event("focus")));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  requests = [];
  vi.stubGlobal("fetch", async (url) => {
    requests.push(url);
    if (url === "/api/auth/me") return role
      ? Response.json({ user: { id: 1, role, name: "Test user" } })
      : Response.json({ error: "Signed out" }, { status: 401 });
    if (url === "/api/auth/logout") role = null;
    return Response.json({ items: [], categories: [], products: [], orders: [], addresses: [], deliveries: [] });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each([
  [null, null, null],
  ["customer", "Customer", null],
  ["product_manager", "Product manager", null],
  ["sales_manager", "Sales manager", null],
  ["support_agent", "Support agent", null],
  ["unknown", null, null]
])("limits navigation to the active role %s", async (current, label, planned) => {
  role = current;
  await act(async () => root.render(<App />));
  expect(host.querySelector(".role-nav")?.getAttribute("aria-label") ?? null).toBe(label);
  expect(button(role ? "My profile" : "Sign in")).toBeDefined();
  expect(Boolean(button("Manage deliveries"))).toBe(role === "product_manager");
  expect(Boolean(button("Sales dashboard"))).toBe(role === "sales_manager");
  expect(Boolean(button("Inventory"))).toBe(role === "product_manager");
  expect(Boolean(button("Moderate comments"))).toBe(role === "product_manager");
  expect(Boolean(button("My orders"))).toBe(role === "customer");
  expect(host.querySelector(".role-planned")?.textContent ?? null).toBe(planned && planned + " · Coming soon");
  expect(host.querySelector(".role-planned")?.closest("button, a")).toBeFalsy();
  if (role === "customer") {
    await click("My orders");
    expect(document.activeElement.id).toBe("my-orders");
  }
  expect(requests.some((url) => /^\/api\/(deliveries|admin)/.test(url))).toBe(false);
});

it("removes staff navigation on logout", async () => {
  role = "product_manager";
  await act(async () => root.render(<App />));
  await click("My profile");
  await click("Sign out");
  expect(requests).toContain("/api/auth/logout");
  expect(button("Sign in")).toBeDefined();
  expect(host.querySelector(".role-nav")).toBeNull();
});

it("closes a restricted view when the same account changes roles", async () => {
  role = "product_manager";
  await act(async () => root.render(<App />));
  await click("Manage deliveries");
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(requests).toContain("/api/deliveries");
  role = "sales_manager";
  await focus();
  expect(host.textContent).toContain("Sales dashboard");
  expect(host.textContent).not.toContain("Manage deliveries");
  role = "product_manager";
  await focus();
  expect(button("Manage deliveries")).toBeDefined();
  expect(requests.filter((url) => url === "/api/deliveries")).toHaveLength(1);
});

it("removes the active staff view on session expiry", async () => {
  role = "product_manager";
  await act(async () => root.render(<App />));
  await click("Manage deliveries");
  role = null;
  await focus();
  expect(host.textContent).toContain("ACCOUNT SIGN-IN");
  expect(host.textContent).not.toContain("Manage deliveries");
});

it("counts products rather than units and opens the existing pricing workspace", async () => {
  role = "sales_manager";
  await act(async () => root.render(<App />));
  const original = fetch;
  vi.stubGlobal("fetch", (url, options) => url === "/api/products?sort=name"
    ? Response.json({ products: [
      { id: "p-101", name: "Desk Lamp", priceCents: 3499, stock: 7 },
      { id: "p-102", name: "Pocket Speaker", priceCents: 7999, stock: 0 },
      { id: "p-103", name: "Wireless Earbuds", priceCents: 8999, stock: 1 }
    ] })
    : original(url, options));
  await click("Sales dashboard");
  expect([...host.querySelectorAll(".sales-summary dd")].map((node) => node.textContent)).toEqual(["3", "2", "1"]);
  vi.stubGlobal("fetch", original);
  await click("Manage prices");
  expect(host.querySelector("h1").textContent).toBe("Prices");
  await click("Back to store");
  await click("Sales dashboard");
  expect(host.querySelector(".sales-summary dd").textContent).toBe("0");
});

it("rechecks the sales role before showing the catalog or pricing action", async () => {
  role = "sales_manager";
  await act(async () => root.render(<App />));
  role = "customer";
  await click("Sales dashboard");
  expect(host.textContent).toContain("Only sales managers");
  expect(host.querySelector(".sales-summary")).toBeNull();
  expect(button("Manage prices")).toBeUndefined();
});

it.each([null, "support_agent"])("removes the old agent's queue on logout or account switch to %s", async (next) => {
  role = "support_agent";
  const original = fetch;
  let id = 1;
  vi.stubGlobal("fetch", (url, options) => {
    if (url === "/api/support/chats") return Promise.resolve(Response.json({
      waiting: [{ id: 5, requestedAt: "2026-12-01T10:00:00Z", customerName: "Private buyer" }], active: []
    }));
    if (url === "/api/auth/me" && role) return Promise.resolve(Response.json({ user: { id, role, name: "Agent" } }));
    return original(url, options);
  });
  await act(async () => root.render(<App />));
  await click("Support dashboard");
  expect(host.textContent).toContain("Private buyer");
  id = 2;
  role = next;
  await focus();
  expect(host.textContent).not.toContain("Private buyer");
  expect(host.querySelector(".support-dashboard")).toBeNull();
});

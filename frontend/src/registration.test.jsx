// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.jsx";

const customer = {
  name: "Demo Customer",
  email: "demo@example.test",
  password: "Fictional-passphrase",
  taxId: "0000000000",
  address: {
    fullName: "Demo Customer", phone: "05551234567", province: "İstanbul", district: "Tuzla",
    neighborhood: "Orta", addressLine: "42 Example Street", title: "Home"
  }
};
const user = {
  id: 1, role: "customer", name: customer.name, email: customer.email, homeAddress: customer.address.addressLine
};
const items = [{ productId: "p-101", quantity: 2 }];
const product = {
  id: "p-101", name: "Studio Headphones", description: "Test headphones", brand: "Sonic",
  imageKey: "headphones", categoryName: "Audio", categorySlug: "audio",
  popularity: 1, priceCents: 12999, stock: 17
};

let container;
let root;
let fetchMock;

function mockStore({ guestItems = [], register = () => Response.json({ user }, { status: 201 }) } = {}) {
  let registered = false;
  fetchMock = vi.fn(async (url, request) => {
    if (url.startsWith("/api/products?")) return Response.json({ products: [product] });
    switch (url) {
      case "/api/auth/me": return Response.json({ error: "Please sign in." }, { status: 401 });
      case "/api/products": return Response.json({ products: [product] });
      case "/api/categories": return Response.json({ categories: [] });
      case "/api/addresses": return Response.json({ addresses: [{
        id: 1, ...customer.address, deliveryAddress: customer.address.addressLine
      }] });
      case "/api/cart": return Response.json({ items: registered ? guestItems.map((item) => ({ ...item })) : guestItems });
      case "/api/auth/register": {
        const response = await register(request);
        registered = response.ok;
        return response;
      }
      case "/api/cart/validate": {
        const { items: cartItems } = JSON.parse(request.body);
        return Response.json({
          valid: true,
          subtotalCents: 25998,
          items: cartItems.map((item) => ({
            ...item, name: product.name, unitPriceCents: product.priceCents,
            lineTotalCents: 25998, available: true
          }))
        });
      }
      default: throw new Error(`Unexpected request to ${url}`);
    }
  });
  vi.stubGlobal("fetch", fetchMock);
}

function button(name) {
  return [...container.querySelectorAll("button")].find((element) =>
    element.getAttribute("aria-label") === name || element.textContent.trim() === name);
}

async function click(name) {
  const target = button(name);
  expect(target).toBeDefined();
  await act(async () => target.click());
}

async function openRegistration({ checkout = false } = {}) {
  await act(async () => root.render(<App />));
  if (checkout) {
    await click("Open bag with 2 items");
    await click("Checkout");
  } else {
    await click("Sign in");
  }
  await click("Create account");
}

function fill({ address, ...fields } = customer) {
  const { fullName: _accountName, ...addressFields } = address ?? {};
  for (const [name, value] of Object.entries({ ...fields, ...addressFields })) {
    container.querySelector(`[name="${name}"]`).value = value;
  }
}

function submit() {
  container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

function registrationRequests() {
  return fetchMock.mock.calls.filter(([url]) => url === "/api/auth/register");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", { getItem: vi.fn(() => null), setItem: vi.fn() });
  vi.stubGlobal("sessionStorage", { setItem: vi.fn() });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("customer registration", () => {
  it("opens from sign-in and returns to sign-in", async () => {
    mockStore();
    await openRegistration();
    expect(container.querySelector("h1").textContent).toBe("Create your account");
    await click("Back to sign in");
    expect(container.textContent).toContain("Sign in to your account");
    expect(registrationRequests()).toHaveLength(0);
  });

  it("validates all required fields before submitting", async () => {
    mockStore();
    await openRegistration();
    await act(async () => submit());
    expect([...container.querySelectorAll('[role="alert"]')].map((node) => node.textContent)).toEqual([
      "Full name is required.", "Email is required.", "Password is required.",
      "Tax ID is required.", "Phone number is required.", "Province is required.", "District is required.",
      "Neighborhood is required.", "Street address is required."
    ]);
    fill({ ...customer, email: "invalid", taxId: "ABC", password: "short" });
    await act(async () => submit());
    expect(container.textContent).toContain("Enter a valid email address.");
    expect(container.textContent).toContain("Tax ID must contain 10 or 11 digits.");
    expect(container.textContent).toContain("Password must contain at least 15 characters.");
    fill({ password: "ş".repeat(37) });
    await act(async () => submit());
    expect(container.textContent).toContain("Password must be at most 72 bytes long.");
    expect(registrationRequests()).toHaveLength(0);
  });

  it("registers with credentials and returns to the signed-in storefront", async () => {
    mockStore();
    await openRegistration();
    fill({ ...customer, email: customer.email.toUpperCase() });
    await click("Create account");

    expect(registrationRequests()).toEqual([["/api/auth/register", {
      cache: "no-store", signal: expect.any(AbortSignal),
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(customer)
    }]]);
    expect(button("My profile")).toBeDefined();
    expect(container.textContent).toContain("Welcome, Demo Customer.");
    expect(window.localStorage.setItem).not.toHaveBeenCalled();
    expect(window.sessionStorage.setItem).not.toHaveBeenCalled();
    expect(window.location.href).not.toContain(customer.password);
  });

  it.each([
    [409, { email: "An account with this email already exists." }, "An account with this email already exists."],
    [400, { taxId: "Check the tax ID." }, "Check the tax ID."],
    [503, undefined, "We couldn’t create your account. Please try again."]
  ])("shows the appropriate message for an API %s", async (status, fields, message) => {
    mockStore({ register: () => Response.json({ error: "API error", fields }, { status }) });
    await openRegistration();
    fill();
    await click("Create account");
    expect([...container.querySelectorAll('[role="alert"]')].some((node) => node.textContent === message)).toBe(true);
    expect(container.querySelector('[name="password"]').value).toBe("");
    expect(button("Create account").disabled).toBe(false);
  });

  it("keeps the form available after a network failure", async () => {
    mockStore({ register: () => { throw new TypeError("Failed to fetch"); } });
    await openRegistration();
    fill();
    await click("Create account");
    expect(container.textContent).toContain("We couldn’t create your account. Please try again.");
    expect(button("Create account").disabled).toBe(false);
  });

  it("blocks repeated submits and navigation while a request is pending", async () => {
    let resolveRegistration;
    mockStore({ register: () => new Promise((resolve) => { resolveRegistration = resolve; }) });
    await openRegistration();
    fill();
    await act(async () => {
      submit();
      submit();
    });
    expect(registrationRequests()).toHaveLength(1);
    expect(button("Creating account…").disabled).toBe(true);
    expect(button("Back to sign in").disabled).toBe(true);
    expect(button("Cancel").disabled).toBe(true);
    expect(container.querySelector('[name="password"]').value).toBe("");
    await act(async () => resolveRegistration(Response.json({ user }, { status: 201 })));
  });

  it("resumes checkout with the merged guest cart and the saved registration address selected", async () => {
    mockStore({ guestItems: items });
    await openRegistration({ checkout: true });
    fill();
    await click("Create account");
    expect(container.querySelector("h1").textContent).toBe("Review your delivery");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.querySelector('input[type="radio"]')?.checked).toBe(true);
    expect(container.textContent).toContain(customer.address.addressLine);
    expect(container.querySelector("textarea")).toBeNull();
    expect(container.textContent).toContain("Quantity 2");
    expect(container.textContent).toContain("$259.98");
    const [quoteRequest] = fetchMock.mock.calls.filter(([url]) => url === "/api/cart/validate");
    expect(JSON.parse(quoteRequest[1].body)).toEqual({ items });
  });

  it("restores the guest bag on cancel without submitting registration", async () => {
    mockStore({ guestItems: items });
    await openRegistration({ checkout: true });
    await click("Cancel");
    expect(container.querySelector('[role="dialog"]').textContent).toContain("Shopping bag");
    expect(button("Open bag with 2 items")).toBeDefined();
    expect(registrationRequests()).toHaveLength(0);
  });
});

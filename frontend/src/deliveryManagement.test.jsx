// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.jsx";
import DeliveryManagementPage from "./DeliveryManagementPage.jsx";

const manager = { id: 1, role: "product_manager", name: "Demo Manager", email: "manager@example.test" };
const customer = { id: 2, role: "customer", name: "Demo Customer", email: "customer@example.test" };

function delivery(id, status, nextStatus) {
  return {
    deliveryId: id, orderId: id, status, nextStatus, deliveryAddress: "42 Example Street",
    customer: { id: 27, name: "Private Buyer", email: "private@example.test" },
    totalCents: 4118, completed: status === "delivered",
    items: [{ productId: "p-101", name: "Studio Headphones", quantity: 2 },
      { productId: "p-102", name: "Portable Speaker", quantity: 3 }]
  };
}

const processing = delivery(11, "processing", "in-transit");
const inTransit = delivery(12, "in-transit", "delivered");
const delivered = delivery(13, "delivered", null);
const json = (data, status = 200) => Response.json(data, { status });
const failure = (status, fields = {}) => json({ error: "Demo error", ...fields }, status);
const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

let root;
let container;

function button(label, within = container) {
  return [...within.querySelectorAll("button")].find((item) =>
    (item.getAttribute("aria-label") ?? item.textContent.trim()) === label);
}

function expectCardActions(id, transition) {
  const labels = [...row(id).querySelectorAll("button")].map((node) =>
    node.getAttribute("aria-label") ?? node.textContent.trim());
  expect(labels).toEqual([...(transition ? [transition] : []), "View invoice", "Download PDF invoice"]);
}

function row(id) {
  return container.querySelector(`[aria-labelledby="delivery-order-${id}"]`);
}

async function click(label) {
  const target = button(label);
  expect(target).toBeDefined();
  await act(async () => target.click());
  await flush();
}

function mockApi({ user = manager, order = () => failure(404), list = () => json({ deliveries: [processing, inTransit, delivered] }),
  patch = () => json({ delivery: { ...processing, status: "in-transit", nextStatus: "delivered" } }) } = {}) {
  const fetch = vi.fn(async (url, request) => {
    if (url === "/api/auth/me") return user ? json({ user }) : failure(401);
    if (url === "/api/auth/login") return json({ user });
    if (url === "/api/cart") return json({ items: [] });
    if (url === "/api/categories") return json({ categories: [] });
    if (url.startsWith("/api/products")) return json({ products: [] });
    if (url.startsWith("/api/orders/")) return order(url);
    if (url === "/api/deliveries") return list();
    if (url.startsWith("/api/deliveries/")) return patch(url, request);
    if (url === "/api/orders") return json({ orders: [{
      id: 13, status: "delivered", createdAt: "2026-12-01T10:00:00Z",
      deliveryAddress: "42 Example Street", totalCents: 12999, currency: "USD",
      items: [{ productId: "p-101", name: "Studio Headphones", quantity: 1, lineTotalCents: 12999 }]
    }] });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

async function render(element) {
  await act(async () => root.render(element));
  await flush();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("delivery management navigation", () => {
  it("opens the manager-only entry point and loads authorized deliveries", async () => {
    const fetch = mockApi();
    await render(<App />);
    await click("Manage deliveries");
    expect(container.querySelector("h1").textContent).toBe("Manage deliveries");
    expect(fetch).toHaveBeenCalledWith("/api/deliveries", expect.objectContaining({
      credentials: "include", cache: "no-store"
    }));
  });

  it.each([null, customer])("hides manager controls for %s", async (user) => {
    const fetch = mockApi({ user });
    await render(<App />);
    expect(button("Manage deliveries")).toBeUndefined();
    expect(fetch.mock.calls.some(([url]) => url === "/api/deliveries")).toBe(false);
    if (user) {
      await click("My profile");
      expect(container.querySelector("#my-orders").textContent).toBe("My orders");
      expect(container.querySelector("#order-13").closest("article").textContent).toContain("Delivered");
    }
  });

  it("uses sign-in recovery and returns a reauthenticated manager to deliveries", async () => {
    let loadCount = 0;
    mockApi({ list: () => (++loadCount === 1 ? failure(401) : json({ deliveries: [processing] })) });
    await render(<App />);
    await click("Manage deliveries");
    expect(container.querySelector('[role="alert"]').textContent).toContain("Your session expired");
    await click("Sign in again");
    expect(container.textContent).toContain("ACCOUNT SIGN-IN");
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    await act(async () => {
      for (const [type, value] of [["email", manager.email], ["password", "fictional-demo"]]) {
        const input = container.querySelector(`input[type="${type}"]`);
        setValue.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await click("Sign in");
    expect(row(11).textContent).toContain("Processing");
  });
});

describe("delivery list and transitions", () => {
  it("shows loading before an empty list resolves", async () => {
    let resolve;
    mockApi({ list: () => new Promise((done) => { resolve = done; }) });
    await render(<DeliveryManagementPage />);
    expect(container.querySelector('[role="status"]').textContent).toContain("Loading deliveries");
    await act(async () => resolve(json({ deliveries: [] })));
    expect(container.querySelector('[role="status"]').textContent).toContain("No paid deliveries");
  });

  it("renders the shipment details and only the next possible action per row", async () => {
    mockApi();
    await render(<DeliveryManagementPage />);
    expect(row(11).textContent).toContain("Studio Headphones");
    expect(row(11).textContent).toContain("Quantity 2");
    expect(row(11).textContent).toContain("42 Example Street");
    expectCardActions(11, "Mark order #11 as In transit");
    expect(button("Mark order #11 as In transit", row(11))).toBeDefined();
    expectCardActions(12, "Mark order #12 as Delivered");
    expect(button("Mark order #12 as Delivered", row(12))).toBeDefined();
    expectCardActions(13);
  });

  it("sends one transition, keeps other rows active, and updates from the server", async () => {
    let resolve;
    const fetch = mockApi({ patch: () => new Promise((done) => { resolve = done; }) });
    await render(<DeliveryManagementPage />);
    const action = button("Mark order #11 as In transit");
    await act(async () => { action.click(); action.click(); });
    expect(action.disabled).toBe(true);
    expect(button("Mark order #12 as Delivered").disabled).toBe(false);
    const calls = fetch.mock.calls.filter(([, request]) => request.method === "PATCH");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual(["/api/deliveries/11", expect.objectContaining({
      credentials: "include", body: JSON.stringify({ status: "in-transit" })
    })]);
    await act(async () => resolve(json({
      delivery: { ...processing, status: "in-transit", nextStatus: "delivered" }
    })));
    expect(row(11).querySelector('[role="status"]').textContent).toBe("Order #11 is now In transit.");
    expect(button("Mark order #11 as Delivered")).toBeDefined();
  });

  it("shows a stale-state conflict and offers only the server's next transition", async () => {
    mockApi({ patch: () => failure(409, {
      code: "invalid_transition", currentStatus: "delivered", allowedNext: null
    }) });
    await render(<DeliveryManagementPage />);
    await click("Mark order #11 as In transit");
    expect(row(11).querySelector('[role="alert"]').textContent).toContain("Current status: Delivered.");
    expect(row(11).textContent).toContain("CompletedYes");
    expectCardActions(11);
    expect(button("Mark order #12 as Delivered").disabled).toBe(false);
  });

  it.each([401, 403])("clears delivery rows on a transition HTTP %s", async (status) => {
    mockApi({ patch: () => failure(status) });
    await render(<DeliveryManagementPage />);
    await click("Mark order #11 as In transit");
    expect(row(11)).toBeNull();
    expect(container.querySelector('[role="alert"]').textContent).toContain(
      status === 401 ? "Your session expired" : "Only product managers"
    );
  });

  it("reports a forbidden list response", async () => {
    mockApi({ list: () => failure(403) });
    await render(<DeliveryManagementPage />);
    expect(container.querySelector('[role="alert"]').textContent).toContain("Only product managers");
    expect(row(11)).toBeNull();
  });

  it("retries a failed list request", async () => {
    let loadCount = 0;
    mockApi({ list: () => (++loadCount === 1 ? failure(503) : json({ deliveries: [processing] })) });
    await render(<DeliveryManagementPage />);
    expect(container.querySelector('[role="alert"]').textContent).toContain("Could not load deliveries");
    await click("Try again");
    expect(row(11)).not.toBeNull();
  });

  it("keeps other deliveries usable after a row-level network failure", async () => {
    mockApi({ patch: () => { throw new TypeError("Network unavailable"); } });
    await render(<DeliveryManagementPage />);
    await click("Mark order #11 as In transit");
    expect(row(11).querySelector('[role="alert"]').textContent).toContain("Could not update this delivery");
    expect(button("Mark order #11 as In transit").disabled).toBe(false);
    expect(button("Mark order #12 as Delivered").disabled).toBe(false);
  });
});

describe("delivery information", () => {
  const snapshot = () => json({ order: {
    id: 11, payment: { cardLast4: "9876" },
    items: [
      { productId: "p-102", unitPriceCents: 550, lineTotalCents: 1650 },
      { productId: "p-101", unitPriceCents: 1234, lineTotalCents: 2468 }
    ]
  } });

  async function expand() {
    await act(async () => row(11).querySelector("summary").click());
    await flush();
  }

  it("shows delivery and customer IDs, total and each purchased quantity without private data", async () => {
    const fetch = mockApi();
    await render(<DeliveryManagementPage />);
    const card = row(11);
    expect([...card.querySelectorAll(".delivery-facts dd")].map((item) => item.textContent))
      .toEqual(["11", "27", "No", "$41.18"]);
    expect(card.textContent).not.toContain("Private Buyer");
    expect(card.textContent).not.toContain("private@example.test");
    expect(card.textContent).toContain("42 Example Street");
    expect(card.querySelectorAll("li")[0].textContent).toMatch(/Studio Headphones.*p-101.*Quantity 2/);
    expect(card.querySelectorAll("li")[1].textContent).toMatch(/Portable Speaker.*p-102.*Quantity 3/);
    expect(row(13).textContent).toContain("CompletedYes");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("uses historical prices matched by product ID and retains them across transitions", async () => {
    const fetch = mockApi({ order: snapshot, patch: () => json({ delivery: delivery(11, "in-transit", "delivered") }) });
    await render(<DeliveryManagementPage />);
    await expand();
    expect([...row(11).querySelectorAll(".delivery-prices dd")].map((item) => item.textContent))
      .toEqual(["$12.34 each · Line total $24.68", "$5.50 each · Line total $16.50"]);
    expect(row(11).textContent).not.toContain("9876");
    await click("Mark order #11 as In transit");
    expect(row(11).textContent).toContain("$24.68");
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/deliveries", "/api/orders/11", "/api/deliveries/11"]);
  });

  it("shows completion immediately and prevents another transition", async () => {
    mockApi({ patch: () => json({ delivery: delivery(12, "delivered", null) }) });
    await render(<DeliveryManagementPage />);
    await click("Mark order #12 as Delivered");
    expect(row(12).textContent).toContain("CompletedYes");
    expectCardActions(12);
  });

  it("stops offering transitions after a concurrent customer cancellation", async () => {
    mockApi({ patch: () => failure(409, { code: "invalid_transition", currentStatus: "cancelled", allowedNext: null }) });
    await render(<DeliveryManagementPage />);
    await click("Mark order #11 as In transit");
    expect(row(11).textContent).toContain("Cancelled");
    expect(row(11).textContent).toContain("CompletedNo");
    expect(row(11).querySelector("button")).toBeNull();
  });

  it("retries historical prices independently of shipment controls", async () => {
    mockApi({ order: vi.fn().mockImplementationOnce(() => failure(500)).mockImplementation(snapshot) });
    await render(<DeliveryManagementPage />);
    await expand();
    expect(row(11).textContent).toContain("Could not load purchase prices");
    expect(button("Mark order #11 as In transit").disabled).toBe(false);
    await click("Retry prices");
    expect(row(11).textContent).toContain("$12.34 each");
  });

  it.each([401, 403])("clears delivery details when price access returns %s", async (status) => {
    mockApi({ order: () => failure(status) });
    await render(<DeliveryManagementPage />);
    await expand();
    expect(row(11)).toBeNull();
    expect(container.textContent).toContain(status === 401 ? "session expired" : "Only product managers");
  });

  it.each(["sales_manager", "support_agent"])("hides deliveries for %s", async (role) => {
    const fetch = mockApi({ user: { ...manager, role } });
    await render(<App />);
    expect(button("Manage deliveries")).toBeUndefined();
    expect(fetch.mock.calls.some(([url]) => url.startsWith("/api/deliveries"))).toBe(false);
  });
});

describe("manager invoice access", () => {
  const invoice = (orderId) => json({ invoice: {
    orderId, number: `Invoice-${orderId}`, issuedAt: "2026-12-01T10:00:00Z", currency: "USD",
    deliveryAddress: "12 Example Road", totalCents: 2468,
    items: [{ productId: "p-101", name: "Historical name", quantity: 2, unitPriceCents: 1234, lineTotalCents: 2468 }],
    customer: { email: "private@example.test" }, payment: { cardLast4: "9876" }
  } });
  const action = (id, label) => act(async () => button(label, row(id)).click());

  it("loads only the requested order once, hides private fields and retains the invoice across shipping", async () => {
    let finish;
    const order = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    mockApi({ order });
    await render(<DeliveryManagementPage />);
    expect(order).not.toHaveBeenCalled();
    const view = button("View invoice", row(11));
    await act(async () => { view.click(); view.click(); });
    expect(order).toHaveBeenCalledExactlyOnceWith("/api/orders/11/invoice");
    expect(row(11).textContent).toContain("Loading invoice");
    await act(async () => finish(invoice(11)));
    expect(row(11).textContent).toContain("Invoice-11");
    expect(row(11).textContent).toContain("$12.34");
    expect(row(11).textContent).not.toMatch(/private@example|9876/);
    expect(row(12).textContent).not.toContain("Invoice-11");
    await click("Mark order #11 as In transit");
    expect(row(11).textContent).toContain("Invoice-11");
    expect(button("Mark order #11 as Delivered")).toBeDefined();
    await action(11, "Hide invoice");
    expect(row(11).textContent).not.toContain("Historical name");
  });

  it("rejects a mismatched order without displaying its invoice", async () => {
    mockApi({ order: () => invoice(12) });
    await render(<DeliveryManagementPage />);
    await action(11, "View invoice");
    expect(row(11).textContent).not.toContain("Invoice-12");
    expect(row(11).querySelector('[role="alert"]').textContent).toContain("Could not load");
  });

  it("keeps missing invoices and retryable network errors local to their cards", async () => {
    mockApi({ order: vi.fn().mockResolvedValueOnce(failure(404))
      .mockRejectedValueOnce(new TypeError()).mockResolvedValueOnce(invoice(12)) });
    await render(<DeliveryManagementPage />);
    await action(11, "View invoice");
    await action(12, "View invoice");
    expect(row(11).textContent).toContain("This invoice is unavailable");
    expect(row(12).textContent).toContain("Could not load the invoice");
    await action(12, "Try again");
    expect(row(12).textContent).toContain("Invoice-12");
    expect(button("Mark order #11 as In transit").disabled).toBe(false);
  });

  it("uses the delivered order PDF endpoint once while pending and allows retry on failure", async () => {
    let finish;
    const order = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    mockApi({ order });
    await render(<DeliveryManagementPage />);
    const download = button("Download PDF invoice", row(13));
    await act(async () => { download.click(); download.click(); });
    expect(order).toHaveBeenCalledExactlyOnceWith("/api/orders/13/invoice.pdf");
    expect(download.disabled).toBe(true);
    await act(async () => finish(failure(503)));
    expect(row(13).textContent).toContain("Could not download");
    expect(download.disabled).toBe(false);
    expect(button("Mark order #11 as In transit").disabled).toBe(false);
  });

  it.each([[401, "View invoice"], [403, "Download PDF invoice"]])("clears open invoices on HTTP %s from %s", async (status, label) => {
    mockApi({ order: vi.fn().mockResolvedValueOnce(invoice(11)).mockResolvedValueOnce(failure(status)) });
    const onSignIn = vi.fn();
    await render(<DeliveryManagementPage onSignIn={onSignIn} />);
    await action(11, "View invoice");
    expect(container.textContent).toContain("Invoice-11");
    await action(12, label);
    expect(container.textContent).not.toContain("Invoice-11");
    expect(row(11)).toBeNull();
    if (status === 401) {
      await click("Sign in again");
      expect(onSignIn).toHaveBeenCalledOnce();
    } else expect(container.textContent).toContain("Only product managers");
  });
});

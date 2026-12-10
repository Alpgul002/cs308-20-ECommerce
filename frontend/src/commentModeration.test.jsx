// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App.jsx";
import CommentModerationPage from "./CommentModerationPage.jsx";
import ProductFeedback from "./ProductFeedback.jsx";

const manager = { id: 1, role: "product_manager", email: "manager@example.test", name: "Demo Manager" };
const customer = { id: 2, role: "customer", email: "buyer@example.test", name: "Demo Buyer" };
const queuePath = "/api/admin/reviews";
const feedbackPath = "/api/products/p-101/feedback";
const comment = (id) => ({
  id, productId: "p-101", productName: "Studio Headphones", authorId: 2, author: "Demo Buyer",
  body: `Test comment #${id}`, createdAt: "2026-12-02T08:00:00.000Z", status: "pending", revision: "first"
});
const json = (data, status = 200) => Response.json(data, { status });
const page = (reviews, nextAfter = null) => json({ reviews, nextAfter });
const fail = (status, code) => json({ error: "Test error", code }, status);
const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

let root;
let container;

function mockApi({ user = manager, load = () => page([comment(1)]),
  decide = (id, status) => json({ review: { id, status } }) } = {}) {
  const fetch = vi.fn(async (url, request) => {
    if (url === "/api/auth/me") return user ? json({ user }) : fail(401);
    if (url === "/api/auth/login") return json({ user });
    if (url === "/api/cart") return json({ items: [] });
    if (url === "/api/categories") return json({ categories: [] });
    if (url.startsWith("/api/products")) return json({ products: [] });
    if (url === "/api/deliveries") return json({ deliveries: [] });
    if (url.startsWith(queuePath + "?")) return load(url);
    if (url.startsWith(queuePath + "/")) return decide(Number(url.split("/").at(-1)), JSON.parse(request.body).status);
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function button(name) {
  return [...container.querySelectorAll("button")].find((node) =>
    (node.getAttribute("aria-label") ?? node.textContent.trim()) === name);
}

async function click(name) {
  const target = button(name);
  expect(target).toBeDefined();
  await act(async () => target.click());
  await flush();
}

async function render(element = <CommentModerationPage />) {
  await act(async () => root.render(element));
  await flush();
}

function row(id) {
  return container.querySelector(`[aria-labelledby="pending-comment-${id}"]`);
}

function type(input, value) {
  const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set;
  set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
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

describe("manager moderation navigation", () => {
  it("shows both manager entry points and preserves delivery navigation", async () => {
    mockApi();
    await render(<App />);
    await click("Manage deliveries");
    expect(container.querySelector("h1").textContent).toBe("Manage deliveries");
    await click("Back to store");
    await click("Moderate comments");
    expect(container.querySelector("h1").textContent).toBe("Moderate comments");
    expect(row(1)).not.toBeNull();
  });

  it.each([null, customer])("hides moderation controls for %s", async (user) => {
    const fetch = mockApi({ user });
    await render(<App />);
    expect(button("Moderate comments")).toBeUndefined();
    expect(fetch.mock.calls.some(([url]) => url.startsWith(queuePath))).toBe(false);
  });

  it("reopens moderation after the manager signs in again", async () => {
    let calls = 0;
    mockApi({ load: () => ++calls === 1 ? fail(401) : page([comment(1)]) });
    await render(<App />);
    await click("Moderate comments");
    expect(container.querySelector('[role="alert"]').textContent).toContain("Your session expired");
    await click("Sign in again");
    await act(async () => {
      type(container.querySelector('input[type="email"]'), manager.email);
      type(container.querySelector('input[type="password"]'), "fictional-demo");
    });
    await click("Sign in");
    expect(row(1)).not.toBeNull();
  });
});

describe("pending review queue", () => {
  it("shows loading then an empty queue", async () => {
    let resolve;
    mockApi({ load: () => new Promise((done) => { resolve = done; }) });
    await render();
    expect(container.textContent).toContain("Loading pending comments");
    await act(async () => resolve(page([])));
    expect(container.textContent).toContain("No pending comments.");
  });

  it("shows the submitted author, product, comment, date and status", async () => {
    mockApi();
    await render();
    expect(row(1).textContent).toContain("Studio Headphones");
    expect(row(1).textContent).toContain("Demo Buyer");
    expect(row(1).textContent).toContain("Test comment #1");
    expect(row(1).textContent).toContain("Pending");
    expect(row(1).querySelector("time").dateTime).toBe(comment(1).createdAt);
  });

  it.each([["Approve", "approved"], ["Reject", "rejected"]])(
    "%s sends the correct decision and removes the final row",
    async (action, status) => {
      const fetch = mockApi();
      await render();
      await click(`${action} comment #1`);
      expect(fetch).toHaveBeenCalledWith(queuePath + "/1", expect.objectContaining({
        method: "PATCH", credentials: "include", body: JSON.stringify({ status, revision: "first" })
      }));
      expect(row(1)).toBeNull();
      expect(container.textContent).toContain(`Comment #1 was ${status}.`);
      expect(container.textContent).toContain("No pending comments.");
    }
  );

  it("blocks both actions for a pending row and keeps another row usable", async () => {
    let resolve;
    const fetch = mockApi({
      load: () => page([comment(1), comment(2)]),
      decide: (id, status) => id === 1 ? new Promise((done) => { resolve = done; }) : json({ review: { id, status } })
    });
    await render();
    await act(async () => {
      button("Approve comment #1").click();
      button("Reject comment #1").click();
    });
    expect(button("Approve comment #1").disabled).toBe(true);
    expect(button("Reject comment #1").disabled).toBe(true);
    expect(fetch.mock.calls.filter(([url]) => url === queuePath + "/1")).toHaveLength(1);
    await click("Reject comment #2");
    expect(row(2)).toBeNull();
    await act(async () => resolve(fail(503)));
    expect(row(1).querySelector('[role="alert"]').textContent).toContain("Could not save this decision");
    expect(button("Approve comment #1").disabled).toBe(false);
  });

  it("reports a stale decision and drops the already decided review", async () => {
    mockApi({ decide: () => fail(409, "review_already_decided") });
    await render();
    await click("Reject comment #1");
    expect(row(1)).toBeNull();
    expect(container.textContent).toContain("has already been decided");
  });

  it("reloads the edited comment before the manager can decide again", async () => {
    let edited = false;
    mockApi({
      load: () => page([edited ? { ...comment(1), body: "Edited comment", revision: "second" } : comment(1)]),
      decide: () => {
        edited = true;
        return fail(409, "review_changed");
      }
    });
    await render();
    await click("Approve comment #1");
    expect(row(1).textContent).toContain("Edited comment");
    expect(container.textContent).toContain("Review the new version before deciding.");
  });

  it("shows forbidden instead of leaving a queue visible", async () => {
    mockApi({ load: () => fail(403) });
    await render();
    expect(container.querySelector('[role="alert"]').textContent).toContain("Only product managers");
    expect(row(1)).toBeNull();
  });

  it("retries an initial network failure", async () => {
    let calls = 0;
    mockApi({ load: () => {
      if (++calls === 1) throw new TypeError("Network unavailable");
      return page([comment(1)]);
    } });
    await render();
    expect(container.querySelector('[role="alert"]').textContent).toContain("Could not load pending comments");
    await click("Try again");
    expect(row(1)).not.toBeNull();
  });

  it("follows nextAfter once, appends unique rows, and hides the action when exhausted", async () => {
    let resolve;
    const fetch = mockApi({ load: (url) => url.endsWith("after=1")
      ? new Promise((done) => { resolve = done; }) : page([comment(1)], 1) });
    await render();
    const more = button("Load more comments");
    await act(async () => { more.click(); more.click(); });
    expect(more.disabled).toBe(true);
    expect(fetch.mock.calls.filter(([url]) => url === queuePath + "?status=pending&after=1")).toHaveLength(1);
    expect(row(1)).not.toBeNull();
    await act(async () => resolve(page([comment(1), comment(2), comment(2)])));
    expect(container.querySelectorAll("article")).toHaveLength(2);
    expect(row(2)).not.toBeNull();
    expect(button("Load more comments")).toBeUndefined();
  });

  it("preserves the loaded page when loading more fails", async () => {
    mockApi({ load: (url) => url.endsWith("after=1") ? fail(503) : page([comment(1)], 1) });
    await render();
    await click("Load more comments");
    expect(row(1)).not.toBeNull();
    expect(container.querySelector('[role="alert"]').textContent).toContain("Could not load more comments");
    expect(button("Load more comments").disabled).toBe(false);
  });
});

it("preserves submission, pending/rejected notices, and approved visibility on customer feedback", async () => {
  let state = {
    canReview: true,
    reviews: [{ id: 7, author: "Demo Reviewer", body: "Approved comment" }]
  };
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    if (url === feedbackPath + "/reviews") {
      const review = { id: 8, body: JSON.parse(options.body).body, revision: "first", status: "pending" };
      state = { ...state, canReview: false, myReviewStatus: "pending", myReview: review };
      return json({ ok: true, review }, 201);
    }
    return json(state);
  }));
  await render(<ProductFeedback productId="p-101" user={customer} />);
  await act(async () => type(container.querySelector("textarea"), "Private comment"));
  await click("Submit review");
  expect(container.textContent).toContain("Your review is awaiting approval.");
  expect(container.textContent).toContain("Approved comment");
  expect(container.textContent).not.toContain("Private comment");
  state = { ...state, canReview: true, myReviewStatus: "rejected", myReview: { ...state.myReview, status: "rejected" } };
  await render(<ProductFeedback key="after-decision" productId="p-101" user={customer} />);
  expect(container.textContent).toContain("Your review was declined.");
  expect(container.textContent).not.toContain("Private comment");
});

// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProductFeedback from "./ProductFeedback.jsx";

const path = "/api/products/p-101/feedback";
const user = { id: 1, role: "customer" };
const rating = { average: 4.125, count: 8, myRating: 4 };
const initial = {
  rating, canRate: true, eligibility: { eligible: true, reason: null },
  canReview: true, likes: 0, liked: false,
  reviews: [{ id: 3, author: "Demo Buyer", body: "Published comment", likes: 0, liked: false }]
};

let container;
let root;
let fetchMock;
let onSignIn;

function mockApi({ feedback = initial, put = () => Response.json({
  rating: { average: 4.75, count: 9, myRating: 5 }
}) } = {}) {
  let current = feedback;
  fetchMock = vi.fn(async (url, request) => {
    if (url === path + "/rating") return put(request);
    if (url === path + "/reviews") {
      current = { ...current, canReview: false, myReviewStatus: "pending" };
      return Response.json({
        review: { id: 4, status: "pending", body: JSON.parse(request.body).body, revision: "first" }
      }, { status: 201 });
    }
    if (url === path) return Response.json(current);
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
}

async function render(account = user) {
  await act(async () => root.render(<ProductFeedback productId="p-101" user={account} onSignIn={onSignIn} />));
}

function radio(value) {
  return container.querySelector(`input[type="radio"][value="${value}"]`);
}

function button(name) {
  return [...container.querySelectorAll("button")].find((node) =>
    (node.getAttribute("aria-label") ?? node.textContent.trim()) === name);
}

function ratingCalls() {
  return fetchMock.mock.calls.filter(([url]) => url === path + "/rating");
}

async function submit(value) {
  await act(async () => radio(value).click());
  await act(async () => button("Save rating").click());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onSignIn = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("customer star ratings", () => {
  it("shows the public average and count and checks the saved personal value", async () => {
    mockApi();
    await render();
    expect(container.textContent).toContain("4.1 out of 5 · 8 ratings");
    expect(container.textContent).toContain("Saved rating: 4 out of 5");
    expect(radio(4).checked).toBe(true);
  });

  it("shows an empty summary for an unrated product", async () => {
    mockApi({ feedback: { ...initial, rating: { average: null, count: 0, myRating: null } } });
    await render();
    expect(container.textContent).toContain("No ratings yet.");
    expect(button("Save rating").disabled).toBe(true);
  });

  it("uses a keyboard-focusable native radio group with accessible names for all five values", async () => {
    mockApi();
    await render();
    expect(container.querySelector("legend").textContent).toBe("Your star rating");
    for (const value of [1, 2, 3, 4, 5]) {
      expect(radio(value).name).toBe("product-rating");
      expect(radio(value).getAttribute("aria-label")).toBe(value === 1 ? "1 star" : `${value} stars`);
    }
    radio(4).focus();
    expect(document.activeElement).toBe(radio(4));
  });

  it.each([1, 2, 3, 4, 5])("submits %s and immediately applies the server summary", async (value) => {
    mockApi({
      feedback: { ...initial, rating: { ...rating, myRating: null } },
      put: () => Response.json({ rating: { average: 4.75, count: 9, myRating: value } })
    });
    await render();
    await submit(value);
    expect(ratingCalls()).toEqual([[path + "/rating", expect.objectContaining({
      method: "PUT", credentials: "include", body: JSON.stringify({ value })
    })]]);
    expect(container.textContent).toContain("4.8 out of 5 · 9 ratings");
    expect(container.textContent).toContain(`Saved rating: ${value} out of 5`);
    expect(radio(value).checked).toBe(true);
    expect(container.querySelector('[role="status"]').textContent).toBe("Rating saved.");
    expect(fetchMock.mock.calls.filter(([url]) => url === path)).toHaveLength(1);
  });

  it("blocks duplicate submissions while the previous confirmed rating stays visible", async () => {
    let resolve;
    mockApi({ put: () => new Promise((done) => { resolve = done; }) });
    await render();
    await act(async () => radio(5).click());
    const form = radio(5).form;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(ratingCalls()).toHaveLength(1);
    expect(container.querySelector("fieldset").disabled).toBe(true);
    expect(button("Saving rating…").disabled).toBe(true);
    expect(container.textContent).toContain("Saved rating: 4 out of 5");
    await act(async () => resolve(Response.json({ rating: { average: 4.75, count: 8, myRating: 5 } })));
    expect(container.textContent).toContain("Saved rating: 5 out of 5");
  });

  it("restores the saved selection and summary on failure", async () => {
    mockApi({ put: () => { throw new TypeError("Network unavailable"); } });
    await render();
    await submit(5);
    expect(radio(4).checked).toBe(true);
    expect(container.textContent).toContain("4.1 out of 5 · 8 ratings");
    expect(container.querySelector('[role="alert"]').textContent).toContain("Cannot reach the store");
  });

  it("offers sign-in and no rating submission for a guest", async () => {
    mockApi({ feedback: { ...initial, canRate: false } });
    await render(null);
    expect(radio(1)).toBeNull();
    await act(async () => button("Sign in to review or rate").click());
    expect(onSignIn).toHaveBeenCalledOnce();
    expect(ratingCalls()).toHaveLength(0);
  });

  it.each([
    ["delivery_required", "once your order is delivered"],
    ["purchase_required", "after a paid purchase is delivered"]
  ])("explains %s without showing a submission control", async (reason, message) => {
    mockApi({ feedback: { ...initial, canRate: false, eligibility: { eligible: false, reason } } });
    await render();
    expect(radio(1)).toBeNull();
    expect(container.textContent).toContain(message);
    expect(ratingCalls()).toHaveLength(0);
  });

  it("offers existing sign-in recovery after a 401", async () => {
    mockApi({ put: () => Response.json({ error: "Sign in" }, { status: 401 }) });
    await render();
    await submit(5);
    expect(container.querySelector('[role="alert"]').textContent).toContain("Your session expired");
    expect(radio(1)).toBeNull();
    await act(async () => button("Sign in again").click());
    expect(onSignIn).toHaveBeenCalledOnce();
  });

  it.each([
    ["guest", null, false, "sign_in_required"],
    ["ineligible customer", user, false, "purchase_required"],
    ["eligible customer", user, true, null],
    ["product manager", { id: 2, role: "product_manager" }, false, "purchase_required"]
  ])("ignores legacy Like data for a %s", async (_role, account, eligible, reason) => {
    mockApi({ feedback: {
      ...initial, canRate: eligible, canReview: eligible, reviewReason: reason,
      eligibility: { eligible, reason }, likes: 91, liked: true,
      reviews: [{ ...initial.reviews[0], likes: 92, liked: true }]
    } });
    await render(account);
    expect(container.textContent).toContain("Published comment");
    expect(container.textContent).not.toMatch(/\bLike(?:d)?\b|91|92/);
    expect(container.querySelectorAll('button[aria-pressed]')).toHaveLength(0);
    expect(Boolean(radio(1))).toBe(eligible);
    expect(Boolean(container.querySelector("textarea"))).toBe(eligible);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([path]);
  });

  it("preserves approved comments and the pending review message", async () => {
    mockApi();
    await render();
    expect(container.textContent).toContain("Published comment");
    const textarea = container.querySelector("textarea");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(textarea, "New comment");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Submit review").click());
    expect(container.textContent).toContain("Your review is awaiting approval.");
    expect(container.textContent).not.toContain("New comment");
    expect(container.textContent).toContain("Published comment");
  });
});

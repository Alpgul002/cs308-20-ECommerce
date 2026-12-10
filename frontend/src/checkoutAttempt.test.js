// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  sessionStorage.clear();
  vi.resetModules();
});

it("recovers the same attempt after the payment page reloads", async () => {
  const { beginAttempt } = await import("./checkoutAttempt.js");
  const key = beginAttempt(17);
  vi.resetModules();
  const reloaded = await import("./checkoutAttempt.js");
  expect(reloaded.beginAttempt(17)).toBe(key);
  expect(Object.values(sessionStorage)).toEqual([key]);
});

it("gives a corrected, newly confirmed payment its own key", async () => {
  const { beginAttempt, finishAttempt } = await import("./checkoutAttempt.js");
  const declined = beginAttempt(17);
  finishAttempt(17, declined);
  expect(beginAttempt(17)).not.toBe(declined);
});

it("keeps pending attempts separate when a different customer signs in", async () => {
  const { beginAttempt, finishAttempt, pendingAttempt } = await import("./checkoutAttempt.js");
  const first = beginAttempt(17);
  const second = beginAttempt(18);
  finishAttempt(18, first);
  expect(pendingAttempt(17)).toBe(first);
  expect(pendingAttempt(18)).toBe(second);
  expect(second).not.toBe(first);
});

it("ignores a late completion after a new attempt has started", async () => {
  const { beginAttempt, finishAttempt, pendingAttempt } = await import("./checkoutAttempt.js");
  const first = beginAttempt(17);
  finishAttempt(17, first);
  const second = beginAttempt(17);
  finishAttempt(17, first);
  expect(pendingAttempt(17)).toBe(second);
});

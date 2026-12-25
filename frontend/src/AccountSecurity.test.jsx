// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App.jsx";
import LoginPage from "./LoginPage.jsx";
import { ProfileSecurity } from "./AccountSecurity.jsx";

let host, root, requests;
const render = (element) => act(async () => root.render(<StrictMode>{element}</StrictMode>));
const click = (text) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent.trim() === text).click());
const submit = () => act(async () => host.querySelector("form").requestSubmit());
const fill = (data) => {
  for (const [name, value] of Object.entries(data)) host.querySelector(`input[name="${name}"]`).value = value;
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  requests = [];
  vi.stubGlobal("fetch", async (url, opts) => {
    requests.push([url, opts.method, JSON.parse(opts.body)]);
    return Response.json({ ok: true });
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  history.replaceState({}, "", "/");
  host.remove();
  vi.unstubAllGlobals();
});

it("requests recovery from sign-in without revealing whether the email exists", async () => {
  await render(<LoginPage />);
  await click("Forgot password?");
  fill({ email: "user@example.test" });
  await submit();
  expect(requests).toEqual([["/api/auth/forgot-password", "POST", { email: "user@example.test" }]]);
  expect(host.textContent).toContain("If an account exists");
  await click("Back to sign in");
  expect(host.querySelector('input[autocomplete="current-password"]')).not.toBeNull();
});

it("opening a verification link clears the fragment and waits for explicit confirmation", async () => {
  history.replaceState({}, "", "/#verify-email=sample-token");
  await render(<App />);
  expect(location.hash).toBe("");
  expect(requests).toEqual([]);
  await click("Verify email");
  expect(requests).toEqual([["/api/auth/verify-email", "POST", { token: "sample-token" }]]);
  expect(host.textContent).toContain("Email verified");
});

it("validates reset passwords and sends the matching password once", async () => {
  history.replaceState({}, "", "/#reset-password=example-token");
  await render(<App />);
  expect(location.hash).toBe("");
  fill({ newPassword: "password", confirm: "password" });
  await submit();
  expect(host.textContent).toContain("at least 15");
  const newPassword = "Orchard house 12!";
  fill({ newPassword });
  await submit();
  expect(host.textContent).toContain("do not match");
  expect(requests).toEqual([]);
  fill({ confirm: newPassword });
  await submit();
  expect(requests).toEqual([["/api/auth/reset-password", "POST", { token: "example-token", newPassword }]]);
  expect(host.querySelector("input")).toBeNull();
  expect(host.textContent).toContain("password has been reset");
});

it("resends verification and changes a password from profile", async () => {
  const onChanged = vi.fn();
  await render(<ProfileSecurity user={{ emailVerified: false }} onChanged={onChanged} />);
  await click("Resend verification email");
  expect(host.textContent).toContain("Check your inbox");
  const newPassword = "New private sentence 997";
  fill({ currentPassword: "old passphrase", newPassword, confirm: newPassword });
  await submit();
  expect(requests).toEqual([
    ["/api/auth/resend-verification", "POST", {}],
    ["/api/auth/change-password", "POST", { currentPassword: "old passphrase", newPassword }]
  ]);
  expect(onChanged).toHaveBeenCalledOnce();
});

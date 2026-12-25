import { expect, test } from "@playwright/test";
import { register } from "./demoHelpers.js";
import { createDatabase } from "../backend/src/db.js";
import { issueLink } from "../backend/src/accountSecurity.js";

test("a customer verifies email, changes their password and signs in again after a reset", async ({ page }) => {
  const customer = await register(page.request);
  const db = createDatabase(process.env.E2E_DB_FILE);
  const user = db.prepare("SELECT id, email FROM users WHERE email = ?").get(customer.email);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const fill = (label, value) => page.getByLabel(label, { exact: true }).fill(value);
  // The separate rehearsal test covers the SMTP transport. Capture only this test account's links here.
  let token;
  const capture = (mail) => { token = mail.token; };
  try {
    await issueLink(db, capture, user, "verify");
    await page.goto("/#verify-email=" + token);
    await button("Verify email").click();
    await expect(page.getByText("Email verified.", { exact: false })).toBeVisible();
    await button("Back to store").click();
    await button("My profile").click();
    await expect(page.getByText("Email verified", { exact: true })).toBeVisible();
    await page.locator("summary").filter({ hasText: "Change password" }).click();
    await fill("Current password", customer.password);
    await fill("New password", "Road to orbit 88");
    await fill("Confirm new password", "Road to orbit 88");
    await button("Save new password").click();
    await expect(page.getByText(/Password changed\. Sign in again/)).toBeVisible();
    expect((await page.request.get("/api/auth/me")).status()).toBe(401);

    await issueLink(db, capture, user, "reset");
    await page.goto("/#reset-password=" + token);
    const passphrase = "A new orbit 89!";
    await fill("New password", passphrase);
    await fill("Confirm new password", passphrase);
    await button("Reset password").click();
    await button("Back to sign in").click();
    await fill("Email address", customer.email);
    await fill("Password", passphrase);
    await button("Sign in").click();
    await expect(button("My profile")).toBeVisible();
  } finally {
    db.close();
  }
});

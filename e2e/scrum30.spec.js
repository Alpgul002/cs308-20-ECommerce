import { test, expect } from "@playwright/test";
import { createDatabase } from "../backend/src/db.js";

test("SCRUM-30 shows a visible adjustment when a guest-cart item reaches zero stock before sign-in", async ({ page }) => {
  const email = `scrum30-zero-stock-${Date.now()}@example.test`;
  const password = "integration-password-1";

  // Create the customer first, then sign out so the next cart write is a guest cart.
  const registration = await page.request.post("/api/auth/register", {
    data: {
      name: "SCRUM-30 Regression Customer",
      email,
      password,
      taxId: "1234567890",
      homeAddress: "Synthetic delivery address 123"
    }
  });
  expect(registration.status()).toBe(201);
  await page.request.post("/api/auth/logout");

  // The guest can add the product while it is in stock.
  const addToGuestCart = await page.request.put("/api/cart/items/p-101", {
    data: { quantity: 1 }
  });
  expect(addToGuestCart.status()).toBe(200);
  expect((await addToGuestCart.json()).items).toEqual([
    { productId: "p-101", quantity: 1 }
  ]);

  const db = createDatabase(process.env.E2E_DB_FILE);
  const originalStock = db.prepare(
    "SELECT stock FROM products WHERE id = 'p-101'"
  ).get().stock;

  try {
    // Simulate the item selling out in another session before this customer signs in.
    db.prepare("UPDATE products SET stock = 0 WHERE id = 'p-101'").run();

    await page.goto("/");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    // The line may be removed from the cart, but it must never disappear silently.
    await expect(page.getByRole("heading", {
      name: "Your bag changed when you signed in"
    })).toBeVisible();
    await expect(page.getByText("Removed (1)", { exact: false })).toBeVisible();
    await expect(page.getByText("Stock changed", { exact: false })).toBeVisible();

    // Verify both the visible cart count and the persisted server-side cart.
    await expect(page.getByRole("button", {
      name: "Open bag with 0 items"
    })).toBeVisible();
    expect((await (await page.request.get("/api/cart")).json()).items).toEqual([]);
  } finally {
    db.prepare("UPDATE products SET stock = ? WHERE id = 'p-101'").run(originalStock);
    db.close();
  }
});

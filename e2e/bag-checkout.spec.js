import { expect, test } from "@playwright/test";
import { createDatabase } from "../backend/src/db.js";
import { register } from "./demoHelpers.js";

for (const width of [1280, 390]) {
  test(`the bag has one checkout action that validates stock and subtotal at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await register(page.request);
    await page.goto("/");
    await page.getByRole("button", { name: "Add Ultrabook 14 to cart" }).click();
    const openBag = page.getByRole("button", { name: "Open bag with 1 items" });
    await openBag.click();
    const bag = page.getByRole("dialog", { name: "Shopping bag (1)" });
    const checkout = bag.getByRole("button", { name: "Checkout", exact: true });
    await expect(bag.getByRole("button", { name: "Check stock & subtotal" })).toHaveCount(0);
    await expect(checkout).toHaveCount(1);
    await expect(bag.getByRole("button", { name: "Increase Ultrabook 14 quantity" })).toBeEnabled();
    await expect(bag.getByRole("button", { name: "Remove Ultrabook 14" })).toBeEnabled();
    await expect(bag.locator(".subtotal-line strong")).toHaveText("$1,099.00");
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth);
    expect(await noOverflow()).toBe(true);

    const db = createDatabase(process.env.E2E_DB_FILE);
    const { stock, price } = db.prepare("SELECT stock, price_cents AS price FROM products WHERE id = 'p-104'").get();
    const changeProduct = db.prepare("UPDATE products SET stock = ?, price_cents = ? WHERE id = 'p-104'");
    try {
      changeProduct.run(0, price + 100);
      await checkout.click();

      const proceed = page.getByRole("button", { name: "Continue to payment" });
      await expect(page.getByText("Out of stock", { exact: true })).toBeVisible();
      await expect(proceed).toBeDisabled();
      await expect(page.locator(".checkout-total strong")).toHaveText("$1,100.00");
      expect(await noOverflow()).toBe(true);

      await page.getByRole("button", { name: "Back to bag" }).click();
      await expect(bag.getByText("Only 0 available")).toBeVisible();
      await expect(bag.locator(".subtotal-line strong")).toHaveText("$1,100.00");
      changeProduct.run(stock, price + 100);
      await checkout.click();
      await expect(proceed).toBeEnabled();
      await proceed.click();
      await expect(page.getByRole("heading", { name: "Payment", exact: true })).toBeVisible();
      await expect(page.locator(".checkout-total strong")).toHaveText("$1,100.00");
      expect(await noOverflow()).toBe(true);
    } finally {
      changeProduct.run(stock, price);
      db.close();
    }
  });
}

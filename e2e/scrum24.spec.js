import { expect, test } from "@playwright/test";
import { createDatabase } from "../backend/src/db.js";
import { openPayment, register, submitPayment } from "./demoHelpers.js";

test("SCRUM-24 last-unit checkout refreshes the filtered list and all nine product fields", async ({ page }) => {
  const id = "p-105";
  const db = createDatabase(process.env.E2E_DB_FILE);
  const { product } = await (await page.request.get(`/api/products/${id}`)).json();
  try {
    db.prepare("UPDATE products SET stock = 1 WHERE id = ?").run(id);
    await register(page.request);
    await page.goto("/?category=computing&search=tactile&sort=price-asc");
    await expect(page.locator(".product-card")).toHaveCount(1);
    await openPayment(page, product.name);
    await submitPayment(page);
    await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
    await page.getByRole("button", { name: "Continue shopping" }).click();

    const card = page.locator(".product-card");
    await expect(card).toHaveCount(1);
    await expect(card.getByRole("button", { name: `${product.name} is out of stock` })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Open bag with 0 items" })).toBeVisible();
    await expect(page.getByRole("searchbox")).toHaveValue("tactile");
    await expect(page.getByLabel("Sort products")).toHaveValue("price-asc");
    await card.getByRole("button", { name: `View ${product.name} details` }).click();
    await expect(page.getByRole("heading", { name: product.name })).toBeVisible();
    await expect(page.locator(".detail-description")).toHaveText(product.description);
    await expect(page.locator(".detail-price")).toHaveText(`$${(product.priceCents / 100).toFixed(2)}`);
    for (const [label, value] of Object.entries({
      "Product ID": id, Model: product.model, "Serial number": product.serialNumber,
      Warranty: `${product.warrantyStatus} · ${product.warrantyMonths} months`,
      Distributor: product.distributor, "Quantity in stock": "0"
    })) {
      await expect(page.locator(".spec-grid div").filter({ has: page.getByText(label, { exact: true }) }).locator("dd")).toHaveText(value);
    }
    await expect(page.getByRole("button", { name: "Out of stock", exact: true })).toBeDisabled();
    await test.info().attach("Product fields after the last unit was sold", {
      body: await page.locator(".detail-content").screenshot(), contentType: "image/png"
    });
    await page.getByRole("button", { name: "Back to products" }).click();
    await page.getByLabel("In stock only").check();
    await expect(page.locator(".product-card")).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("No matches this time")).toBeVisible();
    await expect(page.getByLabel("In stock only")).toBeChecked();
  } finally {
    db.prepare("UPDATE products SET stock = ? WHERE id = ?").run(product.stock, id);
    db.close();
  }
});

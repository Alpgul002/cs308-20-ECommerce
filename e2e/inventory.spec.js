import { expect, test } from "@playwright/test";
import { createDatabase } from "../backend/src/db.js";
import { ROLES } from "../backend/src/auth.js";
import { createStaff, STAFF_PASSWORD } from "../backend/test-support/helpers.js";

for (const width of [1280, 390]) {
  test(`product manager browses the complete inventory at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const db = createDatabase(process.env.E2E_DB_FILE);
    let staff;
    try {
      staff = await createStaff(db, ROLES.PRODUCT_MANAGER, `inventory-${width}@example.test`);
    } finally {
      db.close();
    }
    const login = await page.request.post("/api/auth/login", { data: { email: staff.email, password: STAFF_PASSWORD } });
    expect(login.ok()).toBe(true);
    const { products } = await (await page.request.get("/api/products")).json();
    const soldOut = products.find((product) => product.stock === 0);
    const noOverflow = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    };
    await page.goto("/");
    const open = page.getByRole("button", { name: "Inventory", exact: true });
    await expect(open).toBeVisible();
    await noOverflow();
    await open.press("Enter");
    await expect(page.getByRole("heading", { name: "Inventory" })).toBeFocused();
    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(products.length);
    await noOverflow();
    const search = page.getByRole("searchbox");
    await page.keyboard.press("Tab");
    await expect(search).toBeFocused();
    const { categories } = await (await page.request.get("/api/categories")).json();
    const panel = page.locator(".category-management");
    await panel.locator("summary").press("Enter");
    await expect(panel.getByRole("button", { name: "Create category" })).toBeDisabled();
    await expect(panel.locator("li")).toHaveCount(categories.length);
    for (const category of categories) {
      await expect(panel.getByRole("button", { name: `Remove category ${category.name}`, exact: true })).toBeDisabled();
      await expect(panel.locator("li").filter({ hasText: category.name })).toContainText(`${category.productCount} active`);
    }
    await noOverflow();
    await panel.locator("summary").press("Enter");
    await search.fill(soldOut.id.toUpperCase());
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(soldOut.name);
    await search.fill(soldOut.name.toLowerCase());
    await page.getByRole("combobox", { name: "Category" }).selectOption(soldOut.categorySlug);
    const availability = page.getByRole("combobox", { name: "Availability" });
    await availability.selectOption("in");
    await expect(page.getByRole("status")).toContainText("No matching products");
    await availability.selectOption("out");
    await expect(rows).toContainText("Out of stock");
    await noOverflow();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(rows).toHaveCount(products.length);
    await page.getByRole("button", { name: "Back to store" }).click();
    await page.request.post("/api/auth/logout");
    await open.click();
    await expect(page.getByRole("alert")).toContainText("session expired");
    await expect(rows).toHaveCount(0);
    await page.getByRole("button", { name: "Sign in again" }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  });
}

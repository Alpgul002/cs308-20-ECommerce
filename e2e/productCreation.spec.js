import { expect, test } from "@playwright/test";
import { createDatabase } from "../backend/src/db.js";
import { ROLES } from "../backend/src/auth.js";
import { createStaff, STAFF_PASSWORD } from "../backend/test-support/helpers.js";
import { register } from "./demoHelpers.js";

async function login(page, db, role, tag) {
  const staff = await createStaff(db, role, `creation-${tag}@example.test`);
  const response = await page.request.post("/api/auth/login", { data: { email: staff.email, password: STAFF_PASSWORD } });
  expect(response.ok()).toBe(true);
}

for (const width of [1280, 390]) {
  test(`manager creates a persistent product at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const db = createDatabase(process.env.E2E_DB_FILE);
    const serial = `SCRUM61-${width}`;
    const name = `Orbit Monitor ${width}`;
    const button = (label) => page.getByRole("button", { name: label, exact: true });
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    try {
      await login(page, db, ROLES.PRODUCT_MANAGER, width);
      await page.goto("/");
      await button("Inventory").click();
      await page.getByRole("searchbox").fill("No such item");
      await button("Add product").press("Enter");
      const form = page.getByRole("form", { name: "Add product" });
      await expect(form.getByLabel("Product name")).toBeFocused();
      await noOverflow();
      await button("Cancel").click();
      await expect(button("Add product")).toBeFocused();
      await expect(page.getByRole("searchbox")).toHaveValue("No such item");
      await button("Add product").click();
      for (const [label, value] of Object.entries({
        "Product name": name, Brand: "Orbit", Model: "M1", "Serial number": serial,
        Distributor: "Orbit Distribution", Description: "Compact display", "Initial stock": "12",
        "Warranty months": "24", "Warranty status": "Active", "Initial price (USD)": "89.95"
      })) await form.getByLabel(label, { exact: true }).fill(value);
      await form.getByLabel("Category").selectOption("computing");
      await form.getByLabel("Artwork (optional)").selectOption("laptop");
      await form.getByLabel("Accent (optional)").selectOption("mint");
      const posted = page.waitForResponse((r) => r.url().endsWith("/api/products") && r.request().method() === "POST");
      await button("Create product").click();
      const response = await posted;
      expect(response.status()).toBe(201);
      const { product } = await response.json();
      expect(product).toMatchObject({ name, priceCents: 8995, costCents: 4497, imageKey: "laptop", accent: "mint" });
      await expect(page.getByText(`Created ${name} (${product.id}).`)).toBeVisible();
      await expect(page.getByRole("searchbox")).toHaveValue(product.id);
      const row = page.locator("tbody tr").filter({ hasText: name });
      await expect(row).toContainText("$89.95");
      await noOverflow();
      await button("Back to store").click();
      await expect(button(name)).toBeVisible();
      await page.reload();
      await expect(button(name)).toBeVisible();
      await button("Inventory").click();
      await expect(row).toContainText(product.id);
      await noOverflow();
    } finally {
      // Other scenarios share the isolated catalog and expect its original nine rows.
      db.prepare("DELETE FROM products WHERE serial_number = ?").run(serial);
      db.close();
    }
  });
}

test("guest, customer, sales and support accounts cannot create products", async ({ page }) => {
  const db = createDatabase(process.env.E2E_DB_FILE);
  try {
    for (const role of [null, ROLES.CUSTOMER, ROLES.SALES_MANAGER, ROLES.SUPPORT_AGENT]) {
      if (role === ROLES.CUSTOMER) await register(page.request);
      else if (role) await login(page, db, role, role);
      await page.goto("/");
      await expect(page.getByRole("button", { name: role ? "My profile" : "Sign in", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /^(Inventory|Add product)$/ })).toHaveCount(0);
      expect((await page.request.post("/api/products", { data: {} })).status()).toBe(role ? 403 : 401);
      if (role) await page.request.post("/api/auth/logout");
    }
  } finally {
    db.close();
  }
});

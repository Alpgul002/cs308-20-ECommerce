import { expect, test } from "@playwright/test";
import { basename, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createDatabase } from "../backend/src/db.js";
import { registerCustomer, ROLES, validateRegistration } from "../backend/src/auth.js";
import { createStaff, FAST_ROUNDS, STAFF_PASSWORD } from "../backend/test-support/helpers.js";
import { demoCustomer, pay } from "./demoHelpers.js";

for (const width of [1280, 390]) {
  test(`manager sees historical multi-item delivery and customer sees transitions at ${width}px`, async ({ page, browser, baseURL }) => {
    const file = process.env.E2E_DB_FILE;
    expect(dirname(file)).toBe(tmpdir());
    expect(basename(file)).toMatch(/^orbit-e2e-[a-f0-9-]+\.sqlite$/);
    const db = createDatabase(file);
    const customer = { ...demoCustomer(), homeAddress: "12 Example Road, " + "A".repeat(130) };
    let staff;
    try {
      // Seed through the registration service so these fixtures do not consume
      // the shared server's public sign-up quota for unrelated browser tests.
      await registerCustomer(db, validateRegistration(customer), { rounds: FAST_ROUNDS });
      staff = await createStaff(db, ROLES.PRODUCT_MANAGER, `history-${width}@example.test`);
    } finally {
      db.close();
    }
    const viewport = { width, height: 900 };
    await page.setViewportSize(viewport);
    const buyer = await browser.newPage({ baseURL, viewport });
    try {
      const login = await page.request.post("/api/auth/login", { data: { email: staff.email, password: STAFF_PASSWORD } });
      expect(login.ok()).toBe(true);
      const buyerLogin = await buyer.request.post("/api/auth/login", {
        data: { email: customer.email, password: customer.password }
      });
      expect(buyerLogin.ok()).toBe(true);
      const { user } = await (await buyer.request.get("/api/auth/me")).json();
      const products = [];
      for (const [tag, quantity, priceCents] of [["Radio", 2, 1234], ["Speaker", 3, 550]]) {
        const response = await page.request.post("/api/products", { data: {
          name: `Delivery ${tag} ${width}`, serialNumber: `DEL-${tag}-${width}`, categorySlug: "audio",
          brand: "Orbit", model: tag, description: "Delivery test", stock: 5, priceCents,
          warrantyMonths: 12, warrantyStatus: "Active", distributor: "Test Distribution"
        } });
        expect(response.status()).toBe(201);
        const { product } = await response.json();
        products.push(product);
        expect((await buyer.request.put(`/api/cart/items/${product.id}`, { data: { quantity } })).ok()).toBe(true);
      }
      const paid = await pay(buyer.request);
      expect(paid.status()).toBe(201);
      const { order } = await paid.json();
      expect((await page.request.delete(`/api/products/${products[0].id}`)).ok()).toBe(true);

      const card = page.getByRole("article", { name: `Order #${order.id}`, exact: true });
      const open = async () => {
        await page.getByRole("button", { name: "Manage deliveries", exact: true }).click();
        await expect(card).toBeVisible();
      };
      await page.goto("/");
      await open();
      await expect(card).toContainText(customer.homeAddress);
      await expect(card).not.toContainText(customer.email);
      await expect(card.locator(".delivery-facts dd")).toHaveText([String(order.id), String(user.id), "No", "$41.18"]);
      for (const [index, product] of products.entries()) {
        const line = card.getByRole("listitem").filter({ hasText: product.id });
        await expect(line).toContainText(product.name);
        await expect(line).toContainText(`Quantity ${index + 2}`);
      }
      await card.getByText("Purchase prices", { exact: true }).press("Enter");
      await expect(card.locator(".delivery-prices dd")).toHaveText(["$12.34 each · Line total $24.68", "$5.50 each · Line total $16.50"]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      for (const label of ["In transit", "Delivered"]) {
        await card.getByRole("button", { name: `Mark order #${order.id} as ${label}` }).click();
        await expect(card.locator(".order-delivery-status strong")).toHaveText(label);
        await page.reload();
        await open();
        await expect(card.locator(".order-delivery-status strong")).toHaveText(label);
        await expect(card.locator(".delivery-facts dd").nth(2)).toHaveText(label === "Delivered" ? "Yes" : "No");
        await buyer.goto("/");
        await buyer.getByRole("button", { name: "My orders", exact: true }).click();
        const history = buyer.getByRole("article", { name: `Order #${order.id}`, exact: true });
        await expect(history.locator(".order-delivery-status strong")).toHaveText(label);
        await expect(history).toContainText(products[0].name);
        const feedback = await (await buyer.request.get(`/api/products/${products[1].id}/feedback`)).json();
        const preview = history.locator(".return-request");
        if (label === "Delivered") {
          await preview.locator("summary").press("Enter");
          const boxes = preview.getByRole("checkbox");
          await boxes.nth(0).press("Space");
          await boxes.nth(1).press("Space");
          await preview.getByLabel(`Return quantity for ${products[1].name}`).fill("2");
          await expect(preview).toContainText("$23.34");
          await expect(preview.getByRole("button", { name: "Submit return" })).toBeDisabled();
          expect(await buyer.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        } else {
          await expect(preview).toHaveCount(0);
        }
        expect(feedback.canRate).toBe(label === "Delivered");
        expect(feedback.canReview).toBe(label === "Delivered");
      }
      await expect(card.getByRole("button", { name: /Mark order/ })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect((await page.request.delete(`/api/products/${products[1].id}`)).ok()).toBe(true);
    } finally {
      await buyer.close();
    }
  });
}

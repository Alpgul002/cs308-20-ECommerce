import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createDatabase } from "../backend/src/db.js";
import { registerCustomer, ROLES, validateRegistration } from "../backend/src/auth.js";
import { createStaff, FAST_ROUNDS, STAFF_PASSWORD } from "../backend/test-support/helpers.js";
import { demoCustomer, pay } from "./demoHelpers.js";

async function login(api, account) {
  const response = await api.post("/api/auth/login", { data: { email: account.email, password: account.password } });
  expect(response.ok()).toBe(true);
}

for (const width of [1280, 390]) {
  test(`manager opens and downloads historical individual and corporate invoices at ${width}px`, async ({ page, request, browser, baseURL }) => {
    const file = process.env.E2E_DB_FILE;
    expect(dirname(file)).toBe(tmpdir());
    expect(basename(file)).toMatch(/^orbit-e2e-[a-f0-9-]+\.sqlite$/);
    const db = createDatabase(file);
    const customer = demoCustomer();
    const other = demoCustomer();
    let manager, agent;
    try {
      for (const account of [customer, other]) {
        await registerCustomer(db, validateRegistration(account), { rounds: FAST_ROUNDS });
      }
      manager = await createStaff(db, ROLES.PRODUCT_MANAGER, `billing-manager-${width}@example.test`);
      agent = await createStaff(db, ROLES.SUPPORT_AGENT, `billing-agent-${width}@example.test`);
    } finally {
      db.close();
    }
    const viewport = { width, height: 900 };
    await page.setViewportSize(viewport);
    const buyer = await browser.newPage({ baseURL, viewport });
    try {
      await login(page.request, { ...manager, password: STAFF_PASSWORD });
      await login(buyer.request, customer);
      const create = await page.request.post("/api/products", { data: {
        name: `Historical radio ${width}`, serialNumber: `BILL-${width}`, categorySlug: "audio",
        brand: "Orbit", model: "Radio", description: "Invoice test", stock: 5, priceCents: 1299,
        warrantyMonths: 12, warrantyStatus: "Active", distributor: "Test Distribution"
      } });
      expect(create.status()).toBe(201);
      const { product } = await create.json();
      const purchases = [];
      for (const quantity of [1, 2]) {
        const billing = quantity === 1 ? undefined : {
          type: "corporate", name: "Example Electronics Ltd.", taxOffice: "Test Office", taxId: "1234567890"
        };
        expect((await buyer.request.put(`/api/cart/items/${product.id}`, { data: { quantity } })).ok()).toBe(true);
        const payment = await pay(buyer.request, undefined, billing);
        expect(payment.status()).toBe(201);
        const { order } = await payment.json();
        purchases.push({ id: order.id, billing });
      }
      expect((await page.request.delete(`/api/products/${product.id}`)).ok()).toBe(true);
      const requests = [];
      page.on("request", (req) => {
        if (/\/invoice(\.pdf)?$/.test(req.url())) requests.push(new URL(req.url()).pathname);
      });
      await page.goto("/");
      await page.getByRole("button", { name: "Manage deliveries", exact: true }).click();
      await buyer.goto("/");
      await buyer.getByRole("button", { name: "My orders", exact: true }).click();
      await expect(page.getByRole("button", { name: "View invoice" }).first()).toBeVisible();
      expect(requests).toEqual([]);
      for (const { id, billing } of purchases) {
        const path = `/api/orders/${id}/invoice`;
        const { invoice } = await (await buyer.request.get(path)).json();
        const card = page.getByRole("article", { name: `Order #${id}`, exact: true });
        const customerCard = buyer.getByRole("article", { name: `Order #${id}`, exact: true });
        await card.getByRole("button", { name: "View invoice" }).press("Enter");
        await customerCard.getByRole("button", { name: "View invoice" }).click();
        const region = card.getByRole("region", { name: `Invoice for order #${id}` });
        await expect(region).toContainText(invoice.number);
        await expect(customerCard).toContainText(invoice.number);
        await expect(region).toContainText(billing ? "Corporate invoice" : "Individual invoice");
        await expect(region).toContainText(billing?.name ?? customer.name);
        await expect(region).not.toContainText(customer.email);
        await expect(region).toContainText(product.name);
        await expect(region).toContainText(billing ? "$25.98" : "$12.99");
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        const download = page.waitForEvent("download");
        await card.getByRole("button", { name: "Download PDF invoice" }).press("Enter");
        const file = await download;
        expect(file.suggestedFilename()).toBe(`${invoice.number}.pdf`);
        const pdf = await readFile(await file.path());
        expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
        expect(pdf.equals(await (await buyer.request.get(path + ".pdf")).body())).toBe(true);
        expect(requests.splice(0)).toEqual([path, path + ".pdf"]);
        await card.getByRole("button", { name: "Hide invoice" }).click();
        await expect(region).toBeHidden();
      }
      // Simulate a sign-out or account change in a second tab sharing the session.
      const first = page.getByRole("article", { name: `Order #${purchases[0].id}`, exact: true });
      await first.getByRole("button", { name: "View invoice" }).click();
      await expect(first.locator(".formal-invoice")).toBeVisible();
      await page.request.post("/api/auth/logout");
      if (width === 390) await login(page.request, other);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(page.locator(".formal-invoice")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Manage deliveries" })).toHaveCount(0);

      const path = `/api/orders/${purchases[0].id}/invoice`;
      for (const [account, status] of [[null, 401], [other, 404], [{ ...agent, password: STAFF_PASSWORD }, 403]]) {
        if (account) await login(request, account);
        for (const suffix of ["", ".pdf"]) expect((await request.get(path + suffix)).status()).toBe(status);
        if (account) await request.post("/api/auth/logout");
      }
    } finally {
      await buyer.close();
    }
  });
}

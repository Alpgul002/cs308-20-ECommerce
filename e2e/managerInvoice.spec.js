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

for (const width of [1280, 390]) {
  test(`sales manager prints and downloads only the selected invoice at ${width}px`, async ({ page, request }) => {
    const file = process.env.E2E_DB_FILE;
    expect(dirname(file)).toBe(tmpdir());
    expect(basename(file)).toMatch(/^orbit-e2e-[a-f0-9-]+\.sqlite$/);
    const db = createDatabase(file);
    const customer = demoCustomer();
    let sales, manager;
    try {
      await registerCustomer(db, validateRegistration(customer), { rounds: FAST_ROUNDS });
      sales = await createStaff(db, ROLES.SALES_MANAGER, `sales-invoices-${width}@example.test`);
      manager = await createStaff(db, ROLES.PRODUCT_MANAGER, `sales-stock-${width}@example.test`);
    } finally {
      db.close();
    }

    await login(request, customer);
    await login(page.request, { ...manager, password: STAFF_PASSWORD });
    const products = [];
    for (const model of ["Radio", "Speaker"]) {
      const created = await page.request.post("/api/products", { data: {
        name: `Archive ${model} ${width}`, serialNumber: `SALES-${model}-${width}`, categorySlug: "audio",
        brand: "Orbit", model, description: "Historical purchase", stock: 5, priceCents: 1299,
        warrantyMonths: 12, warrantyStatus: "Active", distributor: "Test Distribution"
      } });
      expect(created.status()).toBe(201);
      products.push((await created.json()).product);
    }
    const orders = [];
    for (const billing of [undefined, {
      type: "corporate", name: "Example Sound Ltd.", taxOffice: "Example", taxId: "1234567890"
    }]) {
      for (const product of products) {
        expect((await request.put(`/api/cart/items/${product.id}`, { data: { quantity: 1 } })).ok()).toBe(true);
      }
      const paid = await pay(request, undefined, billing);
      expect(paid.status()).toBe(201);
      orders.push({ id: (await paid.json()).order.id, billing });
    }
    for (const product of products) {
      expect((await page.request.delete(`/api/products/${product.id}`)).ok()).toBe(true);
    }
    await page.request.post("/api/auth/logout");
    await login(page.request, { ...sales, password: STAFF_PASSWORD });
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      window.printCalls = 0;
      window.print = () => { window.printCalls++; };
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Sales dashboard" }).click();
    const input = page.getByLabel("Order ID", { exact: true });
    for (const { id, billing } of orders) {
      const path = `/api/orders/${id}/invoice`;
      const { invoice } = await (await request.get(path)).json();
      await input.fill(String(id));
      await expect(page.locator(".formal-invoice")).toHaveCount(0);
      await input.press("Enter");
      const sheet = page.locator(".formal-invoice");
      await expect(sheet).toContainText(invoice.number);
      await expect(sheet).toContainText(billing ? "Corporate invoice" : "Individual invoice");
      await expect(sheet).toContainText(billing?.name ?? customer.name);
      await expect(sheet).toContainText("$25.98");
      await expect(sheet).toContainText("VAT");
      await expect(sheet.locator("tbody tr")).toHaveCount(2);
      expect(await sheet.locator(".formal-invoice-table").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      for (const product of products) await expect(sheet).toContainText(product.name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download PDF invoice" }).click();
      const pdf = await download;
      expect(pdf.suggestedFilename()).toBe(invoice.number + ".pdf");
      expect((await readFile(await pdf.path())).equals(await (await request.get(path + ".pdf")).body())).toBe(true);

      await page.getByRole("button", { name: "Print invoice" }).press("Enter");
      expect(await page.evaluate(() => window.printCalls)).toBe(billing ? 2 : 1);
      await page.emulateMedia({ media: "print" });
      await expect(sheet).toBeVisible();
      expect(await page.locator("body").innerText()).toBe(await sheet.innerText());
      await expect(page.locator("button:visible, input:visible")).toHaveCount(0);
      const preview = await page.pdf({ preferCSSPageSize: true });
      expect(preview.subarray(0, 5).toString()).toBe("%PDF-");
      const pages = [...preview.toString("latin1").matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)];
      expect(pages).toHaveLength(1);
      // A4 page dimensions in PDF points, allowing for Chromium rounding.
      expect(Math.abs(Number(pages[0][1]) - 595)).toBeLessThan(2);
      expect(Math.abs(Number(pages[0][2]) - 842)).toBeLessThan(2);
      await page.emulateMedia({ media: "screen" });
    }
    await expect(page.locator(".invoice-list")).toHaveCount(0);
    await checkProposedListing(page, request, orders, width);

    // The isolated suite shares one FIFO outbox. Leave no pending mail from these
    // fixtures for the later SMTP checkout scenario to process.
    const outbox = createDatabase(file);
    try {
      const discard = outbox.prepare("DELETE FROM invoice_email_jobs WHERE order_id = ? AND status = 'pending'");
      for (const { id } of orders) discard.run(id);
    } finally {
      outbox.close();
    }
    await page.request.post("/api/auth/logout");
    await login(page.request, customer);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.locator(".sales-invoices, .formal-invoice")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sales dashboard" })).toHaveCount(0);
  });
}

// Only the collection is mocked. Use real purchases, authorization and invoice details.
async function checkProposedListing(page, buyer, orders, width) {
  const invoices = await Promise.all(orders.map(async ({ id }, index) => {
    const { invoice } = await (await buyer.get(`/api/orders/${id}/invoice`)).json();
    return {
      orderId: id, number: invoice.number, customerName: invoice.buyer.name,
      purchasedAt: index ? "2026-12-02T23:59:59Z" : "2026-12-01T00:00:00Z",
      totalCents: invoice.totalCents, currency: invoice.currency
    };
  }));
  await page.route("**/src/invoiceListing.js*", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace("invoiceListingEnabled = false", "invoiceListingEnabled = true");
    await route.fulfill({ response, body });
  });
  await page.route("**/api/invoices**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const start = query.get("startDate");
    const end = query.get("endDate");
    return route.fulfill({ json: { invoices: invoices.filter(({ purchasedAt }) => {
      const day = purchasedAt.slice(0, 10);
      return (!start || day >= start) && (!end || day <= end);
    }) } });
  });
  await page.reload();
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Sales dashboard").click();
  const rows = page.locator(".invoice-summary");
  await page.getByLabel("Start date").fill("2026-12-02");
  await page.getByLabel("End date").fill("2026-12-01");
  await expect(button("List invoices")).toBeDisabled();
  await page.getByLabel("End date").fill("2026-12-02");
  await button("List invoices").press("Enter");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(invoices[1].customerName);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  await button(`View invoice ${invoices[1].number}`).click();
  await expect(page.locator(".formal-invoice")).toContainText(invoices[1].number);
  await button("Print invoice").click();
  expect(await page.evaluate(() => window.printCalls)).toBe(1);
  await page.emulateMedia({ media: "print" });
  await expect(rows).toBeHidden();
  await expect(page.locator(".formal-invoice")).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await button("Clear dates").click();
  await expect(page.locator(".formal-invoice")).toHaveCount(0);
  await button("List invoices").click();
  await expect(rows).toHaveCount(2);
}

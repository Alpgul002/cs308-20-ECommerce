import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createDatabase } from "../backend/src/db.js";
import { createSmtpInvoiceSender, startInvoiceEmailWorker } from "../backend/src/invoiceEmail.js";
import { TEST_CARDS } from "../backend/src/bank.js";
import { openPayment, register, submitPayment } from "./demoHelpers.js";
import { assertInvoiceReceived, openTestInbox } from "./demoMailbox.js";

test("E02/E03 guest merge, paid checkout, on-screen invoice and matching SMTP attachment", async ({ page }) => {
  const api = page.request;
  const customer = await register(api);
  expect((await api.put("/api/cart/items/p-103", { data: { quantity: 1 } })).ok()).toBeTruthy();
  expect((await api.post("/api/auth/logout")).ok()).toBeTruthy();
  expect((await api.post("/api/checkout", { data: {} })).status()).toBe(401);
  await page.goto("/");
  await page.getByRole("button", { name: "Add Pocket Speaker to cart" }).click();
  await expect(page.getByRole("button", { name: "Open bag with 1 items" })).toBeVisible();
  await page.getByRole("button", { name: "Add Wireless Earbuds to cart" }).click();
  await expect(page.getByRole("button", { name: "Open bag with 2 items" })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Open bag with 2 items" }).click();
  await page.getByRole("button", { name: "Checkout", exact: true }).click();
  await page.getByLabel("Email address").fill(customer.email);
  await page.getByLabel("Password", { exact: true }).fill(customer.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review your delivery" })).toBeVisible();
  await expect(page.getByText("Quantity 2", { exact: true })).toBeVisible();
  await expect(page.getByText("Quantity 1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Continue to payment" }).click();

  const db = createDatabase(process.env.E2E_DB_FILE);
  const inbox = await openTestInbox();
  const stop = startInvoiceEmailWorker(db, createSmtpInvoiceSender(inbox.env));
  try {
    await submitPayment(page);
    await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
    const { orders } = await (await api.get("/api/orders")).json();
    expect(orders).toHaveLength(1);
    const { id } = orders[0];
    const { invoice } = await (await api.get(`/api/orders/${id}/invoice`)).json();
    expect(invoice.totalCents).toBe(8999 + 2 * 7999);
    const storedData = () => page.evaluate(() => ({
      local: Object.entries(localStorage),
      session: Object.entries(sessionStorage)
    }));
    const storageBeforeInvoice = await storedData();
    const confirmation = page.getByRole("region", { name: "Purchased products" });
    await expect(confirmation.locator(".checkout-total strong")).toHaveText("$249.97");
    await confirmation.getByRole("button", { name: "View invoice" }).click();
    const invoiceView = confirmation.getByRole("region", { name: `Invoice for order #${id}` });
    await expect(invoiceView.getByText(invoice.number, { exact: true })).toBeVisible();
    await test.info().attach("Paid order and invoice number", {
      body: await page.getByRole("region", { name: "Purchased products" }).screenshot(), contentType: "image/png"
    });
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download PDF invoice" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`${invoice.number}.pdf`);
    const pdf = await readFile(await file.path());
    await assertInvoiceReceived(inbox, customer.email, invoice.number, pdf);
    expect((await (await api.get(`/api/orders/${id}/invoice/email`)).json()).delivery.status).toBe("sent");
    expect((await (await api.get("/api/cart")).json()).items).toEqual([]);
    await page.getByRole("button", { name: "My orders", exact: true }).click();
    const card = page.getByRole("article", { name: `Order #${id}` });
    await card.getByRole("button", { name: "View invoice" }).click();
    await expect(card.getByText(invoice.number, { exact: true })).toBeVisible();
    const historyDownload = page.waitForEvent("download");
    await card.getByRole("button", { name: "Download PDF invoice" }).click();
    const historyFile = await historyDownload;
    expect(historyFile.suggestedFilename()).toBe(file.suggestedFilename());
    expect(await readFile(await historyFile.path())).toEqual(pdf);
    expect(await storedData()).toEqual(storageBeforeInvoice);
  } finally {
    await stop();
    await inbox.close();
    db.close();
  }
});

test("E04 decline leaves inventory and cart intact, corrected payment gets a new key", async ({ page }) => {
  const api = page.request;
  const keys = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/checkout")) keys.push(request.headers()["idempotency-key"]);
  });
  await register(api);
  const stock = async () => (await (await api.get("/api/products/p-107")).json()).product.stock;
  const before = await stock();
  await page.goto("/");
  await openPayment(page, "Pulse Smartwatch");
  await expect(page.getByText("View test card numbers")).toHaveCount(0);
  await page.getByLabel("Card number").fill("378282246310005");
  await expect(page.getByLabel("Card number")).toHaveValue("3782 8224 6310 005");
  await submitPayment(page, TEST_CARDS.declined);
  await expect(page.getByRole("alert")).toContainText("Payment declined");
  expect((await (await api.get("/api/orders")).json()).orders).toEqual([]);
  expect((await (await api.get("/api/cart")).json()).items).toEqual([{ productId: "p-107", quantity: 1 }]);
  expect(await stock()).toBe(before);
  await submitPayment(page, "378282246310005", "0084");
  await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
  expect(new Set(keys).size).toBe(2);
  expect(await stock()).toBe(before - 1);
});

for (const recovery of ["retry", "reload"]) {
  test(`E04 lost response after bank approval recovers one order on ${recovery}`, async ({ page }) => {
    await register(page.request);
    await page.goto("/");
    await openPayment(page, "Precision Mouse");
    const keys = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/checkout")) keys.push(r.headers()["idempotency-key"]);
    });
    await page.route("**/api/checkout", async (route) => {
      expect((await route.fetch()).status()).toBe(201);
      await route.abort("failed");
    }, { times: 1 });
    await submitPayment(page);
    await expect(page.getByRole("alert")).toContainText("could not confirm");
    if (recovery === "retry") await submitPayment(page);
    else await page.reload();
    await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
    expect(keys).toHaveLength(recovery === "retry" ? 2 : 1);
    expect(new Set(keys).size).toBe(1);
    expect((await (await page.request.get("/api/orders")).json()).orders).toHaveLength(1);
  });
}

for (const change of ["stock", "price"]) {
  test(`E04 ${change} conflict identifies the changed line or total and requires review`, async ({ page }) => {
    const api = page.request;
    await register(api);
    await page.goto("/");
    await openPayment(page, "Ultrabook 14");
    const db = createDatabase(process.env.E2E_DB_FILE);
    const { stock, price_cents: price } = db.prepare("SELECT stock, price_cents FROM products WHERE id='p-104'").get();
    try {
      if (change === "stock") db.prepare("UPDATE products SET stock=0 WHERE id='p-104'").run();
      else db.prepare("UPDATE products SET price_cents=? WHERE id='p-104'").run(price + 100);
      await submitPayment(page);
      await expect(page.getByRole("alert")).toContainText(change === "stock" ? "requested 1, available 0" : "Updated total:");
      await test.info().attach(`${change} conflict`, {
        body: await page.getByRole("alert").screenshot(), contentType: "image/png"
      });
      expect((await (await api.get("/api/orders")).json()).orders).toHaveLength(0);
      await expect(page.getByRole("button", { name: "Place order" })).toBeDisabled();
      await page.getByRole("button", { name: "Back to delivery" }).click();
      await expect(page.locator(".checkout-total strong")).toHaveText(change === "stock" ? "$1,099.00" : "$1,100.00");
      if (change === "stock") await expect(page.getByRole("button", { name: "Continue to payment" })).toBeDisabled();
      else {
        await page.getByRole("button", { name: "Continue to payment" }).click();
        await submitPayment(page);
        await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
      }
    } finally {
      db.prepare("UPDATE products SET stock=?, price_cents=? WHERE id='p-104'").run(stock, price);
      db.close();
    }
  });
}

test("SCRUM-21 expired session returns to authenticated checkout", async ({ page }) => {
  const customer = await register(page.request);
  await page.goto("/");
  await openPayment(page, "Pocket Speaker");
  await page.request.post("/api/auth/logout");
  await submitPayment(page);
  await page.getByRole("button", { name: "Sign in again" }).click();
  await page.getByLabel("Email address").fill(customer.email);
  await page.getByLabel("Password", { exact: true }).fill(customer.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review your delivery" })).toBeVisible();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await submitPayment(page);
  await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
  expect((await (await page.request.get("/api/orders")).json()).orders).toHaveLength(1);
});

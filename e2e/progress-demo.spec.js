import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createDatabase } from "../backend/src/db.js";
import { prepareProgressDemo } from "../backend/scripts/progressDemo.js";
import { createStaff, STAFF_PASSWORD } from "../backend/test-support/helpers.js";
import { ROLES } from "../backend/src/auth.js";
import { createSmtpInvoiceSender, startInvoiceEmailWorker } from "../backend/src/invoiceEmail.js";
import { demoCustomer, submitPayment } from "./demoHelpers.js";
import { assertInvoiceReceived, openTestInbox } from "./demoMailbox.js";

test("professor progress demo: guest purchase through delivery, rating and moderation using real screens", async ({ page, browser, baseURL }) => {
  const db = createDatabase(process.env.E2E_DB_FILE);
  prepareProgressDemo(db);
  const staff = await createStaff(db, ROLES.PRODUCT_MANAGER, "progress-manager@example.test");
  const managerContext = await browser.newContext({ baseURL });
  const manager = await managerContext.newPage();
  const inbox = await openTestInbox();
  const stopMail = startInvoiceEmailWorker(db, createSmtpInvoiceSender(inbox.env));
  const customer = demoCustomer();
  const bComment = "Demo keyboard comment awaiting the manager's decision.";
  const cComment = "The speaker sounds clear and arrived safely.";
  let orderId;
  const search = () => page.getByLabel("Search product name or description");
  const reviews = () => page.getByRole("region", { name: "Reviews", exact: true });
  async function signIn(target, email, password) {
    await target.getByLabel("Email address").fill(email);
    await target.getByLabel("Password", { exact: true }).fill(password);
    await target.getByRole("button", { name: "Sign in", exact: true }).click();
  }
  async function fromHome(name) {
    await page.goto("/");
    await page.getByRole("button", { name: `View ${name} details`, exact: true }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  try {
    await test.step("Home and 1–3: categories, product properties and A=0/B=1/C=34", async () => {
      await page.goto("/");
      for (const name of ["Audio", "Computing", "Wearables", "Photography"]) {
        await expect(page.locator(".category-list").getByRole("button", { name: new RegExp(name) })).toBeVisible();
      }
      await page.locator(".category-list").getByRole("button", { name: /^Audio/ }).click();
      await expect(page.locator(".product-card")).toHaveCount(3);
      for (const [name, stock] of [["Mirrorless Camera", 0], ["Mechanical Keyboard", 1], ["Pocket Speaker", 34]]) {
        await fromHome(name);
        for (const property of ["Product ID", "Model", "Serial number", "Warranty", "Distributor", "Quantity in stock"]) {
          await expect(page.getByText(property, { exact: true })).toBeVisible();
        }
        await expect(page.locator(".detail-stock")).toContainText(stock === 1 ? "Last 1 unit" : stock ? `${stock} pieces available` : "Currently out of stock");
        if (!stock) await expect(page.getByRole("button", { name: "Out of stock", exact: true })).toBeDisabled();
      }
    });
    await test.step("4–9: guest, both sorts, name searches and description search", async () => {
      await page.goto("/");
      await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
      await page.getByLabel("Sort products").selectOption("price-asc");
      await expect(page.locator(".product-card").first()).toContainText("Precision Mouse");
      await page.getByLabel("Sort products").selectOption("price-desc");
      await expect(page.locator(".product-card").first()).toContainText("Ultrabook 14");
      await page.getByLabel("Sort products").selectOption("popular");
      await expect(page.locator(".product-card").first()).toContainText("Studio Headphones");
      await search().fill("Mirrorless Camera");
      await expect(page.locator(".product-card")).toHaveCount(1);
      await expect(page.getByRole("button", { name: "Mirrorless Camera is out of stock" })).toBeDisabled();
      await search().fill("Mechanical Keyboard");
      await expect(page.locator(".stock-tag")).toHaveText("Last 1 unit");
      await page.getByRole("button", { name: "Add Mechanical Keyboard to cart", exact: true }).click();
      await search().fill("water resistance");
      await expect(page.locator(".product-card")).toHaveCount(1);
      await expect(page.locator(".product-card")).toContainText("Pocket Speaker");
      await page.getByRole("button", { name: "Add Pocket Speaker to cart", exact: true }).click();
    });
    await test.step("10–13: guest bag persists, checkout requires auth, new registration and explicit login", async () => {
      await page.reload();
      await page.getByRole("button", { name: "Open bag with 2 items" }).click();
      const bag = page.getByRole("dialog");
      await expect(bag).toContainText("Mechanical Keyboard");
      await expect(bag).toContainText("Pocket Speaker");
      await expect(bag).toContainText("$229.98");
      await expect(bag.getByRole("button", { name: "Increase Mechanical Keyboard quantity" })).toBeDisabled();
      await page.getByRole("button", { name: "Checkout", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Sign in to your account" })).toBeVisible();
      await page.getByRole("button", { name: "Create account", exact: true }).click();
      // Registration asks for a structured delivery address (saved addresses); "Address title" defaults to Home.
      for (const [label, value] of [["Full name", customer.name], ["Email address", customer.email], ["Password", customer.password], ["Tax ID", customer.taxId],
        ["Phone number", "05551234567"], ["Province", "İstanbul"], ["District", "Tuzla"], ["Neighborhood", "Orta"], ["Street address", customer.homeAddress]]) {
        await page.getByLabel(label, { exact: true }).fill(value);
      }
      await page.getByRole("button", { name: "Create account", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Review your delivery" })).toBeVisible();
      // Registration signs in automatically. Explicit sign-out/in also proves login and account-cart persistence.
      await page.getByRole("button", { name: "Back to bag" }).click();
      await page.getByRole("button", { name: "Close shopping bag" }).click();
      await page.getByRole("button", { name: "My profile", exact: true }).click();
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await signIn(page, customer.email, customer.password);
      await page.getByRole("button", { name: "Open bag with 2 items" }).click();
      await page.getByRole("button", { name: "Checkout", exact: true }).click();
      await expect(page.locator(".checkout-total strong")).toHaveText("$229.98");
    });
    await test.step("14–15: payment, on-screen invoice, downloaded PDF equals the actual local SMTP attachment", async () => {
      await page.getByRole("button", { name: "Continue to payment" }).click();
      await submitPayment(page);
      await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
      const { orders } = await (await page.request.get("/api/orders")).json();
      expect(orders).toHaveLength(1);
      orderId = orders[0].id;
      await page.getByRole("button", { name: "View invoice", exact: true }).click();
      const invoiceView = page.getByRole("region", { name: `Invoice for order #${orderId}` });
      await expect(invoiceView).toContainText("$229.98");
      await expect(invoiceView).toContainText("Mechanical Keyboard");
      await expect(invoiceView).toContainText("Pocket Speaker");
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download PDF invoice" }).click();
      const file = await download;
      const pdf = await readFile(await file.path());
      const number = file.suggestedFilename().replace(/\.pdf$/, "");
      await assertInvoiceReceived(inbox, customer.email, number, pdf);
      await test.info().attach("Invoice PDF", { body: pdf, contentType: "application/pdf" });
      await test.info().attach("LOCAL SMTP message (not external delivery)", { body: Buffer.from(inbox.messages.find(m => m.to.includes(customer.email)).raw), contentType: "message/rfc822" });
      await test.info().attach("Invoice on screen", { body: await invoiceView.screenshot(), contentType: "image/png" });
    });
    await test.step("16–19: processing order, stock deduction and both delivery transitions through manager UI", async () => {
      await page.getByRole("button", { name: "My orders", exact: true }).click();
      const customerOrder = () => page.getByRole("article", { name: `Order #${orderId}` });
      await expect(customerOrder().locator(".order-delivery-status strong")).toHaveText("Processing");
      for (const [name, stock] of [["Mechanical Keyboard", 0], ["Pocket Speaker", 33]]) {
        await fromHome(name);
        await expect(page.locator(".detail-stock")).toContainText(stock ? `${stock} pieces available` : "Currently out of stock");
        await expect(reviews().getByRole("button", { name: "Save rating" })).toHaveCount(0);
      }
      await manager.goto("/");
      await manager.getByRole("button", { name: "Sign in", exact: true }).click();
      await signIn(manager, staff.email, STAFF_PASSWORD);
      await manager.getByRole("button", { name: "Manage deliveries", exact: true }).click();
      const delivery = manager.getByRole("article", { name: `Order #${orderId}` });
      await expect(delivery).toContainText(customer.homeAddress);
      await expect(delivery).toContainText("Mechanical Keyboard");
      await expect(delivery).toContainText("Pocket Speaker");
      await expect(delivery.locator(".order-delivery-status strong")).toHaveText("Processing");
      for (const label of ["In transit", "Delivered"]) {
        await delivery.getByRole("button", { name: `Mark order #${orderId} as ${label}`, exact: true }).click();
        await expect(delivery.locator(".order-delivery-status strong")).toHaveText(label);
        await page.goto("/");
        await page.getByRole("button", { name: "My profile", exact: true }).click();
        await expect(customerOrder().locator(".order-delivery-status strong")).toHaveText(label);
      }
      await expect(delivery.getByRole("button", { name: /Mark order/ })).toHaveCount(0);
      await test.info().attach("Manager delivered the order", { body: await delivery.screenshot(), contentType: "image/png" });
    });
    await test.step("20–24: immediate B rating, pending B/C comments, reject B, approve C, public results from home", async () => {
      await fromHome("Mechanical Keyboard");
      await reviews().getByRole("radio", { name: "4 stars", exact: true }).press("Space");
      await reviews().getByRole("button", { name: "Save rating" }).click();
      await expect(reviews().getByText("Saved rating: 4 out of 5")).toBeVisible();
      await expect(reviews().getByText("4.0 out of 5 · 1 rating")).toBeVisible();
      for (const [name, comment] of [["Mechanical Keyboard", bComment], ["Pocket Speaker", cComment]]) {
        await fromHome(name);
        await reviews().getByLabel("Write a review").fill(comment);
        await reviews().getByRole("button", { name: "Submit review" }).click();
        await expect(reviews().getByText("Your review is awaiting approval.")).toBeVisible();
        await expect(reviews().getByText(comment, { exact: true })).toHaveCount(0);
      }
      await manager.getByRole("button", { name: "Back to store" }).click();
      await manager.getByRole("button", { name: "Moderate comments", exact: true }).click();
      for (const [comment, action] of [[cComment, "Approve"], [bComment, "Reject"]]) {
        const row = manager.getByRole("article").filter({ hasText: comment });
        await row.getByRole("button", { name: new RegExp(`${action} comment`) }).click();
        await expect(row).toHaveCount(0);
      }
      await page.goto("/");
      await page.getByRole("button", { name: "My profile", exact: true }).click();
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await fromHome("Mechanical Keyboard");
      await expect(reviews().getByText(bComment, { exact: true })).toHaveCount(0);
      await expect(reviews().getByText("No published reviews yet.")).toBeVisible();
      await expect(reviews().getByText("4.0 out of 5 · 1 rating")).toBeVisible();
      await fromHome("Pocket Speaker");
      await expect(reviews().getByText(cComment, { exact: true })).toBeVisible();
      await test.info().attach("Approved C comment visible to a guest", { body: await reviews().screenshot(), contentType: "image/png" });
    });
  } finally {
    await managerContext.close();
    await stopMail();
    await inbox.close();
    db.close();
  }
});

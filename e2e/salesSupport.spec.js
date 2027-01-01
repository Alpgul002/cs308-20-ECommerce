// Order cancellation, the managers' stock and price controls, and the support chat in a real browser.
import { expect, test } from "@playwright/test";
import { createDatabase } from "../backend/src/db.js";
import { registerCustomer, ROLES, validateRegistration } from "../backend/src/auth.js";
import { createStaff, FAST_ROUNDS, STAFF_PASSWORD } from "../backend/test-support/helpers.js";
import { demoCustomer, pay, register } from "./demoHelpers.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const shots = process.env.E2E_SHOTS;
const shot = (page, name) => shots ? page.screenshot({ path: `${shots}/${name}.png` }) : null;

async function staffLogin(api, role, tag) {
  const db = createDatabase(process.env.E2E_DB_FILE);
  try {
    const { email } = await createStaff(db, role, `sales-support-${tag}@example.test`);
    expect((await api.post("/api/auth/login", { data: { email, password: STAFF_PASSWORD } })).ok()).toBe(true);
  } finally {
    db.close();
  }
}
const stockOf = async (api, id) => (await (await api.get(`/api/products/${id}`)).json()).product.stock;
const noOverflow = async (page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

test("a customer cancels a processing order but not one that has shipped", async ({ page, request }) => {
  const customer = page.request;
  await register(customer);
  await staffLogin(request, ROLES.PRODUCT_MANAGER, "delivery");
  const before = await stockOf(customer, "p-103");
  const ids = [];
  for (let i = 0; i < 2; i++) {
    expect((await customer.put("/api/cart/items/p-103", { data: { quantity: 1 } })).ok()).toBe(true);
    ids.push((await (await pay(customer)).json()).order.id);
  }
  expect(await stockOf(customer, "p-103")).toBe(before - 2);
  await page.goto("/");
  await page.getByRole("button", { name: "My profile", exact: true }).click();
  const [first, second] = ids.map((id) => page.getByRole("article", { name: `Order #${id}` }));
  const dialog = page.getByRole("dialog");

  await first.getByRole("button", { name: "Cancel order" }).click();
  await expect(dialog.getByRole("button", { name: "Keep order" })).toBeFocused();
  await shot(page, "cancel-dialog");
  await page.keyboard.press("Escape");
  await expect(first.getByRole("button", { name: "Cancel order" })).toBeFocused();
  await first.getByRole("button", { name: "Cancel order" }).click();
  await dialog.getByRole("button", { name: "Cancel order" }).click();
  await expect(first).toContainText("was refunded to your card");
  await expect(first.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  expect(await stockOf(customer, "p-103")).toBe(before - 1);

  // The manager ships the other order while the customer still has the old page open.
  expect((await request.patch(`/api/deliveries/${ids[1]}`, { data: { status: "in-transit" } })).ok()).toBe(true);
  await second.getByRole("button", { name: "Cancel order" }).click();
  await dialog.getByRole("button", { name: "Cancel order" }).click();
  await expect(second.getByRole("alert")).toContainText("already shipped");
  await expect(second.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  await shot(page, "cancel-results");
  expect(await stockOf(customer, "p-103")).toBe(before - 1);
  await noOverflow(page);
});

for (const width of [1280, 390]) {
  test(`managers change stock, details and price at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const product = "Precision Mouse (p-106)";
    await staffLogin(page.request, ROLES.PRODUCT_MANAGER, `stock-${width}`);
    const stock = await stockOf(request, "p-106");
    await page.goto("/");
    await button("Inventory").click();
    await button(`Change stock ${product}`).click();
    await expect(page.getByLabel("Units")).toBeFocused();
    await page.getByLabel("Units").fill("7");
    await expect(page.getByText(`New stock: ${stock + 7}`)).toBeVisible();
    await shot(page, `stock-${width}`);
    await noOverflow(page);
    await page.keyboard.press("Enter");
    await expect(page.getByText(`${product} now has ${stock + 7} in stock.`)).toBeVisible();
    expect(await stockOf(request, "p-106")).toBe(stock + 7);

    await button(`Edit details ${product}`).click();
    await expect(page.getByLabel("Product name")).toHaveValue("Precision Mouse");
    await page.getByLabel("Distributor").fill(`Distributor ${width}`);
    await shot(page, `edit-${width}`);
    await noOverflow(page);
    await button("Save changes").click();
    await expect(page.getByText(`Saved ${product}.`)).toBeVisible();
    await shot(page, `inventory-${width}`);
    expect((await (await request.get("/api/products/p-106")).json()).product.distributor).toBe(`Distributor ${width}`);

    await page.request.post("/api/auth/logout");
    await staffLogin(page.request, ROLES.SALES_MANAGER, `price-${width}`);
    await page.goto("/");
    await expect(button("Inventory")).toHaveCount(0);
    await button("Prices").click();
    await button(`Change price ${product}`).click();
    const price = `${width}.50`;
    await page.getByLabel("New price (USD)").fill(price);
    await shot(page, `price-${width}`);
    await button("Save price").click();
    await expect(page.getByText(`${product} now costs`)).toBeVisible();
    await noOverflow(page);
    expect((await (await request.get("/api/products/p-106")).json()).product.priceCents).toBe(width * 100 + 50);
    // The shop behind the manager screen shows the new price without a reload.
    await button("Back to store").click();
    await expect(page.getByText(`$${Number(price).toLocaleString("en-US", { minimumFractionDigits: 2 })}`).first()).toBeVisible();
  });
}

test("a guest talks to the bot, then live to an agent, and keeps the chat after signing in", async ({ browser, page, baseURL }) => {
  const agentContext = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 } });
  const agent = await agentContext.newPage();
  try {
    await staffLogin(agent.request, ROLES.SUPPORT_AGENT, "agent");
    await agent.goto("/");
    await expect(agent.getByRole("button", { name: "Open support chat" })).toHaveCount(0);
    await agent.getByRole("button", { name: "Support dashboard", exact: true }).click();
    await expect(agent.getByText("Nobody is waiting.")).toBeVisible();

    await page.goto("/");
    await page.getByRole("button", { name: "Open support chat" }).click();
    const chat = page.getByRole("dialog", { name: "Support chat" });
    const box = chat.getByLabel("Message", { exact: true });
    await expect(box).toBeFocused();
    await box.fill("Is the mouse in stock?");
    await box.press("Enter");
    await expect(chat.getByText(/Precision Mouse: \$/)).toBeVisible();
    await shot(page, "chat-bot");
    await chat.getByRole("button", { name: "Talk to an agent" }).click();
    await expect(chat.getByText("Waiting for an agent…")).toBeVisible();

    // Nothing is reloaded from here on: both pages must follow the other side by themselves.
    await agent.getByRole("button", { name: /^Claim chat with Guest/ }).click();
    await expect(chat.getByText("Staff Member is here")).toBeVisible();
    await agent.getByLabel("Message", { exact: true }).fill("Hello, how can I help?");
    await agent.keyboard.press("Enter");
    await expect(chat.getByText("Hello, how can I help?")).toBeVisible();
    await chat.locator('input[type="file"]').setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: PNG });
    await expect(agent.getByRole("img", { name: "photo.png" })).toBeVisible();
    expect(await agent.getByRole("img", { name: "photo.png" }).evaluate((img) => img.naturalWidth)).toBe(1);
    await agent.locator('input[type="file"]').setInputFiles({
      name: "guide.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 guide") });
    const download = page.waitForEvent("download");
    await chat.getByRole("link", { name: /guide\.pdf/ }).click();
    expect((await download).suggestedFilename()).toBe("guide.pdf");
    await chat.locator('input[type="file"]').setInputFiles({
      name: "photo.png", mimeType: "image/png", buffer: Buffer.from("<script>alert(1)</script>") });
    await expect(chat.getByRole("alert")).toContainText("Only PDF, image and video files");

    // The answer counts as unread while the window is closed.
    await page.keyboard.press("Escape");
    await expect(chat).toHaveCount(0);
    await agent.getByLabel("Message", { exact: true }).fill("Are you still there?");
    await agent.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Open support chat, 1 new" })).toBeVisible();

    // The guest creates an account; the agent sees the customer's details without a reload.
    const { email } = await register(page.request);
    await expect(agent.getByLabel("Customer details")).toContainText(email);
    await shot(agent, "agent-dashboard");
    await noOverflow(agent);
    await page.reload();
    await page.getByRole("button", { name: /^Open support chat/ }).click();
    await expect(chat.getByText("Are you still there?")).toBeVisible();
    await agent.getByRole("button", { name: "End chat" }).click();
    await expect(chat.getByText("This chat has ended")).toBeVisible();
    await expect(agent.getByLabel("Customer details")).not.toContainText(email);
  } finally {
    await agentContext.close();
  }
});

test("the chat button stays clear of the phone's bag, product and checkout buttons", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page.request);
  await page.request.put("/api/cart/items/p-102", { data: { quantity: 1 } });
  await page.goto("/");
  const launcher = page.getByRole("button", { name: "Open support chat" });
  await expect(launcher).toBeVisible();
  await noOverflow(page);
  await shot(page, "phone-home");
  await page.getByRole("button", { name: /bag/i }).first().click();
  const checkout = page.getByRole("button", { name: /checkout/i }).first();
  await expect(checkout).toBeVisible();
  await shot(page, "phone-bag");
  // A click fails when another element is on top of the button.
  await checkout.click({ timeout: 3000 });
  await shot(page, "phone-checkout");
  await launcher.click();
  await expect(page.getByRole("dialog", { name: "Support chat" })).toBeVisible();
  await shot(page, "phone-chat");
  await noOverflow(page);
  await page.getByRole("button", { name: "Close support chat" }).click();
  await expect(launcher).toBeFocused();
});

for (const width of [1280, 390]) {
  test(`private support data disappears on session expiry at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    // Seed the isolated fixture without consuming the suite's public registration quota.
    const customer = demoCustomer();
    const db = createDatabase(process.env.E2E_DB_FILE);
    try {
      await registerCustomer(db, validateRegistration(customer), { rounds: FAST_ROUNDS });
    } finally {
      db.close();
    }
    const { email, password } = customer;
    expect((await request.post("/api/auth/login", { data: { email, password } })).ok()).toBe(true);
    const base = "/api/support/chat";
    const response = await request.post(base + "/messages", { data: { body: "Talk to an agent" } });
    const { chat } = await response.json();
    expect(chat.status).toBe("waiting");
    expect((await request.post(base + "/files", {
      headers: { "Content-Type": "application/octet-stream", "X-File-Name": "private.png" }, data: PNG
    })).ok()).toBe(true);

    await staffLogin(page.request, ROLES.SUPPORT_AGENT, `privacy-${width}`);
    await page.goto("/");
    await page.getByRole("button", { name: "Support dashboard" }).click();
    await page.getByRole("button", { name: new RegExp(`Claim chat .*number ${chat.id}$`) }).click();
    await expect(page.getByLabel("Customer details")).toContainText(email);
    await expect(page.getByRole("img", { name: "private.png" })).toBeVisible();
    await noOverflow(page);

    // Invalidate the cookie outside the UI so the action itself encounters a 401.
    await page.request.post("/api/auth/logout");
    await page.getByRole("button", { name: "End chat" }).click();
    await expect(page.getByRole("button", { name: "Sign in again" })).toBeVisible();
    await expect(page.locator(".support-layout")).toHaveCount(0);
    await expect(page.getByText(email)).toHaveCount(0);
    await expect(page.getByRole("img", { name: "private.png" })).toHaveCount(0);
  });
}

for (const width of [1280, 390]) {
  test(`support draft survives offline recovery without automatic sends at ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    if (width === 390) {
      const customer = demoCustomer();
      const db = createDatabase(process.env.E2E_DB_FILE);
      try {
        await registerCustomer(db, validateRegistration(customer), { rounds: FAST_ROUNDS });
      } finally {
        db.close();
      }
      const { email, password } = customer;
      expect((await page.request.post("/api/auth/login", { data: { email, password } })).ok()).toBe(true);
    }

    const base = "/api/support/chat";
    let posts = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === base + "/messages") posts++;
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Open support chat" }).click();
    const chat = page.getByRole("dialog", { name: "Support chat" });
    const box = chat.getByLabel("Message", { exact: true });
    const send = chat.getByRole("button", { name: "Send message" });
    await box.fill("First question");
    await send.click();
    await expect(chat.getByText("First question", { exact: true })).toBeVisible();
    await box.fill("Draft after interruption");
    await context.setOffline(true);
    await expect(chat.getByRole("status")).toContainText("Offline");
    await expect(send).toBeDisabled();
    await noOverflow(page);

    // Delay the real stream handshake to observe the recovery state deterministically.
    const reconnect = Promise.withResolvers();
    await page.route("**/api/support/chat/events?*", async (route) => {
      await reconnect.promise;
      await route.continue();
    }, { times: 1 });
    await context.setOffline(false);
    try {
      await expect(chat.getByRole("status")).toContainText("reconnecting");
      await expect(box).toHaveValue("Draft after interruption");
      await noOverflow(page);
    } finally {
      reconnect.resolve();
    }
    await expect(chat.getByRole("status")).toContainText("Orbit bot");
    await expect(send).toBeEnabled();
    expect(posts).toBe(1);
    await send.click();
    await expect(box).toHaveValue("");
    await expect(chat.getByText("Draft after interruption", { exact: true })).toHaveCount(1);
    const { chat: saved } = await (await page.request.get(base)).json();
    expect(saved.messages.filter((m) => m.sender === "customer").map((m) => m.body))
      .toEqual(["First question", "Draft after interruption"]);
    expect(posts).toBe(2);
    await noOverflow(page);
  });
}

for (const width of [1280, 390]) {
  test(`sales discount preview uses catalog prices without writes at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await staffLogin(page.request, ROLES.SALES_MANAGER, `discount-${width}`);
    const { products } = await (await page.request.get("/api/products?sort=name")).json();
    const writes = [];
    page.on("request", (req) => {
      if (/\/api\/(discounts|products)/.test(req.url()) && req.method() !== "GET") writes.push(req.method());
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Sales dashboard" }).click();
    const panel = page.locator(".discount-panel");
    await panel.locator("summary").press("Enter");
    await expect(panel.locator("li")).toHaveCount(products.length);
    const rate = panel.getByLabel("Discount percentage");
    await rate.fill("100");
    await expect(panel.getByRole("alert")).toBeVisible();
    await rate.fill("25");
    const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
    for (const product of products.slice(0, 2)) {
      const row = panel.locator("li").filter({ hasText: product.name });
      await row.getByRole("checkbox").press("Space");
      await expect(row).toContainText("Current " + usd.format(product.priceCents / 100));
      await expect(row).toContainText("Preview " + usd.format(Math.round(product.priceCents * 0.75) / 100));
    }
    await expect(panel.getByRole("button", { name: "Apply discount" })).toBeDisabled();
    await noOverflow(page);
    expect(writes).toEqual([]);
  });
}

for (const width of [1280, 390]) {
  test(`mock financial charts and accessible daily values at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await staffLogin(page.request, ROLES.SALES_MANAGER, `reports-${width}`);
    const open = async () => {
      await page.goto("/");
      await page.getByRole("button", { name: "Sales dashboard" }).click();
      await page.locator(".financial-report summary").first().press("Enter");
    };
    await open();
    const panel = page.locator(".financial-report");
    await expect(panel).toContainText("not available yet");
    await expect(panel.locator("input, svg, dd")).toHaveCount(0);

    // Enable only this isolated page until a Sales Manager reporting API exists.
    await page.route("**/src/financialReports.js*", async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace("financialReportsEnabled = false", "financialReportsEnabled = true");
      await route.fulfill({ response, body });
    });
    await page.route("**/api/reports/financial?*", (route) => route.fulfill({ json: {
      totals: { revenueCents: 12000, costCents: 8000, profitCents: 4000 },
      days: [
        { date: "2026-12-01", revenueCents: 10000, costCents: 4000, profitCents: 6000 },
        { date: "2026-12-02", revenueCents: 2000, costCents: 4000, profitCents: -2000 },
        { date: "2026-12-03", revenueCents: 0, costCents: 0, profitCents: 0 }
      ]
    } }));
    await open();
    await panel.getByLabel("Start date (UTC)").fill("2026-12-01");
    await panel.getByLabel("End date (UTC)").fill("2026-12-03");
    await panel.getByRole("button", { name: "Run report" }).click();
    await expect(panel.locator("dd")).toHaveText(["$120.00", "$80.00", "$40.00"]);
    await expect(panel.locator("svg rect")).toHaveCount(6);
    const profit = panel.getByRole("slider", { name: /profit/ });
    await profit.hover();
    await expect(panel.getByRole("tooltip")).toHaveText("2026-12-02 · -$20.00");
    await profit.press("End");
    await expect(panel.getByRole("tooltip")).toContainText("$0.00");
    await profit.press("Home");
    await expect(panel.getByRole("tooltip")).toContainText("$60.00");
    await panel.getByText("Daily figures").click();
    await expect(panel.getByRole("table")).toContainText("-$20.00");
    await noOverflow(page);
  });
}

for (const width of [1280, 390]) {
  test(`mock manager returns and receipt confirmation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await staffLogin(page.request, ROLES.SALES_MANAGER, `returns-${width}`);
    const open = async () => {
      await page.goto("/");
      await page.getByRole("button", { name: "Sales dashboard" }).click();
    };
    const panel = page.locator(".sales-returns");
    await open();
    await expect(panel).toContainText("not available yet");
    await expect(panel.locator("button")).toHaveCount(0);
    await page.route("**/src/returnManagement.js*", async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace("returnManagementEnabled = false", "returnManagementEnabled = true");
      await route.fulfill({ response, body });
    });
    await page.route("**/api/sales/returns", (route) => route.fulfill({ json: { requests: [{
      id: 42, orderId: 15, productId: "test", name: "Orbit headphones", customerName: "Test Buyer",
      purchasedAt: "2026-12-24T12:00:00Z", quantity: 2, unitPriceCents: 1499, currency: "USD",
      status: "approved", allowedActions: ["refund"]
    }] } }));
    await open();
    await panel.getByText("View returns").press("Enter");
    await panel.getByLabel("Return status").selectOption("approved");
    await expect(panel).toContainText("$29.98");
    const refund = panel.getByRole("button", { name: "Issue refund" });
    await expect(refund).toBeDisabled();
    await panel.getByRole("checkbox").press("Space");
    await expect(refund).toBeEnabled();
    await noOverflow(page);
  });
}

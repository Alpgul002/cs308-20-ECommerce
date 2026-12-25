import { expect, test } from "@playwright/test";
import { basename, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createDatabase } from "../backend/src/db.js";
import { ROLES } from "../backend/src/auth.js";
import { createStaff, STAFF_PASSWORD } from "../backend/test-support/helpers.js";
import { pay, register } from "./demoHelpers.js";

async function staffLogin(api, role, tag) {
  const file = process.env.E2E_DB_FILE;
  expect(dirname(file)).toBe(tmpdir());
  expect(basename(file)).toMatch(/^orbit-e2e-[a-f0-9-]+\.sqlite$/);
  const db = createDatabase(file);
  try {
    const staff = await createStaff(db, role, `removal-${tag}@example.test`);
    expect((await api.post("/api/auth/login", { data: { email: staff.email, password: STAFF_PASSWORD } })).ok()).toBe(true);
  } finally {
    db.close();
  }
}

async function createProduct(api, tag) {
  const data = {
    name: `Test Radio ${tag}`, serialNumber: `REMOVE-${tag}`, model: "R1", brand: "Orbit",
    description: "Fictional radio", stock: 4, priceCents: 1250, categorySlug: "audio",
    warrantyMonths: 12, warrantyStatus: "Active", distributor: "Test Distribution"
  };
  const response = await api.post("/api/products", { data });
  expect(response.status()).toBe(201);
  return (await response.json()).product;
}

for (const width of [1280, 390]) {
  test(`removal preserves purchases and blocks cart checkout at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    await staffLogin(page.request, ROLES.PRODUCT_MANAGER, width);
    const { name, id } = await createProduct(page.request, width);
    await register(request);
    const add = () => request.put(`/api/cart/items/${id}`, { data: { quantity: 1 } });
    expect((await add()).ok()).toBe(true);
    const purchase = await pay(request);
    expect(purchase.status()).toBe(201);
    const { order } = await purchase.json();
    expect((await add()).ok()).toBe(true);

    const button = (name) => page.getByRole("button", { name, exact: true });
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.goto("/");
    await expect(button(name)).toBeVisible();
    await button("Inventory").click();
    const search = page.getByRole("searchbox");
    await search.fill(id);
    await page.getByRole("combobox", { name: "Category" }).selectOption("audio");
    const remove = button(`Remove product ${name} (${id})`);
    await remove.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(name);
    await expect(dialog).toContainText(id);
    await expect(button("Cancel")).toBeFocused();
    await noOverflow();
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press("Tab");
    await expect(button("Confirm removal")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(remove).toBeFocused();
    await remove.click();
    await button("Cancel").click();
    await expect(remove).toBeFocused();
    expect((await request.get(`/api/products/${id}`)).status()).toBe(200);
    await remove.click();
    await button("Confirm removal").click();
    await expect(page.getByText(`Removed ${name} (${id}).`)).toBeVisible();
    await expect(search).toHaveValue(id);
    await expect(page.getByRole("combobox", { name: "Category" })).toHaveValue("audio");
    await expect(page.getByText(/No matching products/)).toBeVisible();
    await noOverflow();
    await button("Back to store").click();
    await expect(button("Pocket Speaker")).toBeVisible();
    await expect(button(name)).toHaveCount(0);
    await page.reload();
    await expect(button("Pocket Speaker")).toBeVisible();
    await expect(button(name)).toHaveCount(0);
    await button("Inventory").click();
    await expect(page.locator("tbody tr").first()).toBeVisible();
    await expect(remove).toHaveCount(0);
    await noOverflow();

    expect((await request.get(`/api/products/${id}`)).status()).toBe(404);
    expect((await (await request.get("/api/cart")).json()).items).toContainEqual({ productId: id, quantity: 1 });
    expect((await add()).status()).toBe(404);
    const blocked = await pay(request);
    expect(blocked.status()).toBe(409);
    expect((await blocked.json()).code).toBe("stock_changed");
    const path = `/api/orders/${order.id}`;
    const original = (await (await request.get(path)).json()).order;
    expect(original.items).toEqual(order.items);
    expect(original.payment.status).toBe("completed");
    expect((await (await request.get(path + "/invoice")).json()).invoice.items).toEqual(order.items);
    const pdf = await request.get(path + "/invoice.pdf");
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
  });
}

test("only product managers may remove an active product", async ({ page, request }) => {
  await staffLogin(request, ROLES.PRODUCT_MANAGER, "owner");
  const { id } = await createProduct(request, "permissions");
  const path = `/api/products/${id}`;
  for (const role of [null, ROLES.CUSTOMER, ROLES.SALES_MANAGER, ROLES.SUPPORT_AGENT]) {
    if (role === ROLES.CUSTOMER) await register(page.request);
    else if (role) await staffLogin(page.request, role, role);
    await page.goto("/");
    await expect(page.getByRole("button", { name: role ? "My profile" : "Sign in", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Inventory|Remove product)/ })).toHaveCount(0);
    expect((await page.request.delete(path)).status()).toBe(role ? 403 : 401);
    expect((await request.get(path)).status()).toBe(200);
    if (role) await page.request.post("/api/auth/logout");
  }
  expect((await request.delete(path)).status()).toBe(200);
});

import { expect, test } from "@playwright/test";
import { basename, dirname } from "node:path";
import { tmpdir } from "node:os";
import { createDatabase } from "../backend/src/db.js";
import { registerCustomer, validateRegistration } from "../backend/src/auth.js";
import { FAST_ROUNDS } from "../backend/test-support/helpers.js";
import { demoCustomer } from "./demoHelpers.js";

async function login(api) {
  const file = process.env.E2E_DB_FILE;
  expect(dirname(file)).toBe(tmpdir());
  expect(basename(file)).toMatch(/^orbit-e2e-[a-f0-9-]+\.sqlite$/);
  const customer = demoCustomer();
  const db = createDatabase(file);
  try {
    await registerCustomer(db, validateRegistration(customer), { rounds: FAST_ROUNDS });
  } finally {
    db.close();
  }
  const { email, password } = customer;
  expect((await api.post("/api/auth/login", { data: { email, password } })).ok()).toBe(true);
  return (await (await api.get("/api/auth/me")).json()).user.id;
}

test("unconfigured wishlist stays hidden and makes no requests", async ({ page }) => {
  await login(page.request);
  const requests = [];
  page.on("request", (req) => { if (req.url().includes("/api/wishlist")) requests.push(req.url()); });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "My orders" })).toBeVisible();
  await expect(page.locator(".product-card").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /wishlist/i })).toHaveCount(0);
  expect(requests).toEqual([]);
});

for (const width of [1280, 390]) {
  test(`mock wishlist with real catalog and bag at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const userId = await login(page.request);
    const { products } = await (await page.request.get("/api/products")).json();
    const available = products.find((item) => item.stock > 0);
    const soldOut = products.find((item) => item.stock === 0);
    const saved = new Set();
    // Only this browser page receives the enabled module and proposed API responses.
    await page.route("**/src/wishlistApi.js*", async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace("wishlistEnabled = false", "wishlistEnabled = true");
      await route.fulfill({ response, body });
    });
    await page.route("**/api/wishlist**", async (route) => {
      const req = route.request();
      const id = decodeURIComponent(new URL(req.url()).pathname.split("/").at(-1));
      if (req.method() === "PUT") saved.add(id);
      if (req.method() === "DELETE") saved.delete(id);
      await route.fulfill({ json: { userId, products: products.filter((item) => saved.has(item.id)), unavailableIds: [] } });
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.goto("/");
    await expect(button("My wishlist")).toBeVisible();
    await button(`Save ${soldOut.name} to wishlist`).press("Enter");
    await expect(button(`Remove ${soldOut.name} from wishlist`)).toHaveAttribute("aria-pressed", "true");
    const search = page.getByRole("searchbox");
    await search.fill(available.name);
    await button(`View ${available.name} details`).click();
    await button(`Save ${available.name} to wishlist`).press("Space");
    await expect(button(`Remove ${available.name} from wishlist`)).toBeVisible();
    await fits();
    await button("Back to products").click();
    await expect(button(`Remove ${available.name} from wishlist`)).toBeVisible();
    await button("My wishlist").press("Enter");
    await expect(page.getByRole("heading", { name: "My wishlist" })).toBeFocused();
    await expect(button(`${soldOut.name} is out of stock`)).toBeDisabled();
    await expect(button(`Add ${available.name} to cart`)).toBeEnabled();
    await fits();
    await button(`Add ${available.name} to cart`).click();
    await expect(button("Open bag with 1 items")).toBeVisible();
    await button(`View ${soldOut.name} details`).click();
    await button(`Remove ${soldOut.name} from wishlist`).click();
    await expect(button(`Save ${soldOut.name} to wishlist`)).toBeVisible();
    await button("Back to products").click();
    await expect(page.locator(".wishlist-page .product-card")).toHaveCount(1);
    await button(`Remove ${available.name} from wishlist`).click();
    await expect(page.getByText("Your wishlist is empty")).toBeVisible();
    await fits();
    await button("Browse products").click();
    await expect(search).toHaveValue(available.name);
    await expect(button(`Save ${available.name} to wishlist`)).toBeVisible();
  });
}

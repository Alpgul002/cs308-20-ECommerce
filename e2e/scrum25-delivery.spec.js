import { expect, test } from "@playwright/test";
import { createDatabase } from "../backend/src/db.js";
import { createStaff, STAFF_PASSWORD } from "../backend/test-support/helpers.js";
import { ROLES } from "../backend/src/auth.js";
import { pay, register } from "./demoHelpers.js";

test("E05/E06 real delivery, immediate rating, and approved and rejected reviews", async ({ page, request, playwright, baseURL }) => {
  const buyer = page.request;
  const customer = await register(buyer);
  const visitor = await playwright.request.newContext({ baseURL });
  const db = createDatabase(process.env.E2E_DB_FILE);
  const staff = await createStaff(db, ROLES.PRODUCT_MANAGER, "delivery-review-manager@example.test");
  db.close();
  const feedback = "/api/products/p-106/feedback";
  const rejectedFeedback = "/api/products/p-108/feedback";
  const postReview = (api, path, body) => api.post(path + "/reviews", { data: { body } });
  const rate = () => buyer.put(feedback + "/rating", { data: { value: 4 } });
  try {
    expect((await request.post("/api/auth/login", { data: { email: staff.email, password: STAFF_PASSWORD } })).ok()).toBe(true);
    expect((await rate()).status()).toBe(403);
    expect((await postReview(buyer, feedback, "Before purchase")).status()).toBe(403);
    for (const id of ["p-106", "p-108"]) {
      expect((await buyer.put(`/api/cart/items/${id}`, { data: { quantity: 1 } })).ok()).toBe(true);
    }
    const payment = await pay(buyer);
    expect(payment.status()).toBe(201);
    const { order } = await payment.json();
    const deliveries = (await (await request.get("/api/deliveries?status=processing")).json()).deliveries;
    expect(deliveries.find((d) => d.orderId === order.id)).toMatchObject({
      deliveryAddress: customer.homeAddress, totalCents: order.totalCents, customer: { email: customer.email },
      items: [{ productId: "p-106", quantity: 1 }, { productId: "p-108", quantity: 1 }]
    });
    for (const [status, label] of [["processing", "Processing"], ["in-transit", "In transit"], ["delivered", "Delivered"]]) {
      if (status !== "processing") {
        const transition = await request.patch(`/api/deliveries/${order.id}`, { data: { status } });
        expect(transition.status()).toBe(200);
        expect((await transition.json()).delivery.status).toBe(status);
      }
      expect((await buyer.post("/api/auth/logout")).ok()).toBe(true);
      expect((await buyer.post("/api/auth/login", { data: { email: customer.email, password: customer.password } })).ok()).toBe(true);
      await page.goto("/");
      await page.getByRole("button", { name: "My profile" }).click();
      const orderCard = page.getByRole("article", { name: `Order #${order.id}` });
      await expect(orderCard.locator(".order-delivery-status strong")).toHaveText(label);
      if (status !== "delivered") {
        expect((await rate()).status()).toBe(403);
        expect((await postReview(buyer, feedback, "Before delivery")).status()).toBe(403);
      }
    }
    expect((await rate()).status()).toBe(200);
    expect((await (await visitor.get(feedback)).json()).rating).toMatchObject({ average: 4, count: 1 });
    const message = "The delivered mouse works as expected.";
    await page.goto("/?product=p-106");
    await page.getByLabel("Write a review").fill(message);
    await page.getByRole("button", { name: "Submit review" }).click();
    await expect(page.getByText("Your review is awaiting approval.")).toBeVisible();
    expect((await postReview(buyer, rejectedFeedback, "Reject this demo review")).status()).toBe(201);
    const { reviews } = await (await request.get("/api/admin/reviews")).json();
    for (const [path, id, decision] of [[feedback, "p-106", "approved"], [rejectedFeedback, "p-108", "rejected"]]) {
      const review = reviews.find((r) => r.productId === id && r.author === customer.name);
      expect(review.status).toBe("pending");
      const publicReviews = async () => (await (await visitor.get(path)).json()).reviews.map((r) => r.id);
      expect(await publicReviews()).not.toContain(review.id);
      const response = await request.patch(`/api/admin/reviews/${review.id}`, { data: { status: decision } });
      expect(response.ok()).toBe(true);
      expect((await publicReviews()).includes(review.id)).toBe(decision === "approved");
    }
    await page.reload();
    await expect(page.getByText(message, { exact: true })).toBeVisible();
  } finally {
    await visitor.dispose();
  }
});

test("E07 two customer sessions compete for the last unit and keep receipts private", async ({ page, request }) => {
  const buyers = [page.request, request];
  const id = "p-108";
  const db = createDatabase(process.env.E2E_DB_FILE);
  const original = db.prepare("SELECT stock FROM products WHERE id=?").get(id).stock;
  try {
    db.prepare("UPDATE products SET stock=1 WHERE id=?").run(id);
    for (const buyer of buyers) {
      await register(buyer);
      expect((await buyer.put(`/api/cart/items/${id}`, { data: { quantity: 1 } })).ok()).toBe(true);
    }
    const responses = await Promise.all(buyers.map((buyer) => pay(buyer)));
    expect(responses.map((response) => response.status()).sort()).toEqual([201, 409]);
    const winner = responses.findIndex((response) => response.status() === 201);
    const { order } = await responses[winner].json();
    const other = buyers[1 - winner];
    expect(db.prepare("SELECT stock FROM products WHERE id=?").get(id).stock).toBe(0);
    expect((await (await other.get("/api/orders")).json()).orders).toEqual([]);
    expect((await (await buyers[winner].get("/api/orders")).json()).orders).toHaveLength(1);
    for (const suffix of ["", "/invoice", "/invoice.pdf"]) {
      expect((await other.get(`/api/orders/${order.id}${suffix}`)).status()).toBe(404);
    }
    expect((await other.get("/api/deliveries")).status()).toBe(403);
    expect((await other.patch(`/api/deliveries/${order.id}`, { data: { status: "in-transit" } })).status()).toBe(403);
    expect((await other.get("/api/admin/reviews")).status()).toBe(403);
  } finally {
    db.prepare("UPDATE products SET stock=? WHERE id=?").run(original, id);
    db.close();
  }
});

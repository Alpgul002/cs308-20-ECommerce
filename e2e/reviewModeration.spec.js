import { expect, test } from "@playwright/test";
import { hashPassword, ROLES } from "../backend/src/auth.js";
import { createDatabase } from "../backend/src/db.js";
import { pay, register } from "./demoHelpers.js";

for (const [width, productId] of [[1280, "p-101"], [390, "p-102"]]) {
  test(`delivered customers can rate and submit comments without Like controls at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const staff = { email: `moderation-manager-${width}@example.test`, password: "fictional-moderation-manager" };
    const db = createDatabase(process.env.E2E_DB_FILE);
    try {
      db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)")
        .run("Review Manager", staff.email, await hashPassword(staff.password, 4), ROLES.PRODUCT_MANAGER);
    } finally {
      db.close();
    }
    expect((await request.post("/api/auth/login", { data: staff })).ok()).toBe(true);

    const approvedComment = "Clear sound after a week of use.";
    const rejectedComment = "Synthetic comment for the rejection check.";
    const detail = `/?product=${productId}`;
    const reviews = page.getByRole("region", { name: "Reviews" });
    const likeRequests = [];
    page.on("request", (outgoing) => {
      if (new URL(outgoing.url()).pathname.endsWith("/like")) likeRequests.push(outgoing.url());
    });
    const noLikes = () => expect(reviews.getByRole("button", { name: /\blike(?:d)?\b/i })).toHaveCount(0);
    const noOverflow = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    };

    await page.goto(detail);
    await expect(reviews.getByText("No published reviews yet.")).toBeVisible();
    await expect(reviews.getByRole("button", { name: "Sign in to review or rate" })).toBeVisible();
    await noLikes();

    let rejectedAuthor;
    for (const [index, comment] of [approvedComment, rejectedComment].entries()) {
      const buyer = await register(page.request);
      if (index === 1) rejectedAuthor = buyer;
      await page.reload();
      await expect(reviews.getByText("Reviews and ratings are available after a paid purchase is delivered.", { exact: true })).toBeVisible();
      await expect(reviews.getByRole("radio")).toHaveCount(0);
      await expect(reviews.getByLabel("Write a review")).toHaveCount(0);
      await noLikes();

      expect((await page.request.put(`/api/cart/items/${productId}`, { data: { quantity: 1 } })).ok()).toBe(true);
      const response = await pay(page.request);
      expect(response.ok()).toBe(true);
      const { order } = await response.json();
      for (const status of ["in-transit", "delivered"]) {
        expect((await request.patch(`/api/deliveries/${order.id}`, { data: { status } })).ok()).toBe(true);
      }
      await page.reload();
      if (index === 0) {
        await reviews.getByRole("radio", { name: "4 stars", exact: true }).press("Space");
        await reviews.getByRole("button", { name: "Save rating" }).click();
        await expect(reviews.getByText("Saved rating: 4 out of 5")).toBeVisible();
      }
      await reviews.getByLabel("Write a review").fill(comment);
      await reviews.getByRole("button", { name: "Submit review" }).click();
      await expect(reviews.getByText("Your review is awaiting approval.")).toBeVisible();
      await expect(reviews.getByText(comment, { exact: true })).toHaveCount(0);
      await noLikes();
      await noOverflow();
      expect((await page.request.post("/api/auth/logout")).ok()).toBe(true);
    }

    await page.reload();
    await expect(reviews.getByText("No published reviews yet.")).toBeVisible();
    await expect(reviews.getByText("4.0 out of 5 · 1 rating")).toBeVisible();
    expect((await page.request.post("/api/auth/login", { data: staff })).ok()).toBe(true);
    await page.reload();
    await expect(reviews.getByText("No published reviews yet.")).toBeVisible();
    await noLikes();
    await page.goto("/");
    await page.getByRole("button", { name: "Moderate comments" }).click();
    const approveRow = page.getByRole("article").filter({ hasText: approvedComment });
    const rejectRow = page.getByRole("article").filter({ hasText: rejectedComment });
    await expect(approveRow).toBeVisible();
    await noOverflow();
    await approveRow.getByRole("button", { name: /Approve comment/ }).click();
    await expect(approveRow).toHaveCount(0);
    await rejectRow.getByRole("button", { name: /Reject comment/ }).click();
    await expect(rejectRow).toHaveCount(0);

    await page.goto(detail);
    await expect(reviews.getByText(approvedComment, { exact: true })).toBeVisible();
    await noLikes();
    expect((await page.request.post("/api/auth/logout")).ok()).toBe(true);
    await page.reload();
    await expect(reviews.getByText(approvedComment, { exact: true })).toBeVisible();
    await expect(reviews.getByText(rejectedComment, { exact: true })).toHaveCount(0);
    await noLikes();
    expect((await page.request.post("/api/auth/login", { data: rejectedAuthor })).ok()).toBe(true);
    await page.reload();
    await expect(reviews.getByText("Your review was declined.")).toBeVisible();
    await expect(reviews.getByText(rejectedComment, { exact: true })).toHaveCount(0);
    const replacement = "Clearer feedback after another week.";
    await reviews.getByLabel("Write a review").fill(replacement);
    await reviews.getByRole("button", { name: "Submit review again" }).click();
    await expect(reviews.getByText("Your review is awaiting approval.")).toBeVisible();
    await reviews.getByRole("button", { name: "Edit review" }).click();
    await expect(reviews.getByLabel("Edit your review")).toHaveValue(replacement);
    await reviews.getByLabel("Edit your review").fill("The replacement seals better.");
    await reviews.getByRole("button", { name: "Save changes" }).click();
    await expect(reviews.getByLabel("Edit your review")).toHaveCount(0);
    await page.reload();
    await reviews.getByRole("button", { name: "Edit review" }).click();
    await expect(reviews.getByLabel("Edit your review")).toHaveValue("The replacement seals better.");
    await reviews.getByRole("button", { name: "Cancel", exact: true }).click();
    await reviews.getByRole("button", { name: "Delete review" }).click();
    await expect(reviews.getByRole("group", { name: "Delete your review?" })).toBeVisible();
    await reviews.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(reviews.getByText("Your review is awaiting approval.")).toBeVisible();
    await reviews.getByRole("button", { name: "Delete review" }).click();
    await reviews.getByRole("group", { name: "Delete your review?" }).getByRole("button", { name: "Delete review" }).click();
    await expect(reviews.getByText("Review deleted.")).toBeVisible();
    await expect(reviews.getByLabel("Write a review")).toBeVisible();
    await noOverflow();
    expect(likeRequests).toEqual([]);
  });
}

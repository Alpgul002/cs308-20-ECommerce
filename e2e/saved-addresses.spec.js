import { expect, test } from "@playwright/test";
import { register, submitPayment } from "./demoHelpers.js";

test("checkout reuses the signup address and saves a new address for later visits", async ({ page }) => {
  const customer = await register(page.request);
  await page.goto("/");
  await page.getByRole("button", { name: "Add Pulse Smartwatch to cart" }).click();
  await page.getByRole("button", { name: "Open bag with 1 items" }).click();
  await page.getByRole("button", { name: "Checkout", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Deliver to Home" })).toBeChecked();
  await expect(page.getByText(customer.homeAddress, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Add new address" }).click();
  await page.getByLabel("Full name").fill("Test Recipient");
  await page.getByLabel("Phone number").fill("05551234567");
  await page.getByLabel("Province").fill("İstanbul");
  await page.getByLabel("District").fill("Tuzla");
  await page.getByLabel("Neighborhood").fill("Orta");
  await page.getByLabel("Street address").fill("Örnek Sokak No. 42");
  await page.getByLabel("Address title").fill("Office");
  await page.getByRole("button", { name: "Save address" }).click();

  await expect(page.getByRole("radio", { name: "Deliver to Office" })).toBeChecked();
  await page.getByRole("button", { name: "Continue to payment" }).click();
  await expect(page.getByRole("heading", { name: "Payment", exact: true })).toBeVisible();
  await expect(page.getByText("Örnek Sokak No. 42", { exact: false })).toBeVisible();
  await submitPayment(page);
  await expect(page.getByRole("heading", { name: "Order confirmed" })).toBeVisible();
  await expect(page.getByText(/^ORDER #\d+$/)).toBeVisible();
  await expect(page.getByText("Örnek Sokak No. 42", { exact: false })).toBeVisible();

  await page.goto("/");
  await page.getByRole("button", { name: "My profile" }).click();
  const addresses = page.getByRole("region", { name: "Saved addresses" });
  await expect(addresses.getByText("Office", { exact: true })).toBeVisible();
  await addresses.getByRole("button", { name: "Edit Office" }).click();
  await page.getByLabel("Address title").fill("Work");
  await page.getByRole("button", { name: "Save address" }).click();
  await expect(addresses.getByText("Work", { exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await addresses.getByRole("button", { name: "Remove Work" }).click();
  await expect(addresses.getByText("Work", { exact: true })).toHaveCount(0);
  await expect(addresses.getByText("Home", { exact: true })).toBeVisible();
});

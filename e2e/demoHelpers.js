import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { TEST_CARDS } from "../backend/src/bank.js";

export function demoCustomer() {
  return { name: "Demo Buyer", email: `demo-${randomUUID()}@example.test`,
    password: "demo-buyer-test", taxId: "1234567890", homeAddress: "27 Demo Street, Istanbul" };
}

export async function register(api, customer = demoCustomer()) {
  expect((await api.post("/api/auth/register", { data: customer })).status()).toBe(201);
  return customer;
}

export async function pay(api, key = randomUUID(), invoice) {
  return api.post("/api/checkout", { headers: { "Idempotency-Key": key }, data: {
    invoice,
    payment: { cardNumber: TEST_CARDS.approved, cardHolder: "Demo Buyer", expiryMonth: 12, expiryYear: 2099, cvc: "123" }
  } });
}

export async function openPayment(page, name) {
  await page.getByRole("button", { name: `Add ${name} to cart`, exact: true }).click();
  await page.getByRole("button", { name: "Open bag with 1 items" }).click();
  await page.getByRole("button", { name: "Checkout", exact: true }).click();
  await page.getByRole("button", { name: "Continue to payment" }).click();
}

export async function submitPayment(page, number = TEST_CARDS.approved, cvc = "123") {
  await page.getByLabel("Card number").fill(number);
  await page.getByLabel("Cardholder name").fill("Demo Buyer");
  await page.getByLabel("Expiry month").fill("12");
  await page.getByLabel("Expiry year").fill("2099");
  await page.getByLabel("Security code").fill(cvc);
  await page.getByRole("button", { name: /^(Place order|Retry payment)$/ }).click();
}

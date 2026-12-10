import { fetchJson } from "./api.js";
import { invoicePayload } from "./invoiceDetails.js";

export const TEST_CARDS = {
  "4242424242424242": "Approved",
  "4000000000000002": "Card declined",
  "4000000000009995": "Insufficient funds"
};

export function validateTestPayment(payment, now = new Date()) {
  const { cardNumber, cardHolder, expiryMonth, expiryYear, cvc } = payment;
  const errors = {};
  const number = typeof cardNumber === "string" ? cardNumber.replace(/[\s-]/g, "") : "";
  if (!Object.hasOwn(TEST_CARDS, number)) errors.cardNumber = "Enter one of the listed test card numbers.";
  if (cardHolder.length < 2 || cardHolder.length > 100) errors.cardHolder = "Enter a test name of 2 to 100 characters.";
  if (!Number.isInteger(expiryMonth) || expiryMonth < 1 || expiryMonth > 12 ||
      !Number.isInteger(expiryYear) || expiryYear < 2000 || expiryYear > 2100) {
    errors.expiry = "Enter a month from 1 to 12 and a four-digit year.";
  } else if (expiryYear * 12 + expiryMonth < now.getUTCFullYear() * 12 + now.getUTCMonth() + 1) {
    errors.expiry = "The test card has expired.";
  }
  if (cvc !== "123") errors.cvc = "Enter the test security code 123.";
  return errors;
}

export async function placeMockOrder(draft, payment, key) {
  const { order } = await fetchJson("/api/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify({
      deliveryAddressId: draft.deliveryAddressId,
      deliveryAddress: draft.deliveryAddress,
      invoice: draft.invoice ? invoicePayload(draft.invoice) : undefined,
      expectedTotalCents: draft.totalCents,
      payment
    })
  });
  if (!order?.id) throw new Error("Missing order confirmation.");
  return order;
}

import { fetchJson } from "./api.js";
import { invoicePayload } from "./invoiceDetails.js";

function cardDigits(value) {
  return typeof value === "string" ? value.replace(/[\s-]/g, "") : "";
}

export function formatCardNumber(value) {
  const digits = cardDigits(value);
  if (/[^0-9]/.test(digits)) return value;
  return digits.match(/.{1,4}/g)?.join(" ") ?? "";
}

function passesLuhn(digits) {
  let sum = 0;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if ((digits.length - 1 - index) % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export function validatePayment(payment, now = new Date()) {
  const { cardNumber, cardHolder, expiryMonth, expiryYear, cvc } = payment;
  const errors = {};
  const number = cardDigits(cardNumber);
  const holder = typeof cardHolder === "string" ? cardHolder.trim() : "";
  if (!/^[0-9]{12,19}$/.test(number) || !passesLuhn(number)) errors.cardNumber = "Enter a valid card number.";
  if (holder.length < 2 || holder.length > 100) errors.cardHolder = "Enter the name on the card.";
  if (!Number.isInteger(expiryMonth) || expiryMonth < 1 || expiryMonth > 12 ||
      !Number.isInteger(expiryYear) || expiryYear < 2000 || expiryYear > 2100) {
    errors.expiry = "Enter a month from 1 to 12 and a four-digit year.";
  } else if (expiryYear * 12 + expiryMonth < now.getUTCFullYear() * 12 + now.getUTCMonth() + 1) {
    errors.expiry = "This card has expired.";
  }
  if (typeof cvc !== "string" || !/^[0-9]{3,4}$/.test(cvc)) errors.cvc = "Enter the 3 or 4 digit security code.";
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

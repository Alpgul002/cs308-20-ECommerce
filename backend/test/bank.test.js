// Unit tests for card checks and the mock bank (S3-20). Pure functions: no database, no HTTP.
import test from "node:test";
import assert from "node:assert/strict";
import { TEST_CARDS, createMockBank, validateCard } from "../src/bank.js";

const NOW = new Date(Date.UTC(2026, 11, 4)); // December 2026
const card = (overrides = {}) => ({
  cardNumber: "4242424242424242", cardHolder: "Ayse Yilmaz", expiryMonth: 12, expiryYear: 2030, cvc: "123", ...overrides
});
const fieldsOf = (input) => {
  try {
    validateCard(input, NOW);
    return [];
  } catch (error) {
    return Object.keys(error.fields);
  }
};

test("spaces and dashes in the card number are ignored", () => {
  assert.equal(validateCard(card({ cardNumber: "4242-4242 4242-4242" }), NOW).number, "4242424242424242");
});

test("a valid 13-digit card number is accepted", () => {
  assert.equal(validateCard(card({ cardNumber: "4222222222222" }), NOW).last4, "2222");
});

test("a number that fails the Luhn check is refused", () => {
  assert.deepEqual(fieldsOf(card({ cardNumber: "4242424242424241" })), ["cardNumber"]);
});

test("too short and non-digit card numbers are refused", () => {
  assert.deepEqual(fieldsOf(card({ cardNumber: "42424242424" })), ["cardNumber"]);
  assert.deepEqual(fieldsOf(card({ cardNumber: "4242x24242424242" })), ["cardNumber"]);
});

test("the result carries only the number and last four digits, never the security code", () => {
  assert.deepEqual(Object.keys(validateCard(card(), NOW)).sort(), ["last4", "number"]);
});

test("expiry month 0 and 13 are refused", () => {
  assert.deepEqual(fieldsOf(card({ expiryMonth: 0 })), ["expiry"]);
  assert.deepEqual(fieldsOf(card({ expiryMonth: 13 })), ["expiry"]);
});

test("last month's expiry is refused across a year boundary", () => {
  const january = new Date(Date.UTC(2027, 0, 15));
  assert.throws(() => validateCard(card({ expiryMonth: 12, expiryYear: 2026 }), january), /payment details/);
  assert.equal(validateCard(card({ expiryMonth: 1, expiryYear: 2027 }), january).last4, "4242");
});

test("four-digit security codes are accepted and letters are not", () => {
  assert.deepEqual(fieldsOf(card({ cvc: "1234" })), []);
  assert.deepEqual(fieldsOf(card({ cvc: "12a" })), ["cvc"]);
});

test("the card holder name is trimmed and must be 2 to 100 characters", () => {
  assert.deepEqual(fieldsOf(card({ cardHolder: "  Al  " })), []);
  assert.deepEqual(fieldsOf(card({ cardHolder: " A " })), ["cardHolder"]);
  assert.deepEqual(fieldsOf(card({ cardHolder: "x".repeat(101) })), ["cardHolder"]);
});

test("every problem is reported at once", () => {
  assert.deepEqual(fieldsOf({}).sort(), ["cardHolder", "cardNumber", "cvc", "expiry"]);
});

test("the mock bank approves with the last four digits only", () => {
  const result = createMockBank().charge({ amountCents: 100, card: validateCard(card(), NOW) });
  assert.deepEqual(result, { approved: true, cardLast4: "4242" });
});

test("the mock bank's decline cards give their own reasons", () => {
  const bank = createMockBank();
  const reason = (number) => bank.charge({ amountCents: 100, card: validateCard(card({ cardNumber: number }), NOW) }).declineReason;
  assert.equal(reason(TEST_CARDS.declined), "Card declined");
  assert.equal(reason(TEST_CARDS.insufficientFunds), "Insufficient funds");
});

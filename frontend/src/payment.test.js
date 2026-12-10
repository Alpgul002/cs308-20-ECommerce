import { afterEach, describe, expect, it, vi } from "vitest";
import { TEST_CARDS, validateCard } from "../../backend/src/bank.js";
import { formatCardNumber, placeMockOrder, validatePayment } from "./payment.js";

const now = new Date("2030-05-20T00:00:00Z");
const payment = {
  cardNumber: "4242424242424242",
  cardHolder: "Test Customer",
  expiryMonth: 5,
  expiryYear: 2030,
  cvc: "123"
};
const draft = { deliveryAddress: "27 Test Street", totalCents: 12999 };
const key = "test-checkout-key";
const order = { id: 17, status: "processing", items: [], totalCents: 12999, currency: "USD" };

afterEach(() => vi.unstubAllGlobals());

describe("payment validation", () => {
  it.each([
    ...Object.values(TEST_CARDS),
    "424242424242",
    "4222222222222",
    "378282246310005",
    "4242424242424242428",
    "4242 4242 4242 4242",
    "4242-4242-4242-4242"
  ])("accepts a bank-valid card number %s through its expiry month", (cardNumber) => {
    const card = { ...payment, cardNumber };
    expect(() => validateCard(card, now)).not.toThrow();
    expect(validatePayment(card, now)).toEqual({});
  });

  it.each(["", "42424242420", "42424242424242424242", "4242424242424241", "4242x24242424242"])(
    "rejects invalid card number %s",
    (cardNumber) => expect(validatePayment({ ...payment, cardNumber }, now))
      .toEqual({ cardNumber: "Enter a valid card number." })
  );

  it.each(["009", "0084"])("accepts security code %s", (cvc) => {
    expect(validatePayment({ ...payment, cvc }, now)).toEqual({});
  });

  it.each(["", "12", "12a", "12345"])("rejects invalid security code %s", (cvc) => {
    expect(validatePayment({ ...payment, cvc }, now)).toHaveProperty("cvc");
  });

  it("requires a cardholder name and rejects an expired date", () => {
    expect(validatePayment({
      ...payment, cardHolder: " A ", expiryMonth: 4
    }, now)).toEqual({
      cardHolder: expect.any(String),
      expiry: "This card has expired."
    });
  });

  it("rejects missing expiry values", () => {
    expect(validatePayment({ ...payment, expiryMonth: 0, expiryYear: 0 }, now)).toHaveProperty("expiry");
  });
});

describe("card number display", () => {
  it.each([
    ["", ""],
    ["4242-4242 4242-4242", "4242 4242 4242 4242"],
    ["4242424242424242428", "4242 4242 4242 4242 428"],
    ["42424242424242424242", "4242 4242 4242 4242 4242"],
    ["4242x", "4242x"]
  ])("formats %s without dropping meaningful input", (value, formatted) => {
    expect(formatCardNumber(value)).toBe(formatted);
  });
});

describe("mock checkout API", () => {
  it.each([201, 200])("posts the documented payload and accepts HTTP %s", async (status) => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ order, replayed: status === 200 }, { status }));
    vi.stubGlobal("fetch", fetch);

    await expect(placeMockOrder(draft, payment, key)).resolves.toEqual(order);
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/checkout", {
      cache: "no-store", signal: expect.any(AbortSignal),
      credentials: "include",
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({
        deliveryAddress: draft.deliveryAddress,
        expectedTotalCents: draft.totalCents,
        payment
      })
    });
  });

  it.each([401, 402, 409, 503])("passes the API status through for HTTP %s", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Test API error." }, { status })));
    await expect(placeMockOrder(draft, payment, key)).rejects.toMatchObject({ status, message: "Test API error." });
  });

  it("does not confirm checkout without an order", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})));
    await expect(placeMockOrder(draft, payment, key)).rejects.toThrow("Missing order confirmation.");
  });
});

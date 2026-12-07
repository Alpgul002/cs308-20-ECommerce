import { afterEach, describe, expect, it, vi } from "vitest";
import { placeMockOrder, TEST_CARDS, validateTestPayment } from "./payment.js";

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

describe("test payment validation", () => {
  it.each(Object.keys(TEST_CARDS))("accepts documented fixture %s through its expiry month", (cardNumber) => {
    expect(validateTestPayment({ ...payment, cardNumber }, now)).toEqual({});
  });

  it.each(["4242 4242 4242 4242", "4242-4242-4242-4242"])("accepts the typed test number %s", (cardNumber) => {
    expect(validateTestPayment({ ...payment, cardNumber }, now)).toEqual({});
  });

  it("requires test card details and rejects an expired date", () => {
    expect(validateTestPayment({
      ...payment, cardNumber: "4111111111111111", cardHolder: "", expiryMonth: 4, cvc: "999"
    }, now)).toEqual({
      cardNumber: expect.any(String),
      cardHolder: expect.any(String),
      expiry: "The test card has expired.",
      cvc: expect.any(String)
    });
  });

  it("rejects missing expiry values", () => {
    expect(validateTestPayment({ ...payment, expiryMonth: 0, expiryYear: 0 }, now)).toHaveProperty("expiry");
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

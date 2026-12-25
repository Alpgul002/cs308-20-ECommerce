import { afterEach, describe, expect, it, vi } from "vitest";
import { deliveryStatusLabel, loadOrderHistory } from "./orderHistory.js";

afterEach(() => vi.unstubAllGlobals());

describe("order history API", () => {
  it("loads the signed-in customer's orders in API order and keeps only display fields", async () => {
    const order = {
      id: 2,
      createdAt: "2026-12-03T10:00:00.000Z",
      status: "in-transit",
      deliveryAddress: "27 Test Street",
      totalCents: 25998,
      currency: "USD",
      items: [{ productId: "p-101", name: "Studio Headphones", quantity: 2, lineTotalCents: 25998 }]
    };
    const legacyOrder = { ...order, id: 1, status: "processing", deliveryAddress: null, items: [] };
    const fetch = vi.fn().mockResolvedValue(Response.json({
      orders: [
        {
          ...order,
          customerName: "Test Customer",
          payment: { status: "completed", cardLast4: "4242" },
          items: [{ ...order.items[0], unitPriceCents: 12999 }]
        },
        { ...legacyOrder, payment: null }
      ]
    }));
    vi.stubGlobal("fetch", fetch);
    const { signal } = new AbortController();

    await expect(loadOrderHistory(signal)).resolves.toEqual([
      { ...order, hasInvoice: true, refunded: false }, { ...legacyOrder, hasInvoice: false, refunded: false }
    ]);
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/orders", {
      credentials: "include", cache: "no-store", signal: expect.any(AbortSignal)
    });
  });

  it("accepts an empty history", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ orders: [] })));
    await expect(loadOrderHistory()).resolves.toEqual([]);
  });

  it.each([401, 403, 503])("preserves HTTP %s for the corresponding history state", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Test error" }, { status })));
    await expect(loadOrderHistory()).rejects.toMatchObject({ status });
  });
});

describe("delivery status", () => {
  it.each([
    ["processing", "Processing"],
    ["in-transit", "In transit"],
    ["delivered", "Delivered"],
    ["cancelled", "Cancelled"],
    [null, "Status unavailable"]
  ])("displays %s as %s", (status, label) => {
    expect(deliveryStatusLabel(status)).toBe(label);
  });
});

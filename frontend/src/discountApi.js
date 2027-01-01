import { fetchJson } from "./api.js";

// Unconfirmed contract. Enable only when GET /api/products includes discount:
// null or { percent, originalPriceCents } and Sales Managers can POST /api/discounts.
// Body: { percent, items: [{ productId, expectedPriceCents }] }. Apply atomically,
// reject changed prices or active discounts with 409, return 201 { applied: true }.
// Round the new unit price half up to cents; reject zero or unchanged prices.
export const discountWritesEnabled = false;

export async function applyDiscount(percent, products, signal) {
  const items = products.map(({ id, priceCents }) => ({ productId: id, expectedPriceCents: priceCents }));
  const result = await fetchJson("/api/discounts", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ percent, items })
  });
  if (result.applied !== true) throw new Error("Discount not confirmed");
}

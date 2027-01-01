import { fetchJson } from "./api.js";

// Proposed, unconfirmed customer contract. GET /api/orders adds item.returnInfo:
// { eligibleQuantity, requests: [{ status, quantity }] }. The server excludes refunded
// units and allows only one requested/approved request per line. Rejected units reopen.
// POST /api/orders/:id/returns { items: [{ productId, quantity }] } -> 201 { submitted: true }.
// Recheck ownership, payment, delivery, age and quantities atomically. 409 = reload.
// The server calculates refunds from the paid order lines, never client-supplied amounts.
export const returnWritesEnabled = false;
export const returnWindow = 30 * 86400000;

export function returnableItems(order, now = Date.now()) {
  const age = now - Date.parse(order.createdAt);
  if (!order.hasInvoice || order.refunded || order.status !== "delivered" || !(age >= 0 && age <= returnWindow)) return [];
  return order.items.flatMap((item) => {
    const { returnInfo, quantity, lineTotalCents } = item;
    // The orders API stores lineTotalCents = historical unitPriceCents * quantity.
    const unit = lineTotalCents / quantity;
    if (!Number.isSafeInteger(lineTotalCents) || !Number.isSafeInteger(unit) || unit < 0) return [];
    if (!returnInfo) return returnWritesEnabled ? [] : [{ ...item, unit, max: quantity }];
    const { eligibleQuantity, requests } = returnInfo;
    if (!Number.isSafeInteger(eligibleQuantity) || !Array.isArray(requests) ||
        requests.some((r) => !["rejected", "refunded"].includes(r.status))) return [];
    const refunded = requests.reduce((sum, r) => sum + (r.status === "refunded" ? r.quantity : 0), 0);
    const max = Math.min(eligibleQuantity, quantity - refunded);
    return max > 0 ? [{ ...item, unit, max }] : [];
  });
}

export async function submitReturn(orderId, items, signal) {
  const result = await fetchJson(`/api/orders/${orderId}/returns`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }), signal
  });
  if (result.submitted !== true) throw new Error("Return not confirmed");
}

import { fetchJson } from "./api.js";

// Proposed only. Both routes require sales_manager, no-store, 401/403 on access loss.
// GET /api/sales/returns -> { requests: [{ id, orderId, customerName, purchasedAt,
// productId, name, quantity, unitPriceCents, currency, status, allowedActions }] }.
// One row per SCRUM-79 order item request. quantity is the requested subset.
// unitPriceCents is the immutable discounted price paid, not the catalog price.
// POST /api/sales/returns/:id/{approve|reject|refund} with {} or { received: true }
// for refund -> { id, status }. Server atomically checks transitions (409 on conflict),
// deduplicates refunds, calculates payment, restores stock and sends notifications.
export const returnManagementEnabled = false;
export const statuses = { requested: "Pending", approved: "Approved", rejected: "Rejected", refunded: "Refunded" };
const transitions = { approve: "approved", reject: "rejected", refund: "refunded" };

export function actionsFor(row) {
  const actions = row.status === "requested" ? ["approve", "reject"] : row.status === "approved" ? ["refund"] : [];
  return actions.filter((action) => row.allowedActions.includes(action));
}

export async function loadReturns(signal) {
  const { requests } = await fetchJson("/api/sales/returns", { signal });
  if (!Array.isArray(requests) || requests.some((row) =>
    !Number.isSafeInteger(row.id) || !Object.hasOwn(statuses, row.status) || !Array.isArray(row.allowedActions)
    || !Number.isSafeInteger(row.quantity) || row.quantity < 1 || !Number.isSafeInteger(row.unitPriceCents)
    || row.unitPriceCents < 0 || !Number.isSafeInteger(row.unitPriceCents * row.quantity)
    || !/^[A-Z]{3}$/.test(row.currency) || !Number.isFinite(Date.parse(row.purchasedAt))
  )) throw new Error("Invalid return data");
  return requests;
}

export async function decideReturn(row, action, received, signal) {
  if (!actionsFor(row).includes(action) || (action === "refund" && !received)) throw new Error("Invalid decision");
  const result = await fetchJson(`/api/sales/returns/${row.id}/${action}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify(action === "refund" ? { received: true } : {})
  });
  if (result.id !== row.id || result.status !== transitions[action]) throw new Error("Decision not confirmed");
}

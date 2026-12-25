// PDF item 3: an order moves processing -> in-transit -> delivered, one step at a time and
// never back. Kept free of database code so the rule can be unit tested on its own.
export const DELIVERY_STATUSES = Object.freeze(["processing", "in-transit", "delivered"]);

// PDF item 14: a cancelled order leaves the delivery chain for good. It is not a delivery step,
// so the delivery screens can never set it.
export const CANCELLED = "cancelled";
export const ORDER_STATUSES = Object.freeze([...DELIVERY_STATUSES, CANCELLED]);

export function nextStatus(status) {
  const index = DELIVERY_STATUSES.indexOf(status);
  return index >= 0 && index < DELIVERY_STATUSES.length - 1 ? DELIVERY_STATUSES[index + 1] : null;
}

// Returns null when the move is allowed, otherwise a reason code for the API response.
export function transitionProblem(from, to) {
  if (!DELIVERY_STATUSES.includes(to)) return "unknown_status";
  if (from === CANCELLED) return "order_cancelled";
  if (!DELIVERY_STATUSES.includes(from)) return "unknown_current_status";
  if (from === to) return "already_in_status";
  if (from === "delivered") return "already_delivered";
  if (DELIVERY_STATUSES.indexOf(to) < DELIVERY_STATUSES.indexOf(from)) return "backward";
  if (to !== nextStatus(from)) return "skipped_step";
  return null;
}

// The column that records when the order reached a status, if any.
export function timestampColumnFor(status) {
  return { "in-transit": "in_transit_at", delivered: "delivered_at", [CANCELLED]: "cancelled_at" }[status] ?? null;
}

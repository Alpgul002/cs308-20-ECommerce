// PDF item 3: an order moves processing -> in-transit -> delivered, one step at a time and
// never back. Kept free of database code so the rule can be unit tested on its own.
export const ORDER_STATUSES = Object.freeze(["processing", "in-transit", "delivered"]);

export function nextStatus(status) {
  const index = ORDER_STATUSES.indexOf(status);
  return index >= 0 && index < ORDER_STATUSES.length - 1 ? ORDER_STATUSES[index + 1] : null;
}

// Returns null when the move is allowed, otherwise a reason code for the API response.
export function transitionProblem(from, to) {
  if (!ORDER_STATUSES.includes(to)) return "unknown_status";
  if (!ORDER_STATUSES.includes(from)) return "unknown_current_status";
  if (from === to) return "already_in_status";
  if (from === "delivered") return "already_delivered";
  if (ORDER_STATUSES.indexOf(to) < ORDER_STATUSES.indexOf(from)) return "backward";
  if (to !== nextStatus(from)) return "skipped_step";
  return null;
}

// The column that records when the order reached a status, if any.
export function timestampColumnFor(status) {
  return { "in-transit": "in_transit_at", delivered: "delivered_at" }[status] ?? null;
}

import { fetchJson } from "./api.js";

// Unconfirmed Sales Manager contract. GET /api/reports/financial?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
// Inclusive UTC days. 200 { totals: Amounts, days: [{ date, ...Amounts }] }, no-store.
// Amounts = { revenueCents, costCents, profitCents } in USD. Return every day in order,
// including zero days. No activity: { totals: null, days: [] }. 401/403 on access loss.
// Server sums paid order lines at historical discounted prices and recorded costs
// (checkout fallback: floor(unit price / 2)). Exclude cancellations. Proposed:
// reverse refunded sales and costs on refund date. Profit = revenue minus costs.
export const financialReportsEnabled = false;

function validAmounts(row) {
  return row && [row.revenueCents, row.costCents, row.profitCents].every(Number.isSafeInteger)
    && row.profitCents === row.revenueCents - row.costCents;
}

export async function loadReport(range, userId, signal) {
  const { user } = await fetchJson("/api/auth/me", { signal });
  signal.throwIfAborted();
  if (user?.role !== "sales_manager" || user.id !== userId) {
    throw Object.assign(new Error("Access lost"), { status: 403 });
  }
  const { totals, days } = await fetchJson(`/api/reports/financial?${new URLSearchParams(range)}`, { signal });
  if (totals === null && Array.isArray(days) && !days.length) return null;
  const start = Date.parse(range.startDate);
  const count = (Date.parse(range.endDate) - start) / 86400000 + 1;
  if (!validAmounts(totals) || !Array.isArray(days) || days.length !== count ||
      days.some((day, index) => !validAmounts(day) || day.date !== new Date(start + index * 86400000).toISOString().slice(0, 10))) {
    throw new Error("Incomplete financial report");
  }
  return { totals, days };
}

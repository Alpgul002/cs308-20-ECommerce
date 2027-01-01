import { fetchJson } from "./api.js";

// Unconfirmed proposal. Enable only after the Sales Manager endpoint is available.
// GET /api/invoices?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD (both optional).
// Inclusive UTC purchase days: start midnight through, but excluding, midnight
// after endDate. Return all eligible invoices newest first, with no-store caching.
// 200 { invoices: [{ number, orderId, customerName, purchasedAt (ISO UTC),
//                    totalCents, currency }] }. 400 invalid dates, 401/403 access loss.
export const invoiceListingEnabled = false;

export async function listInvoices({ startDate, endDate }, signal) {
  const query = new URLSearchParams();
  if (startDate) query.set("startDate", startDate);
  if (endDate) query.set("endDate", endDate);
  const { invoices } = await fetchJson(`/api/invoices${query.size ? "?" + query : ""}`, { signal });
  if (!Array.isArray(invoices)) throw new Error("Invalid invoice list");
  return invoices;
}

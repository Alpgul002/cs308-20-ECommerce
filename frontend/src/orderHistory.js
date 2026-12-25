import { fetchJson } from "./api.js";

export async function loadOrderHistory(signal) {
  const { orders } = await fetchJson("/api/orders", { signal });
  return orders.map(({ id, createdAt, status, deliveryAddress, totalCents, currency, items, payment }) => ({
    id,
    createdAt,
    status,
    deliveryAddress,
    totalCents,
    currency,
    hasInvoice: payment?.status === "completed",
    refunded: payment?.status === "refunded",
    items: items.map(({ productId, name, quantity, lineTotalCents }) => ({
      productId, name, quantity, lineTotalCents
    }))
  }));
}

export function deliveryStatusLabel(status) {
  switch (status) {
    case "processing": return "Processing";
    case "in-transit": return "In transit";
    case "delivered": return "Delivered";
    case "cancelled": return "Cancelled";
    default: return "Status unavailable";
  }
}

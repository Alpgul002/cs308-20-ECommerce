import { fetchJson } from "./api.js";

export async function loadInvoice(orderId, signal) {
  const { invoice } = await fetchJson(`/api/orders/${orderId}/invoice`, { signal });
  if (!invoice) return null;
  if (invoice.orderId !== orderId) throw new Error("Invoice does not match the requested order.");
  const { number, orderId: id, issuedAt, deliveryAddress, totalCents, currency, items, seller, buyer, vat } = invoice;
  return {
    number, orderId: id, issuedAt, deliveryAddress, totalCents, currency,
    items: items.map(({ productId, name, quantity, unitPriceCents, lineTotalCents }) => ({
      productId, name, quantity, unitPriceCents, lineTotalCents
    })),
    // SCRUM-45: only the fields a formal invoice prints. Payment and card data stay out.
    ...(seller && { seller: { name: seller.name, address: seller.address, taxOffice: seller.taxOffice, taxId: seller.taxId } }),
    ...(buyer && { buyer: { type: buyer.type, name: buyer.name, taxId: buyer.taxId, taxOffice: buyer.taxOffice, address: buyer.address } }),
    ...(vat && { vat: { ratePercent: vat.ratePercent, netCents: vat.netCents, vatCents: vat.vatCents } })
  };
}

export function invoiceFilename(disposition, orderId) {
  const encoded = /(?:^|;)\s*filename\*=UTF-8''([^;]+)/i.exec(disposition ?? "");
  const plain = /(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(disposition ?? "");
  let extended;
  if (encoded) {
    try { extended = decodeURIComponent(encoded[1].trim()); } catch { /* Use the plain name. */ }
  }
  const safePdf = /^[a-z0-9][a-z0-9_. -]{0,119}\.pdf$/i;
  return [extended, plain?.[1], plain?.[2]?.trim()].find((name) => name && safePdf.test(name))
    ?? `invoice-order-${orderId}.pdf`;
}

export async function downloadInvoice(orderId, signal) {
  const response = await fetch(`/api/orders/${orderId}/invoice.pdf`, {
    credentials: "include", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
  });
  if (!response.ok) {
    throw Object.assign(new Error("Invoice download failed."), { status: response.status });
  }
  if (!/^application\/pdf(?:\s*;|$)/i.test(response.headers.get("Content-Type") ?? "")) {
    throw new Error("The server did not return a PDF.");
  }
  const blob = await response.blob();
  if (await blob.slice(0, 5).text() !== "%PDF-") throw new Error("The server did not return a PDF.");

  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = invoiceFilename(response.headers.get("Content-Disposition"), orderId);
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Give the browser time to start reading the object URL before revoking it.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

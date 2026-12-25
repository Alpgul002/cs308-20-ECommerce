import { reveal } from "./privateFields.js";
import { HttpError } from "./errors.js";
import { SELLER, vatIncluded } from "./invoiceDetails.js";

export function invoiceNumber(orderId) {
  return `INV-${String(orderId).padStart(6, "0")}`;
}

export function invoiceForOrder(db, order) {
  if (order?.payment?.status !== "completed") throw new HttpError(404, "This order has no invoice.");
  const billing = db.prepare(`
    SELECT u.email, o.invoice_type AS type, o.billing_name AS name, o.billing_tax_id_encrypted AS taxId,
           o.billing_tax_office AS taxOffice, o.billing_address AS address, o.vat_rate_percent AS vatRatePercent
    FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?
  `).get(order.id);
  return {
    number: invoiceNumber(order.id),
    orderId: order.id,
    issuedAt: order.createdAt,
    customer: { name: order.customerName, email: billing.email },
    // SCRUM-45: the billing snapshot taken at checkout. Orders from before it fall back
    // to the buyer's name and the delivery address.
    seller: SELLER,
    buyer: {
      type: billing.type,
      name: billing.name ?? order.customerName,
      taxId: reveal(db, "billing_tax_id_encrypted", billing.taxId),
      taxOffice: reveal(db, "billing_tax_office", billing.taxOffice),
      address: reveal(db, "billing_address", billing.address) ?? order.deliveryAddress
    },
    deliveryAddress: order.deliveryAddress,
    items: order.items,
    totalCents: order.totalCents,
    vat: { pricesIncludeVat: true, ...vatIncluded(order.totalCents, billing.vatRatePercent) },
    currency: order.currency,
    payment: order.payment
  };
}

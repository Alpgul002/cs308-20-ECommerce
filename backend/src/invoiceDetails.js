// SCRUM-45: who the invoice is issued to, and the VAT contained in the price.
//
// Türkiye has two kinds of buyers on an invoice:
//   individual (bireysel): full name, optional TCKN (11 digits) - an end consumer
//   corporate  (kurumsal): company title, tax office and VKN (10 digits)
// The details are validated here and stored on the order as a snapshot, so a later
// profile change never rewrites an invoice that was already issued.
import { HttpError } from "./errors.js";

export const INVOICE_TYPES = Object.freeze(["individual", "corporate"]);

// Catalog prices already include VAT, as is usual in Türkiye. The invoice only shows
// how much of the paid amount is VAT.
export const VAT_RATE_PERCENT = 20;

// The fictional company behind the course demo store.
export const SELLER = Object.freeze({
  name: "Orbit Store Elektronik A.Ş.",
  address: "Orta Mah. Üniversite Cad. No: 27, 34956 Tuzla / İstanbul, Türkiye",
  taxOffice: "Tuzla",
  taxId: "6400000027",
  email: "billing@orbit.test"
});

const TCKN = /^[1-9][0-9]{10}$/;
const VKN = /^[0-9]{10}$/;

function text(value) {
  return typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
}

/**
 * Turns the checkout's `invoice` object into the billing snapshot stored on the order.
 * Leaving it out keeps the old behaviour: an individual invoice to the account holder,
 * billed to the delivery address. Throws HttpError 400 with per-field messages.
 */
export function invoiceDetailsFrom(input, { accountName, deliveryAddress }) {
  if (input === undefined || input === null) {
    return { type: "individual", name: accountName, taxId: null, taxOffice: null, address: deliveryAddress };
  }
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "Please check the invoice details.", { invoiceType: "Choose an individual or corporate invoice." });
  }

  const fields = {};
  const type = input.type ?? "individual";
  if (!INVOICE_TYPES.includes(type)) fields.invoiceType = "Choose an individual or corporate invoice.";
  for (const key of ["name", "taxId", "taxOffice", "billingAddress"]) {
    if (input[key] !== undefined && input[key] !== null && typeof input[key] !== "string") {
      fields[key === "billingAddress" ? key : `invoice${key[0].toUpperCase()}${key.slice(1)}`] = "Enter text for this field.";
    }
  }

  const name = text(input.name);
  const taxId = text(input.taxId).replace(/ /gu, "");
  const taxOffice = text(input.taxOffice);

  // No billing address means "same as the delivery address".
  let address = deliveryAddress;
  if (typeof input.billingAddress === "string") {
    address = input.billingAddress.trim();
    if (address.length < 5 || address.length > 300) {
      fields.billingAddress = "Enter a billing address of 5 to 300 characters.";
    }
  }

  if (type === "corporate") {
    if (name.length < 2 || name.length > 150) fields.invoiceName ??= "Enter the company title (2 to 150 characters).";
    if (!VKN.test(taxId)) fields.invoiceTaxId ??= "A tax number (VKN) has exactly 10 digits.";
    if (taxOffice.length < 2 || taxOffice.length > 100) fields.invoiceTaxOffice ??= "Enter the tax office (2 to 100 characters).";
  } else {
    const fullName = name || accountName;
    if (fullName.length < 2 || fullName.length > 100) fields.invoiceName ??= "Enter a full name of 2 to 100 characters.";
    // TCKN is optional for an end consumer, but if it is given it must be well formed.
    if (taxId && !TCKN.test(taxId)) fields.invoiceTaxId ??= "A Turkish ID number (TCKN) has 11 digits and does not start with 0.";
  }

  if (Object.keys(fields).length) throw new HttpError(400, "Please check the invoice details.", fields);
  return type === "corporate"
    ? { type, name, taxId, taxOffice, address }
    : { type, name: name || accountName, taxId: taxId || null, taxOffice: null, address };
}

/**
 * Splits a VAT-inclusive total into the net amount and the VAT inside it, in whole cents.
 * net + vat always equals the total, so the invoice adds up to exactly what was paid.
 */
export function vatIncluded(totalCents, ratePercent = VAT_RATE_PERCENT) {
  const netCents = Math.round((totalCents * 100) / (100 + ratePercent));
  return { ratePercent, netCents, vatCents: totalCents - netCents };
}

// Migration 10: the billing snapshot and VAT rate on each order. Orders placed before
// this migration become individual invoices to the original buyer and delivery address.
export function addInvoiceDetails(db) {
  db.exec(`
    ALTER TABLE orders ADD COLUMN invoice_type TEXT NOT NULL DEFAULT 'individual'
      CHECK (invoice_type IN ('individual', 'corporate'));
    ALTER TABLE orders ADD COLUMN billing_name TEXT;
    ALTER TABLE orders ADD COLUMN billing_tax_id TEXT
      CHECK (billing_tax_id IS NULL OR (length(billing_tax_id) IN (10, 11) AND billing_tax_id NOT GLOB '*[^0-9]*'));
    ALTER TABLE orders ADD COLUMN billing_tax_office TEXT;
    ALTER TABLE orders ADD COLUMN billing_address TEXT;
    ALTER TABLE orders ADD COLUMN vat_rate_percent INTEGER NOT NULL DEFAULT 20
      CHECK (vat_rate_percent BETWEEN 0 AND 100);
  `);
}

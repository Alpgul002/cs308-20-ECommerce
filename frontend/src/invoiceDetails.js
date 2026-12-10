// SCRUM-45: the individual/corporate invoice choice at checkout. The rules mirror
// backend/src/invoiceDetails.js; the server checks them again, so this is only for
// quick feedback. Error keys match the API's `fields` keys.

export const EMPTY_INVOICE = Object.freeze({
  type: "individual", name: "", taxId: "", taxOffice: "", sameAsDelivery: true, billingAddress: ""
});

const tidy = (value) => (value ?? "").replace(/\s+/gu, " ").trim();
const digits = (value) => tidy(value).replace(/ /gu, "");

export function validateInvoiceDraft(draft, accountName) {
  const errors = {};
  const name = tidy(draft.name);
  const taxId = digits(draft.taxId);
  if (draft.type === "corporate") {
    if (name.length < 2 || name.length > 150) errors.invoiceName = "Enter the company title (2 to 150 characters).";
    if (!/^[0-9]{10}$/.test(taxId)) errors.invoiceTaxId = "A tax number (VKN) has exactly 10 digits.";
    const office = tidy(draft.taxOffice);
    if (office.length < 2 || office.length > 100) errors.invoiceTaxOffice = "Enter the tax office (2 to 100 characters).";
  } else {
    const fullName = name || tidy(accountName);
    if (fullName.length < 2 || fullName.length > 100) errors.invoiceName = "Enter a full name of 2 to 100 characters.";
    if (taxId && !/^[1-9][0-9]{10}$/.test(taxId)) {
      errors.invoiceTaxId = "A Turkish ID number (TCKN) has 11 digits and does not start with 0.";
    }
  }
  if (draft.sameAsDelivery === false) {
    const address = (draft.billingAddress ?? "").trim();
    if (address.length < 5 || address.length > 300) errors.billingAddress = "Enter a billing address of 5 to 300 characters.";
  }
  return errors;
}

// null tells the server to bill the delivery address.
const billingAddressOf = (draft) => (draft.sameAsDelivery === false ? (draft.billingAddress ?? "").trim() : null);

// The `invoice` object sent with POST /api/checkout. Empty optional fields are left out,
// so an individual invoice without extra details falls back to the account name.
export function invoicePayload(draft) {
  if (draft.type === "corporate") {
    return {
      type: "corporate", name: tidy(draft.name), taxId: digits(draft.taxId), taxOffice: tidy(draft.taxOffice),
      billingAddress: billingAddressOf(draft)
    };
  }
  const payload = { type: "individual", billingAddress: billingAddressOf(draft) };
  if (tidy(draft.name)) payload.name = tidy(draft.name);
  if (digits(draft.taxId)) payload.taxId = digits(draft.taxId);
  return payload;
}

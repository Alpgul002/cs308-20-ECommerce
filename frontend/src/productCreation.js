// POST /api/products accepts whole cents. Keep the entered USD amount as text
// until validation so fractional cents are never rounded into a different price.
export const textLimits = {
  name: 120, brand: 60, model: 60, serialNumber: 60, description: 2000, warrantyStatus: 40, distributor: 120
};
export const artwork = ["headphones", "speaker", "earbuds", "laptop", "keyboard", "mouse", "watch", "tablet", "camera"];
export const accents = ["violet", "orange", "mint", "blue", "rose", "sand"];

export const priceRule = (min) => `Enter $${min ? "0.01" : "0"} to $1,000,000 with up to two decimal places.`;

// Returns whole cents, or null when the text is not an amount from min cents to $1,000,000.
export function parseUsd(text, min) {
  const value = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cents < min || cents > 100000000 ? null : cents;
}

// The edit form has no stock or price field, so only the fields in the draft are checked.
export function validateProduct(draft, categories) {
  const fields = {};
  const product = {};
  for (const [key, max] of Object.entries(textLimits)) {
    const value = draft[key].trim();
    if (!value) fields[key] = "This field is required.";
    else if (value.length > max) fields[key] = `Use at most ${max} characters.`;
    product[key] = value;
  }
  for (const [key, max] of [["stock", 1000000], ["warrantyMonths", 120]]) {
    if (!(key in draft)) continue;
    const value = draft[key].trim();
    if (!/^\d+$/.test(value) || Number(value) > max) fields[key] = `Enter a whole number from 0 to ${max}.`;
    product[key] = Number(value);
  }
  for (const key of ["priceCents", "costCents"]) {
    if (!(key in draft) || (key === "costCents" && draft[key] === "")) continue;
    const min = key === "priceCents" ? 1 : 0;
    product[key] = parseUsd(draft[key], min);
    if (product[key] === null) fields[key] = priceRule(min);
  }
  if (!categories.some(({ slug }) => slug === draft.categorySlug)) fields.categorySlug = "Choose an existing category.";
  product.categorySlug = draft.categorySlug;
  for (const [key, choices] of [["imageKey", artwork], ["accent", accents]]) {
    if (!choices.includes(draft[key])) fields[key] = "Choose an available option.";
    product[key] = draft[key];
  }
  return { product, fields };
}

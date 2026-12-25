// POST /api/products accepts whole cents. Keep the entered USD amount as text
// until validation so fractional cents are never rounded into a different price.
export const textLimits = {
  name: 120, brand: 60, model: 60, serialNumber: 60, description: 2000, warrantyStatus: 40, distributor: 120
};
export const artwork = ["headphones", "speaker", "earbuds", "laptop", "keyboard", "mouse", "watch", "tablet", "camera"];
export const accents = ["violet", "orange", "mint", "blue", "rose", "sand"];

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
    const value = draft[key].trim();
    if (!/^\d+$/.test(value) || Number(value) > max) fields[key] = `Enter a whole number from 0 to ${max}.`;
    product[key] = Number(value);
  }
  for (const key of ["priceCents", "costCents"]) {
    if (key === "costCents" && draft[key] === "") continue;
    const value = draft[key].trim();
    const [whole, fraction = ""] = value.split(".");
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    const min = key === "priceCents" ? 1 : 0;
    if (!/^\d+(\.\d{1,2})?$/.test(value) || cents < min || cents > 100000000) {
      fields[key] = `Enter $${min ? "0.01" : "0"} to $1,000,000 with up to two decimal places.`;
    }
    product[key] = cents;
  }
  if (!categories.some(({ slug }) => slug === draft.categorySlug)) fields.categorySlug = "Choose an existing category.";
  product.categorySlug = draft.categorySlug;
  for (const [key, choices] of [["imageKey", artwork], ["accent", accents]]) {
    if (!choices.includes(draft[key])) fields[key] = "Choose an available option.";
    product[key] = draft[key];
  }
  return { product, fields };
}

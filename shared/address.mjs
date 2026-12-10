export const ADDRESS_FIELDS = [
  { name: "fullName", label: "Full name", minLength: 2, maxLength: 100, autoComplete: "name" },
  { name: "phone", label: "Phone number", maxLength: 30, autoComplete: "tel", type: "tel" },
  { name: "province", label: "Province", maxLength: 80, autoComplete: "address-level1" },
  { name: "district", label: "District", maxLength: 80, autoComplete: "address-level2" },
  { name: "neighborhood", label: "Neighborhood", maxLength: 100, autoComplete: "address-level3" },
  { name: "addressLine", label: "Street address", minLength: 5, maxLength: 300, autoComplete: "street-address", multiline: true },
  { name: "title", label: "Address title", maxLength: 60 }
];

export function normalizeAddress(input) {
  return Object.fromEntries(ADDRESS_FIELDS.map(({ name }) => {
    const value = input?.[name];
    return [name, typeof value === "string" ? value.trim() : ""];
  }));
}

export function addressErrors(address) {
  const errors = {};
  for (const { name, label, minLength = 1, maxLength } of ADDRESS_FIELDS) {
    const value = address[name];
    if (!value) errors[name] = `${label} is required.`;
    else if (value.length < minLength || value.length > maxLength) {
      errors[name] = `Enter ${minLength}–${maxLength} characters for this field.`;
    }
  }
  const { phone } = address;
  if (phone && !errors.phone &&
      (!/^\+?[0-9 ()-]+$/.test(phone) || !/^\d{10,15}$/.test(phone.replace(/\D/g, "")))) {
    errors.phone = "Enter a valid phone number with 10 to 15 digits.";
  }
  return errors;
}

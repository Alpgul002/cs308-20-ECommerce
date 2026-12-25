import { passwordProblem } from "../../shared/password.mjs";
import { addressErrors, normalizeAddress } from "../../shared/address.mjs";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const taxIdPattern = /^[0-9]{10,11}$/;

export function readRegistration(form) {
  const values = new FormData(form);
  const name = values.get("name").trim();
  return {
    name,
    email: values.get("email").trim().toLowerCase(),
    password: values.get("password"),
    taxId: values.get("taxId").trim(),
    address: normalizeAddress({ ...Object.fromEntries(values), fullName: name })
  };
}

export function validateRegistration({ name, email, password, taxId, address }) {
  const errors = {};
  if (!name) errors.name = "Full name is required.";
  else if (name.length < 2 || name.length > 100) errors.name = "Enter a name of 2 to 100 characters.";

  if (!email) errors.email = "Email is required.";
  else if (email.length > 254 || !emailPattern.test(email)) errors.email = "Enter a valid email address.";

  const passwordError = passwordProblem(password);
  if (passwordError) errors.password = passwordError;

  if (!taxId) errors.taxId = "Tax ID is required.";
  else if (!taxIdPattern.test(taxId)) errors.taxId = "Tax ID must contain 10 or 11 digits.";

  const deliveryErrors = addressErrors(address);
  delete deliveryErrors.fullName; // The first delivery address uses the account name.
  Object.assign(errors, deliveryErrors);
  return errors;
}

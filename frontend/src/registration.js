const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const taxIdPattern = /^[0-9]{10,11}$/;

export function readRegistration(form) {
  const values = new FormData(form);
  return {
    name: values.get("name").trim(),
    email: values.get("email").trim().toLowerCase(),
    password: values.get("password"),
    taxId: values.get("taxId").trim(),
    homeAddress: values.get("homeAddress").trim()
  };
}

export function validateRegistration({ name, email, password, taxId, homeAddress }) {
  const errors = {};
  if (!name) errors.name = "Full name is required.";
  else if (name.length < 2 || name.length > 100) errors.name = "Enter a name of 2 to 100 characters.";

  if (!email) errors.email = "Email is required.";
  else if (email.length > 254 || !emailPattern.test(email)) errors.email = "Enter a valid email address.";

  if (!password) errors.password = "Password is required.";
  else if (password.length < 8) errors.password = "Password must contain at least 8 characters.";
  else if (new TextEncoder().encode(password).length > 72) errors.password = "Password must be at most 72 bytes long.";

  if (!taxId) errors.taxId = "Tax ID is required.";
  else if (!taxIdPattern.test(taxId)) errors.taxId = "Tax ID must contain 10 or 11 digits.";

  if (!homeAddress) errors.homeAddress = "Home address is required.";
  else if (homeAddress.length < 5 || homeAddress.length > 300) {
    errors.homeAddress = "Enter an address of 5 to 300 characters.";
  }
  return errors;
}

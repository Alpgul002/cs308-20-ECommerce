// Apply this only when setting a password. Legacy accounts must still be able to sign in.
export const PASSWORD_HINT = "Use at least 15 characters. Avoid common words, sequences and repeated patterns.";
export const MAX_PASSWORD_BYTES = 72; // bcrypt input limit

export function passwordProblem(password) {
  if (typeof password !== "string" || !password) return "Password is required.";
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return "Password must be at most 72 bytes long.";
  if (Array.from(password.trim()).length < 15) return "Password must contain at least 15 characters.";
  const compact = password.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (!compact || /^(.*)\1+$/u.test(compact) || /^\p{N}+$/u.test(compact) ||
      /^(?:password|passw0rd|qwerty|letmein|welcome|admin|changeme|iloveyou|orbitstore|şifre|sifre|abcdefgh|abc123)[0-9]*$/.test(compact) ||
      "abcdefghijklmnopqrstuvwxyz".includes(compact) || "qwertyuiopasdfghjklzxcvbnm".includes(compact)) {
    return "Choose a less predictable password. Try a longer, unique passphrase.";
  }
  return null;
}

// Plain-language checks behind `npm run check:smtp`. They explain what is wrong with the
// SMTP settings before a demo, and never print the password.

const GMAIL_APP_PASSWORD_LENGTH = 16;

export function isGmail(env) {
  return /(^|\.)gmail\.com$/i.test(env.SMTP_HOST?.trim() ?? "");
}

// "Orbit Store <billing@example.com>" and "billing@example.com" both give the address.
function senderAddress(from) {
  const value = from?.trim() ?? "";
  const bracketed = value.match(/<([^<>]+)>\s*$/);
  return (bracketed ? bracketed[1] : value).trim().toLowerCase();
}

/** Returns the problems in the SMTP settings as sentences; an empty list means ready to try. */
export function smtpSettingsProblems(env) {
  if (!env.SMTP_HOST?.trim()) {
    return ["SMTP_HOST is empty, so invoices stay queued and are never emailed."];
  }
  const problems = [];
  const port = Number(env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    problems.push("SMTP_PORT must be a whole number from 1 to 65535.");
  }
  if (!env.SMTP_FROM?.trim()) problems.push("SMTP_FROM is empty.");
  const hasUser = Boolean(env.SMTP_USER?.trim());
  const hasPassword = Boolean(env.SMTP_PASSWORD);
  if (hasUser !== hasPassword) problems.push("Set both SMTP_USER and SMTP_PASSWORD, or neither.");

  if (isGmail(env)) {
    if (!hasUser && !hasPassword) problems.push("Gmail needs SMTP_USER and SMTP_PASSWORD.");
    if (hasPassword && env.SMTP_PASSWORD.replace(/\s+/g, "").length !== GMAIL_APP_PASSWORD_LENGTH) {
      problems.push("Gmail needs a 16-letter App password from https://myaccount.google.com/apppasswords, " +
        "not the normal account password.");
    }
    if (hasUser && env.SMTP_FROM?.trim() && senderAddress(env.SMTP_FROM) !== env.SMTP_USER.trim().toLowerCase()) {
      problems.push("With Gmail, SMTP_FROM must be the same address as SMTP_USER.");
    }
  }
  return problems;
}

/** "billing@example.com" becomes "bi***@example.com", so logs never show the whole address. */
export function maskAddress(address) {
  const value = String(address ?? "").trim();
  const at = value.lastIndexOf("@");
  if (at < 1) return "***";
  return `${value.slice(0, Math.min(2, at))}***${value.slice(at)}`;
}

/** Turns a nodemailer error into one sentence that says what to fix. */
export function describeSmtpError(error, { host, port } = {}) {
  const code = error?.code;
  if (code === "EAUTH") {
    return "The SMTP server rejected the login. Check SMTP_USER, and for Gmail use an App password.";
  }
  if (["ETIMEDOUT", "ECONNECTION", "ESOCKET", "EDNS"].includes(code)) {
    return `Could not reach ${host ?? "the SMTP server"}:${port ?? ""}. ` +
      "Check SMTP_HOST, SMTP_PORT and that this network allows outgoing email.";
  }
  const detail = String(error?.response ?? error?.message ?? "unknown error").split("\n")[0];
  return `${code ?? "Error"}: ${detail}`;
}

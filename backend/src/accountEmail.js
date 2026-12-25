import nodemailer from "nodemailer";
import { smtpTransportOptions } from "./invoiceEmail.js";

export function createAccountMailer(env = process.env) {
  const options = smtpTransportOptions(env);
  if (!options) return null;
  if (env.NODE_ENV === "production" && !env.STORE_URL) throw new Error("Set STORE_URL to the HTTPS storefront origin.");
  const origin = new URL(env.STORE_URL || "http://localhost:5173");
  const local = env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if ((origin.protocol !== "https:" && !(local && origin.protocol === "http:")) ||
      origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("Set STORE_URL to the HTTPS origin of the storefront.");
  }
  const transport = nodemailer.createTransport(options);
  return ({ recipient, purpose, token }) => {
    const reset = purpose === "reset";
    const action = reset ? "Reset your password" : "Verify your email";
    const link = new URL("/", origin);
    // Fragments stay out of HTTP request paths, referrers and server access logs.
    link.hash = (reset ? "reset-password=" : "verify-email=") + token;
    return transport.sendMail({
      from: env.SMTP_FROM, to: { address: recipient, name: "" },
      subject: `Orbit Store — ${action}`,
      text: `${action} using this link within ${reset ? "15 minutes" : "24 hours"}.\n\n${link.href}\n\nIf you did not request this, ignore this email.`,
      textEncoding: "quoted-printable"
    });
  };
}

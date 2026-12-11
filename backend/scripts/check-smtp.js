// Signs in to the SMTP server from backend/.env exactly the way the invoice sender does,
// so a broken setting shows up before the demo instead of as a missing email.
// Usage: npm run check:smtp. It prints no password and only a masked address.
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import nodemailer from "nodemailer";
import { smtpTransportOptions } from "../src/invoiceEmail.js";
import { describeSmtpError, maskAddress, smtpSettingsProblems } from "../src/smtpCheck.js";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const problems = smtpSettingsProblems(process.env);
if (problems.length) {
  console.error("The SMTP settings in backend/.env need attention:");
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}

const options = smtpTransportOptions(process.env);
console.log(`Signing in to ${options.host}:${options.port} as ${maskAddress(process.env.SMTP_USER)}...`);
try {
  await nodemailer.createTransport(options).verify();
  console.log("OK: the server can send invoice emails. Place a test order and check the customer's inbox, " +
    "including the spam folder.");
} catch (error) {
  console.error(`FAILED: ${describeSmtpError(error, options)}`);
  process.exitCode = 1;
}

import assert from "node:assert/strict";
import test from "node:test";
import { smtpTransportOptions } from "../src/invoiceEmail.js";
import { describeSmtpError, isGmail, maskAddress, smtpSettingsProblems } from "../src/smtpCheck.js";

const gmail = {
  SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "465", SMTP_FROM: "orbit.demo@gmail.com",
  SMTP_USER: "orbit.demo@gmail.com", SMTP_PASSWORD: "abcdefghijklmnop"
};

test("an empty SMTP_HOST is reported, because invoices would only be queued", () => {
  assert.deepEqual(smtpSettingsProblems({}), ["SMTP_HOST is empty, so invoices stay queued and are never emailed."]);
});

test("complete Gmail settings pass, also with the App password pasted in groups of four", () => {
  assert.deepEqual(smtpSettingsProblems(gmail), []);
  assert.deepEqual(smtpSettingsProblems({ ...gmail, SMTP_PASSWORD: "abcd efgh ijkl mnop" }), []);
});

test("Gmail with the normal account password is reported", () => {
  const [problem] = smtpSettingsProblems({ ...gmail, SMTP_PASSWORD: "my-normal-password" });
  assert.match(problem, /16-letter App password/);
});

test("Gmail needs the sender to be the login address, written plainly or as Name <address>", () => {
  assert.deepEqual(smtpSettingsProblems({ ...gmail, SMTP_FROM: "Orbit Store <Orbit.Demo@gmail.com>" }), []);
  assert.deepEqual(smtpSettingsProblems({ ...gmail, SMTP_FROM: "billing@orbit.test" }),
    ["With Gmail, SMTP_FROM must be the same address as SMTP_USER."]);
});

test("a login without a password, a missing sender and a bad port are each reported", () => {
  const problems = smtpSettingsProblems({ SMTP_HOST: "mail.example.com", SMTP_PORT: "70000", SMTP_USER: "user" });
  assert.deepEqual(problems, [
    "SMTP_PORT must be a whole number from 1 to 65535.",
    "SMTP_FROM is empty.",
    "Set both SMTP_USER and SMTP_PASSWORD, or neither."
  ]);
});

test("a local SMTP server without a login is accepted", () => {
  assert.deepEqual(smtpSettingsProblems({ SMTP_HOST: "127.0.0.1", SMTP_PORT: "2525", SMTP_FROM: "demo@orbit.test" }), []);
  assert.equal(isGmail({ SMTP_HOST: "127.0.0.1" }), false);
});

test("masked addresses keep only the first two letters and the domain", () => {
  assert.equal(maskAddress("orbit.demo@gmail.com"), "or***@gmail.com");
  assert.equal(maskAddress("a@b.com"), "a***@b.com");
  assert.equal(maskAddress("not-an-address"), "***");
  assert.equal(maskAddress(undefined), "***");
});

test("SMTP errors become one sentence that says what to fix", () => {
  assert.match(describeSmtpError({ code: "EAUTH", response: "535 5.7.8 Username and Password not accepted" }), /App password/);
  assert.match(describeSmtpError({ code: "ETIMEDOUT" }, { host: "smtp.gmail.com", port: 465 }),
    /Could not reach smtp\.gmail\.com:465/);
  assert.equal(describeSmtpError({ code: "EENVELOPE", response: "550 rejected\nmore" }), "EENVELOPE: 550 rejected");
});

test("transport options use implicit TLS on 465 and require STARTTLS on other ports", () => {
  assert.equal(smtpTransportOptions({}), null);
  const ssl = smtpTransportOptions(gmail);
  assert.equal(ssl.secure, true);
  assert.equal(ssl.requireTLS, false);
  const starttls = smtpTransportOptions({ ...gmail, SMTP_PORT: "587" });
  assert.equal(starttls.secure, false);
  assert.equal(starttls.requireTLS, true);
  assert.equal(smtpTransportOptions({ ...gmail, SMTP_PORT: "2525", SMTP_REQUIRE_TLS: "false" }).requireTLS, false);
});

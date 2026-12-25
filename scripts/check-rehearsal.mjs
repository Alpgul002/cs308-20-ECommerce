// Checks the actual launcher, including external SMTP selection, against a private local receiver.
// Does not contact an external mail provider or use .env.demo credentials.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { SMTPServer } from "smtp-server";
import { TEST_CARDS } from "../backend/src/bank.js";

const messages = [];
const smtp = new SMTPServer({ authOptional: true, disabledCommands: ["STARTTLS"],
  onData(stream, session, done) {
    const chunks = [];
    stream.on("data", chunk => chunks.push(chunk));
    stream.once("error", done);
    stream.once("end", () => { messages.push({ to: session.envelope.rcptTo.map(r => r.address), raw: Buffer.concat(chunks).toString() }); done(); });
  }
});
await new Promise((resolve, reject) => { smtp.once("error", reject); smtp.listen(0, "127.0.0.1", resolve); });
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const child = spawn(process.execPath, ["backend/scripts/rehearse.mjs"], {
  cwd: fileURLToPath(new URL("../", import.meta.url)), windowsHide: true,
  env: { ...process.env, NODE_ENV: "test", DEMO_MAIL_MODE: "external", DEMO_PORT: String(port),
    DEMO_USERS_PASSWORD: "rehearsal-smoke-only", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.server.address().port),
    SMTP_FROM: "smoke@example.test", SMTP_USER: "", SMTP_PASSWORD: "", SMTP_SECURE: "false", SMTP_REQUIRE_TLS: "false" },
  stdio: ["ignore", "pipe", "pipe"]
});
let output = "";
child.stdout.on("data", chunk => { output += chunk; });
child.stderr.on("data", chunk => { output += chunk; });
const base = `http://127.0.0.1:${port}`;
async function until(check, message) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`Launcher exited unexpectedly: ${output}`);
    if (await check()) return;
    await delay(300);
  }
  throw new Error(message);
}
try {
  await until(async () => {
    try { return (await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { return false; }
  }, "Rehearsal store did not become ready");
  assert.match(output, /Email mode: EXTERNAL SMTP/);
  assert.doesNotMatch(output, /LOCAL ONLY/);
  for (const [id, stock] of [["p-109", 0], ["p-105", 1], ["p-102", 34]]) {
    const data = await (await fetch(`${base}/api/products/${id}`)).json();
    assert.equal(data.product.stock, stock);
  }
  const email = "smoke-customer@example.test";
  const registered = await fetch(`${base}/api/auth/register`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Smoke Buyer", email, password: "smoke-password-only", taxId: "1234567890", homeAddress: "27 Demo Street, Istanbul" }) });
  assert.equal(registered.status, 201);
  const cookie = registered.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  const headers = { "Content-Type": "application/json", Cookie: cookie };
  const readLink = (kind) => {
    const message = messages.find((item) => item.raw.includes(kind));
    if (!message) return null;
    assert.deepEqual(message.to, [email]);
    const raw = message.raw.replace(/=\r?\n/g, "").replace(/=3D/g, "=");
    const link = raw.split(/\s+/).find((text) => text.startsWith(base + "/#" + kind + "="));
    return link && new URL(link).hash.split("=")[1];
  };
  await until(() => readLink("verify-email"), "No verification link reached the local SMTP receiver");
  const verify = await fetch(base + "/api/auth/verify-email", { method: "POST", headers,
    body: JSON.stringify({ token: readLink("verify-email") }) });
  assert.equal(verify.status, 200);
  assert.equal((await (await fetch(base + "/api/auth/me", { headers })).json()).user.emailVerified, true);
  assert.equal((await fetch(`${base}/api/cart/items/p-105`, { method: "PUT", headers, body: JSON.stringify({ quantity: 1 }) })).status, 200);
  const paid = await fetch(`${base}/api/checkout`, { method: "POST", headers: { ...headers, "Idempotency-Key": "rehearsal-smoke-payment" },
    body: JSON.stringify({ payment: { cardNumber: TEST_CARDS.approved, cardHolder: "Smoke Buyer", expiryMonth: 12, expiryYear: 2099, cvc: "123" } }) });
  assert.equal(paid.status, 201, await paid.text());
  const invoice = () => messages.find((item) => item.raw.includes("application/pdf"));
  await until(invoice, "Configured SMTP receiver did not receive the invoice");
  assert.deepEqual(invoice().to, [email]);
  assert.match(invoice().raw, /Content-Type: application\/pdf/);
  const forgot = await fetch(base + "/api/auth/forgot-password", { method: "POST", headers, body: JSON.stringify({ email }) });
  assert.equal(forgot.status, 202);
  await until(() => readLink("reset-password"), "No recovery link reached the local SMTP receiver");
  const reset = await fetch(base + "/api/auth/reset-password", { method: "POST", headers,
    body: JSON.stringify({ token: readLink("reset-password"), newPassword: "Smoke new passphrase 187" }) });
  assert.equal(reset.status, 200);
  assert.equal((await fetch(base + "/api/auth/me", { headers })).status, 401);
  console.log("PASS: verification and password recovery through a private SMTP inbox.");
  console.log("PASS: real rehearsal launcher, A/B/C stock, customer checkout and configured SMTP PDF delivery.");
  console.log("Transport was a private local SMTP receiver; real external inbox delivery remains a manual check.");
} finally {
  if (child.exitCode === null) {
    if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else { child.kill("SIGTERM"); await once(child, "exit"); }
  }
  await new Promise(resolve => smtp.close(resolve));
}

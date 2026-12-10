// Starts an isolated demo store and records actual SMTP messages in a local inbox.
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { SMTPServer } from "smtp-server";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db.js";
import { createSmtpInvoiceSender, startInvoiceEmailWorker } from "../src/invoiceEmail.js";
import { seedDemoUsers } from "../src/seed.js";

const directory = await mkdtemp(join(tmpdir(), "orbit-rehearsal-"));
const inbox = join(directory, "inbox");
await mkdir(inbox);
const smtp = new SMTPServer({
  disabledCommands: ["STARTTLS"], authOptional: true,
  onData(stream, _session, done) {
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.once("error", done);
    stream.once("end", () => {
      const file = join(inbox, `${randomUUID()}.eml`);
      writeFile(file, Buffer.concat(chunks), { flag: "wx", mode: 0o600 })
        .then(() => { console.log(`Invoice received: ${file}`); done(null, "Accepted"); }, done);
    });
  }
});
await new Promise((resolve, reject) => {
  smtp.once("error", reject);
  smtp.listen(0, "127.0.0.1", resolve);
});

const db = createDatabase(join(directory, "store.sqlite"));
const password = randomBytes(12).toString("hex");
await seedDemoUsers(db, password, { rounds: 6 });
const api = createApp(db, { cookieSecure: false, allowedOrigins: ["http://127.0.0.1:5173", "http://localhost:5173"] })
  .listen(0, "127.0.0.1");
await once(api, "listening");
const stopMail = startInvoiceEmailWorker(db, createSmtpInvoiceSender({
  SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.server.address().port),
  SMTP_FROM: "demo-billing@orbit.test", SMTP_REQUIRE_TLS: "false"
}));

const frontend = fileURLToPath(new URL("../../frontend/", import.meta.url));
const fromFrontend = createRequire(join(frontend, "package.json"));
const viteManifest = fromFrontend.resolve("vite/package.json");
const vite = join(dirname(viteManifest), fromFrontend(viteManifest).bin.vite);
const web = spawn(process.execPath, [vite, "--host", "127.0.0.1"], {
  cwd: frontend, stdio: "inherit", env: { ...process.env, API_PROXY_TARGET: `http://127.0.0.1:${api.address().port}` }
});
console.log(`\nStore: http://127.0.0.1:5173\nCustomer: customer@orbit.test\nProduct manager: product@orbit.test\nRehearsal password: ${password}\nLocal SMTP inbox: ${inbox}\n`);

let stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  web.kill();
  await new Promise((resolve) => api.close(resolve));
  await stopMail();
  db.close();
  await new Promise((resolve) => smtp.close(resolve));
  process.exitCode = code;
}
web.once("exit", (code) => stop(code ?? 0));
web.once("error", (error) => { console.error(error.message); stop(1); });
process.once("SIGINT", () => stop(0));
process.once("SIGTERM", () => stop(0));

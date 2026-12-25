// Always uses a new temporary store, never DB_FILE or the shared database.
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import dotenv from "dotenv";
import { SMTPServer } from "smtp-server";
import { createAccountMailer } from "../src/accountEmail.js";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db.js";
import { createSmtpInvoiceSender, startInvoiceEmailWorker } from "../src/invoiceEmail.js";
import { seedDemoUsers } from "../src/seed.js";
import { DEMO_PRODUCTS, prepareProgressDemo, rehearsalOptions } from "./progressDemo.js";

dotenv.config({ path: fileURLToPath(new URL("../../.env.demo", import.meta.url)) });
const { port, mailMode } = rehearsalOptions(process.env);
let mailEnv = process.env;
const directory = await mkdtemp(join(tmpdir(), "orbit-rehearsal-"));
const inbox = join(directory, "inbox");
let smtp, db, api, web, stopMail, stopping = false;

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  web?.kill();
  if (api?.listening) await new Promise((resolve) => api.close(resolve));
  await stopMail?.();
  db?.close();
  if (smtp) await new Promise((resolve) => smtp.close(resolve));
  process.exitCode = code;
}

try {
  if (mailMode === "local") {
    await mkdir(inbox);
    smtp = new SMTPServer({
      disabledCommands: ["STARTTLS"], authOptional: true,
      onData(stream, _session, done) {
        const chunks = [];
        stream.on("data", (chunk) => chunks.push(chunk));
        stream.once("error", done);
        stream.once("end", () => {
          const file = join(inbox, `${randomUUID()}.eml`);
          writeFile(file, Buffer.concat(chunks), { flag: "wx", mode: 0o600 })
            .then(() => { console.log(`LOCAL email received: ${file}`); done(null, "Accepted"); }, done);
        });
      }
    });
    await new Promise((resolve, reject) => { smtp.once("error", reject); smtp.listen(0, "127.0.0.1", resolve); });
    mailEnv = {
      SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.server.address().port),
      SMTP_FROM: "demo-billing@orbit.test", SMTP_REQUIRE_TLS: "false"
    };
  }
  db = createDatabase(join(directory, "store.sqlite"));
  prepareProgressDemo(db);
  const password = process.env.DEMO_USERS_PASSWORD || randomBytes(18).toString("base64url");
  await seedDemoUsers(db, password, { rounds: 6 });
  const sender = createSmtpInvoiceSender(mailEnv);
  const sendAccountMail = createAccountMailer({ ...mailEnv, STORE_URL: `http://127.0.0.1:${port}` });
  api = createApp(db, { sendAccountMail, cookieSecure: false, allowedOrigins: [`http://127.0.0.1:${port}`, `http://localhost:${port}`] })
    .listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => { api.once("listening", resolve); api.once("error", reject); });
  stopMail = startInvoiceEmailWorker(db, sender);

  const frontend = fileURLToPath(new URL("../../frontend/", import.meta.url));
  const fromFrontend = createRequire(join(frontend, "package.json"));
  const manifest = fromFrontend.resolve("vite/package.json");
  const vite = join(dirname(manifest), fromFrontend(manifest).bin.vite);
  web = spawn(process.execPath, [vite, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: frontend, stdio: "inherit", env: { ...process.env, API_PROXY_TARGET: `http://127.0.0.1:${api.address().port}` }
  });
  console.log(`\nStore: http://127.0.0.1:${port}\nProduct manager: product@orbit.test\nRehearsal password: ${password}`);
  console.log("Register a NEW customer through the store. Use a separate browser profile for the manager.");
  for (const p of DEMO_PRODUCTS) console.log(`Product ${p.letter}: ${p.name} (${p.id}), stock ${p.stock}${p.search ? `, description search: ${p.search}` : ""}`);
  console.log(`Email mode: ${mailMode === "local" ? `LOCAL ONLY - not an external mailbox. Inbox: ${inbox}` : "EXTERNAL SMTP - verify receipt in the customer's real inbox"}`);
  console.log(`Temporary data: ${directory}\nStop with Ctrl+C; restart for fresh stock and accounts.\n`);
  web.once("exit", (code) => stop(code ?? 0));
  web.once("error", (error) => { console.error(error.message); stop(1); });
  process.once("SIGINT", () => stop(0));
  process.once("SIGTERM", () => stop(0));
} catch (error) {
  console.error(error.message);
  await stop(1);
}

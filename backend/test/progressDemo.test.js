import test from "node:test";
import assert from "node:assert/strict";
import { createDatabase } from "../src/db.js";
import { prepareProgressDemo, rehearsalOptions } from "../scripts/progressDemo.js";

test("progress demo covers three stock cases without changing the normal seed", () => {
  const demo = createDatabase(":memory:");
  const normal = createDatabase(":memory:");
  try {
    prepareProgressDemo(demo);
    const stock = (db, id) => db.prepare("SELECT stock FROM products WHERE id=?").get(id).stock;
    assert.deepEqual(["p-109", "p-105", "p-102"].map((id) => stock(demo, id)), [0, 1, 34]);
    assert.equal(stock(normal, "p-105"), 16);
  } finally { demo.close(); normal.close(); }
});

test("rehearsal refuses to rewrite a populated store", () => {
  const db = createDatabase(":memory:");
  try {
    db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)")
      .run("Existing manager", "existing@example.test", "not-a-password", "product_manager");
    assert.throws(() => prepareProgressDemo(db), /fresh database/);
    assert.equal(db.prepare("SELECT stock FROM products WHERE id='p-105'").get().stock, 16);
  } finally { db.close(); }
});

test("external mail is explicit and incomplete settings fail rather than silently using local SMTP", () => {
  assert.deepEqual(rehearsalOptions({}), { port: 5173, mailMode: "local" });
  assert.throws(() => rehearsalOptions({ DEMO_MAIL_MODE: "external" }), /SMTP_HOST/);
  assert.throws(() => rehearsalOptions({ DEMO_MAIL_MODE: "externl" }), /local or external/);
  assert.deepEqual(rehearsalOptions({ DEMO_MAIL_MODE: "external", SMTP_HOST: "smtp.example.test", SMTP_FROM: "demo@example.test", DEMO_PORT: "5175" }), { port: 5175, mailMode: "external" });
});

test("rehearsal rejects production and invalid ports before starting services", () => {
  assert.throws(() => rehearsalOptions({ NODE_ENV: "production" }), /production/);
  for (const port of ["80", "65536", "invalid"]) assert.throws(() => rehearsalOptions({ DEMO_PORT: port }), /DEMO_PORT/);
});

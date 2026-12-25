import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const keys = new WeakMap();
const prefix = "enc:v1:";

function loadKey(db, existing) {
  let encoded = process.env.FIELD_ENCRYPTION_KEY?.trim();
  if (!encoded) {
    if (process.env.NODE_ENV === "production") throw new Error("FIELD_ENCRYPTION_KEY is required in production.");
    if (db.memory) {
      if (existing) throw new Error("Cannot recover the encryption key for this in-memory database.");
      return randomBytes(32);
    }
    // Only for local development. Opening a migrated database must never replace a lost key.
    const file = db.name + ".pii-key";
    if (!existing) {
      try {
        writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600, flag: "wx" });
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
    encoded = readFileSync(file, "utf8").trim();
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new Error("FIELD_ENCRYPTION_KEY must be 32 random bytes encoded in base64.");
  }
  return key;
}

// A different nonce per value. Bind ciphertext to its field so values cannot be moved between columns.
export function seal(db, field, value) {
  if (value == null) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys.get(db), iv);
  cipher.setAAD(Buffer.from(field));
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return prefix + Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function reveal(db, field, value) {
  if (value == null) return null;
  if (typeof value !== "string" || !value.startsWith(prefix)) throw new Error("Missing protected field encoding.");
  const bytes = Buffer.from(value.slice(prefix.length), "base64");
  if (bytes.length < 28 || prefix + bytes.toString("base64") !== value) throw new Error("Invalid protected field.");
  const decipher = createDecipheriv("aes-256-gcm", keys.get(db), bytes.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(field));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
}

export function verifyFieldKey(db) {
  if (keys.has(db)) return;
  keys.set(db, loadKey(db, true));
  try {
    const check = db.prepare("SELECT proof FROM field_key_check WHERE id = 1").pluck().get();
    if (reveal(db, "key_check", check) !== "Orbit") throw new Error();
  } catch {
    keys.delete(db);
    throw new Error("Cannot open protected fields. Restore the original FIELD_ENCRYPTION_KEY.");
  }
}

export const addressFields = ["title", "full_name", "phone", "province", "district", "neighborhood", "address_line"];

// Migration 19. Column names below are constants, never request data. Page through large stores.
export function protectPrivateFields(db) {
  keys.set(db, loadKey(db, false));
  db.exec(`
    CREATE TABLE field_key_check (id INTEGER PRIMARY KEY CHECK (id = 1), proof TEXT NOT NULL);
    ALTER TABLE orders RENAME COLUMN billing_tax_id TO old_tax_id;
    ALTER TABLE orders ADD COLUMN billing_tax_id TEXT
      CHECK (billing_tax_id IS NULL OR billing_tax_id GLOB 'enc:v1:*');
  `);
  db.prepare("INSERT INTO field_key_check VALUES (1, ?)").run(seal(db, "key_check", "Orbit"));
  for (const [table, columns] of [
    ["users", ["tax_id", "home_address"]],
    ["saved_addresses", addressFields],
    ["orders", ["delivery_address", "billing_address", "billing_tax_id", "billing_tax_office"]]
  ]) {
    const inputs = columns.map((name) => name === "billing_tax_id" ? "old_tax_id AS billing_tax_id" : name);
    const select = db.prepare(`SELECT id, ${inputs.join(", ")} FROM ${table} WHERE id >= ? ORDER BY id LIMIT 100`);
    const update = db.prepare(`UPDATE ${table} SET ${columns.map((c) => c + " = ?").join(", ")} WHERE id = ?`);
    let next = Number.MIN_SAFE_INTEGER;
    for (;;) {
      const rows = select.all(next);
      if (!rows.length) break;
      for (const row of rows) update.run(...columns.map((name) => seal(db, name, row[name])), row.id);
      next = rows.at(-1).id + 1;
    }
  }
  db.exec("ALTER TABLE orders DROP COLUMN old_tax_id");
}

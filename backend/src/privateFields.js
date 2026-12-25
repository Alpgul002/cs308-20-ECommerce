import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import {
  DEV_KEY_FILE, ENCRYPTED, decryptField, encryptExistingPersonalData, encryptField, isEncrypted, resolveDataKey
} from "./fieldEncryption.js";

const keys = new WeakMap();
const contexts = new Map(Object.values(ENCRYPTED).map((context) => [context.split(".")[1], context]));
export const addressFields = ["title", "full_name", "phone", "province", "district", "neighborhood", "address_line"];

function keyFor(db, existing) {
  if (process.env.NODE_ENV !== "production" && !process.env.DATA_ENCRYPTION_KEY?.trim()) {
    if (db.memory) return randomBytes(32);
    if (existing && !existsSync(DEV_KEY_FILE)) throw new Error("Restore the original development encryption key.");
  }
  return resolveDataKey();
}

function parameters(db, field) {
  if (!keys.has(db) || !contexts.has(field)) throw new Error("Unconfigured private field.");
  return [contexts.get(field), keys.get(db)];
}

export function seal(db, field, value) {
  return encryptField(value, ...parameters(db, field));
}

// Only historical migrations may read a non-empty plaintext value.
export function reveal(db, field, value) {
  if (value != null && value !== "" && !isEncrypted(value)) throw new Error("Missing protected field encoding.");
  return decryptField(value, ...parameters(db, field));
}

export function verifyFieldKey(db) {
  if (keys.has(db)) return;
  const key = keyFor(db, true);
  try {
    const check = db.prepare("SELECT proof FROM field_key_check WHERE id = 1").pluck().get();
    if (!isEncrypted(check) || decryptField(check, "key_check", key) !== "Orbit") throw new Error();
  } catch {
    throw new Error("Cannot open protected fields. Restore the original DATA_ENCRYPTION_KEY.");
  }
  keys.set(db, key);
}

export function protectPrivateFields(db) {
  const key = keyFor(db, false);
  db.exec("CREATE TABLE field_key_check (id INTEGER PRIMARY KEY CHECK (id = 1), proof TEXT NOT NULL)");
  db.prepare("INSERT INTO field_key_check VALUES (1, ?)").run(encryptField("Orbit", "key_check", key));
  encryptExistingPersonalData(db, key);
  keys.set(db, key);
}

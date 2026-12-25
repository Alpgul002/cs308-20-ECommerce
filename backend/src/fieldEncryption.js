// SCRUM-58: personal data at rest (TCKN/VKN, phone numbers, street addresses) is stored
// encrypted with AES-256-GCM, so a copied database file does not expose it.
//
// Stored format:  enc:v1:<base64url(iv | auth tag | ciphertext)>
//   iv        12 random bytes, new for every value
//   auth tag  16 bytes; decryption fails if the value or its column was changed
//   context   the column name is bound as associated data, so a value copied into
//             another column cannot be decrypted there
//
// Passwords are not handled here: they are hashed with bcrypt and never decrypted.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { closeSync, linkSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PREFIX = "enc:v1:";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

// Development and tests only. Lives in the git-ignored backend/data/ folder.
export const DEV_KEY_FILE = fileURLToPath(new URL("../data/encryption.key", import.meta.url));

function parseKey(text, source) {
  const key = Buffer.from(text.trim(), "base64");
  if (key.length !== KEY_BYTES || key.toString("base64") !== text.trim()) {
    throw new Error(`${source} must be ${KEY_BYTES} random bytes in base64 (for example: ` +
      `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))").`);
  }
  return key;
}

// Creates the development key once. Writing to a temporary file and linking it into place is
// atomic, so two processes starting together (API server and tests) end up with the same key.
function readOrCreateDevKey(file) {
  try {
    return parseKey(readFileSync(file, "utf8"), file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}`;
  const fd = openSync(temp, "wx", 0o600);
  try {
    writeSync(fd, `${randomBytes(KEY_BYTES).toString("base64")}\n`);
  } finally {
    closeSync(fd);
  }
  try {
    linkSync(temp, file);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  } finally {
    unlinkSync(temp);
  }
  return parseKey(readFileSync(file, "utf8"), file);
}

/**
 * The 32-byte data key. DATA_ENCRYPTION_KEY wins when set. Production refuses to run
 * without it, because a lost or regenerated key makes the stored data unreadable.
 */
export function resolveDataKey(env = process.env, devKeyFile = DEV_KEY_FILE) {
  if (env.DATA_ENCRYPTION_KEY?.trim()) return parseKey(env.DATA_ENCRYPTION_KEY, "DATA_ENCRYPTION_KEY");
  if (env.NODE_ENV === "production") {
    throw new Error("DATA_ENCRYPTION_KEY is required in production. Generate it once and keep it outside Git.");
  }
  return readOrCreateDevKey(devKeyFile);
}

let cachedKey;
const dataKey = () => (cachedKey ??= resolveDataKey());

// Called when the database opens, so a missing production key stops the server at once
// instead of failing at the first sign-up.
export function ensureDataKey() {
  dataKey();
}

export function isEncrypted(value) {
  return typeof value === "string" && value.startsWith(PREFIX);
}

/** Encrypts one column value. null and "" stay as they are: there is nothing to protect. */
export function encryptField(value, context, key = dataKey()) {
  if (value === null || value === undefined || value === "") return value ?? null;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

/**
 * Decrypts one column value. A value without the prefix is returned unchanged: rows written
 * before migration 19 are encrypted by that migration, and test fixtures may insert plain text.
 * A tampered value, a value from another column or the wrong key throws.
 */
export function decryptField(value, context, key = dataKey()) {
  if (!isEncrypted(value)) return value;
  const data = Buffer.from(value.slice(PREFIX.length), "base64url");
  if (data.length < IV_BYTES + TAG_BYTES || PREFIX + data.toString("base64url") !== value) throw new Error(`Encrypted ${context} is damaged.`);
  const decipher = createDecipheriv(ALGORITHM, key, data.subarray(0, IV_BYTES));
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  try {
    return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString("utf8");
  } catch {
    throw new Error(`Could not decrypt ${context}: wrong DATA_ENCRYPTION_KEY or the value was changed.`);
  }
}

// The encrypted columns, named by "table.column". Used as the associated data above.
export const ENCRYPTED = Object.freeze({
  userTaxId: "users.tax_id",
  userHomeAddress: "users.home_address",
  addressTitle: "saved_addresses.title",
  addressFullName: "saved_addresses.full_name",
  addressPhone: "saved_addresses.phone",
  addressProvince: "saved_addresses.province",
  addressDistrict: "saved_addresses.district",
  addressNeighborhood: "saved_addresses.neighborhood",
  addressLine: "saved_addresses.address_line",
  orderDeliveryAddress: "orders.delivery_address",
  orderBillingAddress: "orders.billing_address",
  orderBillingOffice: "orders.billing_tax_office",
  orderBillingTaxId: "orders.billing_tax_id_encrypted"
});

// Migration 19 runs once under the migration lock. Even user input beginning with
// "enc:v1:" is legacy plain text here. Process bounded batches of rows in ID order.
export function encryptExistingPersonalData(db, key = dataKey()) {
  db.exec(`
    ALTER TABLE orders ADD COLUMN billing_tax_id_encrypted TEXT
      CHECK (billing_tax_id_encrypted IS NULL OR billing_tax_id_encrypted GLOB 'enc:v1:*');
  `);
  for (const table of ["users", "saved_addresses", "orders"]) {
    const columns = Object.values(ENCRYPTED).filter((name) => name.startsWith(table + "."));
    const names = columns.map((name) => name.split(".")[1]);
    const inputs = names.map((name) => name === "billing_tax_id_encrypted" ? "billing_tax_id" : name);
    // The original digits-only billing_tax_id is cleared in the same write.
    const assignments = names.map((name) => name + " = ?");
    if (table === "orders") assignments.push("billing_tax_id = NULL");
    const select = db.prepare(`SELECT id, ${inputs.join(", ")} FROM ${table} WHERE id >= ? ORDER BY id LIMIT 100`);
    const update = db.prepare(`UPDATE ${table} SET ${assignments.join(", ")} WHERE id = ?`);
    let next = Number.MIN_SAFE_INTEGER;
    for (;;) {
      const rows = select.all(next);
      if (!rows.length) break;
      for (const row of rows) {
        update.run(...columns.map((context, i) => encryptField(row[inputs[i]], context, key)), row.id);
      }
      next = rows.at(-1).id + 1;
    }
  }
}

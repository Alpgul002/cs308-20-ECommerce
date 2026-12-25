// SCRUM-58: the AES-256-GCM field cipher and its key.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { ENCRYPTED, decryptField, encryptField, isEncrypted, resolveDataKey } from "../src/fieldEncryption.js";

const key = randomBytes(32);
const context = ENCRYPTED.userTaxId;

// ---- The cipher -------------------------------------------------------------------------

test("a value round-trips, and the same value encrypts differently every time", () => {
  const first = encryptField("10000000146", context, key);
  const second = encryptField("10000000146", context, key);
  assert.ok(isEncrypted(first) && first.startsWith("enc:v1:"));
  assert.notEqual(first, second, "a fresh IV per value hides equal values");
  assert.doesNotMatch(first, /10000000146/);
  assert.equal(decryptField(first, context, key), "10000000146");
  assert.equal(decryptField(encryptField("İstanbul, Kadıköy · ☎", context, key), context, key), "İstanbul, Kadıköy · ☎");
});

test("null and empty values are stored as they are", () => {
  assert.equal(encryptField(null, context, key), null);
  assert.equal(encryptField(undefined, context, key), null);
  assert.equal(encryptField("", context, key), "");
  assert.equal(decryptField(null, context, key), null);
});

test("a changed value, another column or another key cannot be decrypted", () => {
  const stored = encryptField("1234567890", context, key);
  const bytes = Buffer.from(stored.slice("enc:v1:".length), "base64url");
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => decryptField(`enc:v1:${bytes.toString("base64url")}`, context, key), /Could not decrypt/);
  assert.throws(() => decryptField(stored, ENCRYPTED.addressPhone, key), /Could not decrypt/);
  assert.throws(() => decryptField(stored, context, randomBytes(32)), /Could not decrypt/);
  assert.throws(() => decryptField("enc:v1:AAAA", context, key), /damaged/);
});

test("plain text written before migration 19 is read unchanged", () => {
  assert.equal(decryptField("Old address 12", context, key), "Old address 12");
});

// ---- The key ----------------------------------------------------------------------------

test("DATA_ENCRYPTION_KEY must be 32 bytes, and production refuses to start without it", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-key-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "encryption.key");
  assert.deepEqual(resolveDataKey({ DATA_ENCRYPTION_KEY: key.toString("base64") }, file), key);
  assert.throws(() => resolveDataKey({ DATA_ENCRYPTION_KEY: "c2hvcnQ=" }, file), /32 random bytes/);
  assert.throws(() => resolveDataKey({ NODE_ENV: "production" }, file), /required in production/);
});

test("development creates one private key file and keeps using it", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-key-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "nested", "encryption.key");
  const created = resolveDataKey({}, file);
  assert.equal(created.length, 32);
  assert.deepEqual(resolveDataKey({}, file), created);
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
});

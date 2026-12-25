import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { MAX_PASSWORD_BYTES, passwordProblem } from "../../shared/password.mjs";
import { hashPassword, hashToken } from "./auth.js";
import { HttpError } from "./errors.js";

const TTL = { reset: 15 * 60 * 1000, verify: 24 * 60 * 60 * 1000 };
const invalidLink = () => new HttpError(400, "This link is invalid or expired. Request a new one.");

export function addAccountSecurity(db) {
  db.exec(`
    ALTER TABLE users ADD COLUMN email_verified_at INTEGER;
    CREATE TABLE account_links (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
      expires_at INTEGER NOT NULL,
      UNIQUE (user_id, purpose)
    );
    CREATE INDEX idx_account_links_expiry ON account_links(expires_at);
    CREATE TRIGGER invalidate_email_on_change AFTER UPDATE OF email ON users
    WHEN OLD.email <> NEW.email
    BEGIN
      UPDATE users SET email_verified_at = NULL WHERE id = NEW.id;
      DELETE FROM account_links WHERE user_id = NEW.id;
    END;
  `);
}

export function issueLink(db, send, user, purpose) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  db.transaction(() => {
    db.prepare("DELETE FROM account_links WHERE expires_at <= ?").run(now);
    db.prepare(`
      INSERT INTO account_links (token_hash, user_id, purpose, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, purpose) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at
    `).run(hashToken(token), user.id, purpose, now + TTL[purpose]);
  }).immediate();
  // Never log tokens, mail addresses or SMTP provider errors.
  return Promise.resolve().then(() => send({ recipient: user.email, purpose, token }))
    .catch(() => {
      console.warn("Account email could not be delivered.");
      throw new HttpError(503, "Email could not be sent. Please try again later.");
    });
}

function linkOwner(db, purpose, token, consume = false) {
  if (typeof token !== "string" || !/^[a-zA-Z0-9_-]{43}$/.test(token)) throw invalidLink();
  const row = db.prepare(`
    ${consume ? "DELETE" : "SELECT user_id"} FROM account_links
    WHERE token_hash = ? AND purpose = ? AND expires_at > ? ${consume ? "RETURNING user_id" : ""}
  `).get(hashToken(token), purpose, Date.now());
  if (!row) throw invalidLink();
  return row.user_id;
}

export function verifyEmail(db, token) {
  db.transaction(() => {
    const userId = linkOwner(db, "verify", token, true);
    db.prepare("UPDATE users SET email_verified_at = ? WHERE id = ?").run(Date.now(), userId);
  }).immediate();
}

function checkPassword(password) {
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(400, problem, { newPassword: problem });
}

function savePassword(db, userId, hash) {
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, userId);
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM account_links WHERE user_id = ? AND purpose = 'reset'").run(userId);
}

export async function resetPassword(db, { token, newPassword }, rounds) {
  checkPassword(newPassword);
  linkOwner(db, "reset", token);
  const hash = await hashPassword(newPassword, rounds);
  // Re-check inside the write lock after bcrypt. Only one concurrent redemption succeeds.
  db.transaction(() => savePassword(db, linkOwner(db, "reset", token, true), hash)).immediate();
}

export async function changePassword(db, userId, { currentPassword, newPassword }, rounds) {
  checkPassword(newPassword);
  const previous = db.prepare("SELECT password_hash FROM users WHERE id = ?").pluck().get(userId);
  if (typeof currentPassword !== "string" || Buffer.byteLength(currentPassword) > MAX_PASSWORD_BYTES ||
      !previous || !await bcrypt.compare(currentPassword, previous)) {
    throw new HttpError(400, "Your current password is incorrect.");
  }
  if (newPassword === currentPassword) throw new HttpError(400, "Choose a different password.");
  const hash = await hashPassword(newPassword, rounds);
  db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND password_hash = ?").get(userId, previous)) {
      throw new HttpError(409, "Your password has changed. Sign in again.");
    }
    savePassword(db, userId, hash);
  }).immediate();
}

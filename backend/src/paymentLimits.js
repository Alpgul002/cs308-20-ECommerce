import { HttpError } from "./errors.js";

const WINDOW = 15 * 60 * 1000;
const ACCOUNT_LIMIT = 5;
const NETWORK_LIMIT = 20;

export function addPaymentLimits(db) {
  db.exec(`
    CREATE TABLE payment_declines (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      network_key TEXT,
      attempted_at INTEGER NOT NULL
    );
    CREATE INDEX idx_declines_user ON payment_declines(user_id, attempted_at);
    CREATE INDEX idx_declines_network ON payment_declines(network_key, attempted_at);
    CREATE INDEX idx_declines_expiry ON payment_declines(attempted_at);
  `);
}

export function purgePaymentDeclines(db, now = Date.now()) {
  db.prepare("DELETE FROM payment_declines WHERE attempted_at <= ?").run(now - WINDOW);
}

// Called inside the checkout write transaction, after idempotency and cart checks.
export function limitedCharge(db, userId, networkKey, charge, now = Date.now()) {
  purgePaymentDeclines(db, now);
  const user = db.prepare(`
    SELECT count(*) AS n, min(attempted_at) AS first FROM payment_declines WHERE user_id = ?
  `).get(userId);
  const network = db.prepare(`
    SELECT count(*) AS n, min(attempted_at) AS first FROM payment_declines WHERE network_key = ?
  `).get(networkKey ?? null);
  if (user.n >= ACCOUNT_LIMIT || network.n >= NETWORK_LIMIT) {
    const first = Math.max(user.n >= ACCOUNT_LIMIT ? user.first : 0, network.n >= NETWORK_LIMIT ? network.first : 0);
    const retryAfter = Math.max(1, Math.ceil((first + WINDOW - now) / 1000));
    throw new HttpError(429, `Too many declined payments. Try again in ${Math.ceil(retryAfter / 60)} min.`,
      undefined, { code: "payment_rate_limited", retryAfter });
  }
  const result = charge();
  if (!result.approved) {
    db.prepare("INSERT INTO payment_declines (user_id, network_key, attempted_at) VALUES (?, ?, ?)")
      .run(userId, networkKey ?? null, now);
  }
  return result;
}

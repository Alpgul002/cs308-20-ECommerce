// The guest cookie and its database entry share a fixed lifetime.
export const GUEST_CART_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function addGuestCartExpiry(db) {
  db.exec(`
    ALTER TABLE carts ADD COLUMN guest_expires_at INTEGER;
    DELETE FROM carts WHERE guest_hash IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM cart_items WHERE cart_id = carts.id);
    CREATE INDEX idx_guest_cart_expiry ON carts(guest_expires_at) WHERE guest_hash IS NOT NULL;
  `);
  // Older carts have no creation date. Give existing cookies time to expire.
  db.prepare("UPDATE carts SET guest_expires_at = ? WHERE guest_hash IS NOT NULL")
    .run(Date.now() + GUEST_CART_TTL_MS);
}

export function purgeExpiredGuestCarts(db, now = Date.now()) {
  // cart_items references carts with ON DELETE CASCADE.
  return db.prepare("DELETE FROM carts WHERE guest_hash IS NOT NULL AND guest_expires_at <= ?")
    .run(now).changes;
}

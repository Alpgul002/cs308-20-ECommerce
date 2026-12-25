// The guest cookie and its database entry share a fixed lifetime.
export const GUEST_CART_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function purgeExpiredGuestCarts(db, now = Date.now()) {
  // cart_items references carts with ON DELETE CASCADE.
  return db.prepare("DELETE FROM carts WHERE guest_hash IS NOT NULL AND expires_at <= ?")
    .run(now).changes;
}

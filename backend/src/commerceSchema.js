export function addCommerceTables(db) {
  db.exec(`
    CREATE TABLE discounts (
      id INTEGER PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id),
      rate_bps INTEGER NOT NULL CHECK (rate_bps BETWEEN 1 AND 10000),
      starts_at TEXT NOT NULL CHECK (julianday(starts_at) IS NOT NULL),
      ends_at TEXT CHECK (ends_at IS NULL OR (julianday(ends_at) IS NOT NULL
        AND julianday(ends_at) > julianday(starts_at))),
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ) STRICT;
    CREATE INDEX idx_discounts_product ON discounts(product_id, starts_at);

    CREATE TABLE wishlist_items (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      PRIMARY KEY (user_id, product_id)
    ) STRICT;
    CREATE INDEX idx_wishlist_product ON wishlist_items(product_id, user_id);

    CREATE TABLE refunds (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL,
      product_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'refunded')),
      reason TEXT,
      requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      decided_by INTEGER REFERENCES users(id),
      decided_at TEXT,
      refunded_at TEXT,
      FOREIGN KEY (order_id, product_id) REFERENCES order_items(order_id, product_id),
      CHECK ((status = 'pending') = (decided_by IS NULL)),
      CHECK ((status = 'pending') = (decided_at IS NULL)),
      CHECK ((status = 'refunded') = (refunded_at IS NOT NULL))
    ) STRICT;
    CREATE INDEX idx_refunds_order_item ON refunds(order_id, product_id);
    CREATE INDEX idx_refunds_queue ON refunds(status, requested_at);

    CREATE TRIGGER refunds_check_purchase BEFORE INSERT ON refunds
    WHEN NOT EXISTS (
      SELECT 1 FROM orders o JOIN payments p ON p.order_id = o.id
      WHERE o.id = NEW.order_id AND o.status = 'delivered' AND p.status = 'completed'
        AND julianday(NEW.requested_at) - julianday(o.created_at) BETWEEN 0 AND 30
    )
    BEGIN
      SELECT RAISE(ABORT, 'Refund requires a paid, delivered purchase within 30 days');
    END;

    CREATE TRIGGER refunds_keep_purchase BEFORE UPDATE OF order_id, product_id, requested_at ON refunds
    WHEN NEW.order_id <> OLD.order_id OR NEW.product_id <> OLD.product_id OR NEW.requested_at <> OLD.requested_at
    BEGIN
      SELECT RAISE(ABORT, 'Cannot change a refund purchase or request time');
    END;
  `);

  // Pending requests reserve units too. Each line uses the price actually paid,
  // including any discount, even if the product has since been repriced.
  for (const operation of ["INSERT", "UPDATE"]) {
    db.exec(`
      CREATE TRIGGER refunds_check_line_${operation} AFTER ${operation} ON refunds
      WHEN NEW.status <> 'rejected'
      BEGIN
        SELECT RAISE(ABORT, 'Invalid refund quantity or amount')
        WHERE NOT EXISTS (
          SELECT 1 FROM order_items i
          WHERE i.order_id = NEW.order_id AND i.product_id = NEW.product_id
            AND NEW.amount_cents = i.unit_price_cents * NEW.quantity
            AND i.quantity >= (
              SELECT SUM(quantity) FROM refunds
              WHERE order_id = NEW.order_id AND product_id = NEW.product_id AND status <> 'rejected'
            )
        );
      END;
    `);
  }
}

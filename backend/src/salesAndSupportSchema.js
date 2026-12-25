// Migration 16: tables for the Sprint 4 and 5 features (PDF items 11, 13, 14 and 16).
// The rules a single row can show are CHECKs and unique indexes here. The rules that need
// other rows (30-day window, quantity bought) belong to the services that will write them;
// docs/ARCHITECTURE.md lists both.
export function createSalesAndSupportTables(db) {
  db.exec(`
    CREATE TABLE wishlist_items (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL REFERENCES products(id),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      PRIMARY KEY (user_id, product_id)
    );
    -- A new discount has to find everyone who wished for the product.
    CREATE INDEX idx_wishlist_items_product ON wishlist_items(product_id);

    -- products.price_cents stays the price customers pay. A discount lowers it and keeps the
    -- original here, so ending the discount can put it back.
    CREATE TABLE discounts (
      id INTEGER PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id),
      percent INTEGER NOT NULL CHECK (percent BETWEEN 1 AND 99),
      original_price_cents INTEGER NOT NULL CHECK (original_price_cents > 0),
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      ended_at TEXT
    );
    CREATE UNIQUE INDEX idx_discounts_active ON discounts(product_id) WHERE ended_at IS NULL;

    -- requested -> approved (waiting for the parcel) -> refunded, or requested -> rejected.
    -- The refund is quantity * order_items.unit_price_cents, the price actually paid.
    CREATE TABLE return_requests (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL,
      product_id TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      reason TEXT CHECK (reason IS NULL OR length(reason) BETWEEN 1 AND 500),
      status TEXT NOT NULL DEFAULT 'requested'
        CHECK (status IN ('requested', 'approved', 'rejected', 'refunded')),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      decided_by INTEGER REFERENCES users(id),
      decided_at TEXT,
      refunded_at TEXT,
      FOREIGN KEY (order_id, product_id) REFERENCES order_items(order_id, product_id),
      CHECK ((status = 'requested') = (decided_by IS NULL)),
      CHECK ((status = 'requested') = (decided_at IS NULL)),
      CHECK ((status = 'refunded') = (refunded_at IS NOT NULL))
    );
    CREATE INDEX idx_return_requests_item ON return_requests(order_id, product_id);
    CREATE UNIQUE INDEX idx_return_requests_open ON return_requests(order_id, product_id)
      WHERE status IN ('requested', 'approved');
    CREATE INDEX idx_return_requests_status ON return_requests(status);

    -- A chat belongs to an account or to a guest, whose cookie token is stored hashed as in carts.
    CREATE TABLE support_chats (
      id INTEGER PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      guest_hash TEXT,
      agent_id INTEGER REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'active', 'closed')),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      closed_at TEXT,
      CHECK ((user_id IS NULL) <> (guest_hash IS NULL)),
      CHECK (status <> 'waiting' OR agent_id IS NULL),
      CHECK (status <> 'active' OR agent_id IS NOT NULL),
      CHECK ((status = 'closed') = (closed_at IS NOT NULL))
    );
    CREATE UNIQUE INDEX idx_support_chats_open_user ON support_chats(user_id) WHERE status <> 'closed';
    CREATE UNIQUE INDEX idx_support_chats_open_guest ON support_chats(guest_hash) WHERE status <> 'closed';
    CREATE INDEX idx_support_chats_status ON support_chats(status, id);

    -- The body may be empty because a message can be just an attachment.
    CREATE TABLE support_messages (
      id INTEGER PRIMARY KEY,
      chat_id INTEGER NOT NULL REFERENCES support_chats(id) ON DELETE CASCADE,
      sender TEXT NOT NULL CHECK (sender IN ('customer', 'agent')),
      body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 4000),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE INDEX idx_support_messages_chat ON support_messages(chat_id, id);
    CREATE TABLE support_attachments (
      id INTEGER PRIMARY KEY,
      message_id INTEGER NOT NULL REFERENCES support_messages(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
      media_type TEXT NOT NULL,
      content BLOB NOT NULL CHECK (typeof(content) = 'blob' AND length(content) BETWEEN 1 AND 10485760)
    );
    CREATE INDEX idx_support_attachments_message ON support_attachments(message_id);
  `);
}

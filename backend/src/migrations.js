import { addProductRatings } from "./feedback.js";
import { createAddressTable } from "./addresses.js";
import { addAccountSecurity } from "./accountSecurity.js";
import { protectPrivateFields, verifyFieldKey } from "./privateFields.js";
import { addPaymentLimits } from "./paymentLimits.js";
import { addCommerceGuards } from "./commerceGuards.js";
import { addInvoiceEmailJobs } from "./invoiceEmailJobs.js";
import { addReviewModeration, addReviewRevision } from "./reviewSchema.js";
import { seedCatalog } from "./seed.js";
import { addDeliveryTimestamps } from "./deliveries.js";
import { addCheckoutColumns, addItemCost, addOrderCancellation } from "./orderSchema.js";
import { addInvoiceDetails } from "./invoiceDetails.js";
import { createSalesAndSupportTables } from "./salesAndSupportSchema.js";
import { addGuestCartExpiry, createShopTables } from "./shopSchema.js";
import { addSupportBot } from "./supportSchema.js";

function reconcileInvoiceAndAddressSchema(db) {
  // The standalone address branch used v10 for its address table. Upgrade both
  // histories by creating only the schema each database is missing.
  if (!db.pragma("table_info(orders)").some(({ name }) => name === "invoice_type")) {
    addInvoiceDetails(db);
  }
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'saved_addresses'").get()) {
    createAddressTable(db);
  }
}

// Schema history, tracked with SQLite's PRAGMA user_version.
// Rules: never edit a migration that is already merged. To change the schema,
// append a new entry with the next version number.
export const migrations = [
  {
    version: 1,
    name: "catalog",
    up(db) {
      // IF NOT EXISTS: databases created before migrations existed already have these tables.
      db.exec(`
        CREATE TABLE IF NOT EXISTS categories (
          slug TEXT PRIMARY KEY,
          name TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS products (
          id TEXT PRIMARY KEY,
          category_slug TEXT NOT NULL REFERENCES categories(slug),
          name TEXT NOT NULL,
          brand TEXT NOT NULL,
          model TEXT NOT NULL,
          serial_number TEXT NOT NULL,
          description TEXT NOT NULL,
          stock INTEGER NOT NULL CHECK(stock >= 0),
          price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
          warranty_months INTEGER NOT NULL,
          warranty_status TEXT NOT NULL,
          distributor TEXT NOT NULL,
          popularity INTEGER NOT NULL DEFAULT 0,
          image_key TEXT NOT NULL,
          accent TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_slug);
        CREATE INDEX IF NOT EXISTS idx_products_popularity ON products(popularity);
      `);
      if (db.prepare("SELECT COUNT(*) AS n FROM products").get().n === 0) seedCatalog(db);
    }
  },
  {
    version: 2,
    name: "users-and-sessions",
    up(db) {
      db.exec(`
        CREATE TABLE users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          tax_id TEXT,
          home_address TEXT,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'customer'
            CHECK (role IN ('customer', 'sales_manager', 'product_manager', 'support_agent')),
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          CHECK (role <> 'customer' OR (tax_id IS NOT NULL AND home_address IS NOT NULL))
        );
        -- Only a SHA-256 of the session token is stored, so a leaked database cannot be replayed.
        CREATE TABLE sessions (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          expires_at INTEGER NOT NULL
        );
        CREATE INDEX idx_sessions_user ON sessions(user_id);
        CREATE INDEX idx_sessions_expires ON sessions(expires_at);
      `);
    }
  },
  {
    version: 3,
    name: "product-cost-and-soft-delete",
    up(db) {
      // Removed products keep their row: orders, invoices and refunds must still resolve
      // them, and their IDs must never be handed out again (guest carts store product IDs).
      db.exec(`
        ALTER TABLE products ADD COLUMN cost_cents INTEGER CHECK (cost_cents IS NULL OR cost_cents >= 0);
        ALTER TABLE products ADD COLUMN deleted_at TEXT;
        UPDATE products SET cost_cents = price_cents / 2;
        CREATE UNIQUE INDEX idx_products_serial_active ON products(serial_number) WHERE deleted_at IS NULL;
      `);
    }
  },
  { version: 4, name: "carts-purchases-and-reviews", up: createShopTables },
  { version: 5, name: "checkout-orders-and-idempotency", up: addCheckoutColumns },
  { version: 6, name: "product-ratings", up: addProductRatings },
  { version: 7, name: "invoice-email-jobs", up: addInvoiceEmailJobs },
  { version: 8, name: "review-moderation", up: addReviewModeration },
  { version: 9, name: "delivery-status-timestamps", up: addDeliveryTimestamps },
  { version: 10, name: "invoice-billing-details", up: addInvoiceDetails },
  { version: 11, name: "review-revision", up: addReviewRevision },
  { version: 12, name: "saved-addresses-and-invoice-reconciliation", up: reconcileInvoiceAndAddressSchema },
  {
    version: 13,
    name: "order-items-by-product",
    up(db) {
      // Popularity counts the units sold of every listed product; the primary key starts with order_id.
      db.exec("CREATE INDEX idx_order_items_product ON order_items(product_id)");
    }
  },
  {
    version: 14,
    name: "order-cancellation-and-item-cost",
    up(db) {
      addOrderCancellation(db);
      addItemCost(db);
    }
  },
  { version: 15, name: "guest-cart-expiry", up: addGuestCartExpiry },
  { version: 16, name: "wishlist-discounts-returns-and-support", up: createSalesAndSupportTables },
  { version: 17, name: "order-return-and-chat-guards", up: addCommerceGuards },
  { version: 18, name: "support-bot", up: addSupportBot },
  { version: 19, name: "protect-private-fields", up: protectPrivateFields },
  { version: 20, name: "account-recovery-and-verification", up: addAccountSecurity },
  { version: 21, name: "payment-decline-limits", up: addPaymentLimits },
  {
    version: 22,
    name: "remove-legacy-field-remnants",
    up(db) {
      // VACUUM cannot run inside this transaction. Keep the cleanup pending until
      // both the database and WAL have been rebuilt, even after a restart.
      db.exec("ALTER TABLE field_key_check ADD COLUMN compacted_at INTEGER");
    }
  }
];

export function runMigrations(db, list = migrations) {
  const latest = Math.max(...list.map((migration) => migration.version));
  // IMMEDIATE takes the write lock first, so two processes cannot apply the same migration.
  db.transaction(() => {
    const current = db.pragma("user_version", { simple: true });
    if (current > latest) {
      throw new Error(`Database schema v${current} is newer than this code (v${latest}). ` +
        "Pull the latest code, or delete backend/data/store.sqlite to start fresh.");
    }
    if (current >= 19) verifyFieldKey(db);
    for (const migration of list) {
      if (migration.version <= current) continue;
      migration.up(db);
      db.pragma(`user_version = ${migration.version}`);
    }
  }).immediate();
}

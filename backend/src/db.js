import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { runMigrations } from "./migrations.js";
import { purgeExpiredGuestCarts } from "./guestCarts.js";

export function createDatabase(filename = process.env.DB_FILE || "./data/store.sqlite") {
  if (filename !== ":memory:") mkdirSync(dirname(resolve(filename)), { recursive: true });
  const db = new Database(filename);
  db.pragma("foreign_keys = ON");
  db.pragma("journal_mode = WAL");
  runMigrations(db);
  // Earlier versions could persist an empty bag on import or last-line removal.
  db.exec(`
    DELETE FROM carts WHERE guest_hash IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM cart_items WHERE cart_id = carts.id)
  `);
  purgeExpiredGuestCarts(db);
  return db;
}

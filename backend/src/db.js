import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { runMigrations } from "./migrations.js";
import { purgeExpiredGuestCarts } from "./guestCarts.js";

// Expanding old fields into ciphertext can leave fragments in page slack even
// with secure_delete. Rebuild once, including for stores already upgraded to v19–21.
function clearLegacyFragments(db) {
  if (db.memory || db.prepare("SELECT compacted_at FROM field_key_check WHERE id = 1").pluck().get() != null) return;
  db.exec("VACUUM");
  const [checkpoint] = db.pragma("wal_checkpoint(TRUNCATE)");
  if (checkpoint.busy) throw new Error("Close other database connections and restart to finish private data cleanup.");
  db.prepare("UPDATE field_key_check SET compacted_at = ? WHERE id = 1").run(Date.now());
}

export function createDatabase(filename = process.env.DB_FILE || "./data/store.sqlite") {
  if (filename !== ":memory:") mkdirSync(dirname(resolve(filename)), { recursive: true });
  const db = new Database(filename);
  try {
    db.pragma("foreign_keys = ON");
    db.pragma("secure_delete = ON");
    db.pragma("journal_mode = WAL");
    runMigrations(db);
    clearLegacyFragments(db);
  } catch (error) {
    db.close();
    throw error;
  }
  // Earlier versions could persist an empty bag on import or last-line removal.
  db.exec(`
    DELETE FROM carts WHERE guest_hash IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM cart_items WHERE cart_id = carts.id)
  `);
  purgeExpiredGuestCarts(db);
  return db;
}

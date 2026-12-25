import assert from "node:assert/strict";
import test from "node:test";
import Database from "better-sqlite3";
import { migrations, runMigrations } from "../src/migrations.js";

function upgradeShop(t) {
  const db = new Database(":memory:");
  t.after(() => db.close());
  db.pragma("foreign_keys = ON");
  runMigrations(db, migrations.filter(({ version }) => version <= 16));
  db.exec(`
    INSERT INTO users (id, name, email, password_hash, role, home_address, tax_id) VALUES
      (1, 'Buyer', 'buyer@example.test', 'h', 'customer', 'Home', '1234567890'),
      (2, 'Sales', 'sales@example.test', 'h', 'sales_manager', NULL, NULL),
      (3, 'Agent', 'agent@example.test', 'h', 'support_agent', NULL, NULL);
    INSERT INTO orders(id, user_id) VALUES (7, 1);
    INSERT INTO order_items(order_id, product_id, product_name, unit_price_cents, unit_cost_cents, quantity)
      VALUES (7, 'p-101', 'Headphones', 200, 90, 2);
    INSERT INTO wishlist_items(user_id, product_id) VALUES (1, 'p-101');
    INSERT INTO discounts(product_id, percent, original_price_cents, created_by) VALUES ('p-101', 20, 250, 2);
    INSERT INTO support_chats(id, guest_hash) VALUES (1, 'guest-hash');
    INSERT INTO support_chats(id, user_id) VALUES (2, 1);
  `);
  runMigrations(db);
  return db;
}

test("v16 wishlist and discount rows survive the upgrade, including uniqueness rules", (t) => {
  const db = upgradeShop(t);
  assert.equal(db.prepare("SELECT percent FROM discounts WHERE product_id = 'p-101'").pluck().get(), 20);
  assert.throws(() => db.exec("INSERT INTO wishlist_items(user_id, product_id) VALUES (1, 'p-101')"), /UNIQUE/);
  assert.throws(() => db.exec(`
    INSERT INTO discounts(product_id, percent, original_price_cents, created_by) VALUES ('p-101', 10, 200, 2)
  `), /UNIQUE/);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
});

test("return requests require payment and delivery within the purchase window", (t) => {
  const db = upgradeShop(t);
  const ask = db.prepare("INSERT INTO return_requests(order_id, product_id, quantity) VALUES (7, 'p-101', 1)");
  db.exec("UPDATE orders SET status = 'delivered'");
  assert.throws(() => ask.run(), /paid/);
  db.exec("INSERT INTO payments(order_id, amount_cents, status) VALUES (7, 400, 'completed')");
  db.exec("UPDATE orders SET created_at = datetime('now', '-31 days')");
  assert.throws(() => ask.run(), /30 days/);
  db.exec("UPDATE orders SET created_at = datetime('now', '-29 days')");
  ask.run();
  assert.throws(() => db.exec("UPDATE return_requests SET created_at = '2020-01-01'"), /request time/);
});

test("previous refunds count against the purchased quantity, rejected requests do not", (t) => {
  const db = upgradeShop(t);
  db.exec(`
    INSERT INTO payments(order_id, amount_cents, status) VALUES (7, 400, 'completed');
    UPDATE orders SET status = 'delivered';
  `);
  const ask = db.prepare("INSERT INTO return_requests(order_id, product_id, quantity) VALUES (7, 'p-101', ?)");
  assert.throws(() => ask.run(1.5), /return quantity/);
  ask.run(2);
  db.exec("UPDATE return_requests SET status = 'rejected', decided_by = 2, decided_at = CURRENT_TIMESTAMP");
  ask.run(1);
  db.exec(`
    UPDATE return_requests SET status = 'refunded', decided_by = 2, decided_at = CURRENT_TIMESTAMP,
      refunded_at = CURRENT_TIMESTAMP WHERE status = 'requested'
  `);
  assert.throws(() => ask.run(2), /return quantity/);
  ask.run(1);
  assert.throws(() => db.exec("UPDATE return_requests SET quantity = 2 WHERE status = 'requested'"), /return quantity/);
});

test("support chat allows guests before assignment and prevents messages after closing", (t) => {
  const db = upgradeShop(t);
  const send = db.prepare("INSERT INTO support_messages(chat_id, sender, body) VALUES (?, ?, 'Hello')");
  send.run(1, "customer");
  send.run(2, "customer");
  assert.throws(() => send.run(1, "agent"), /unassigned agent/);
  db.exec("UPDATE support_chats SET status = 'active', agent_id = 3 WHERE id = 1");
  send.run(1, "agent");
  db.exec("UPDATE support_chats SET status = 'closed', closed_at = CURRENT_TIMESTAMP WHERE id = 1");
  assert.throws(() => send.run(1, "agent"), /Closed conversation/);
  assert.throws(() => send.run(1, "customer"), /Closed conversation/);
});

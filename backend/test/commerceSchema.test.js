import assert from "node:assert/strict";
import test from "node:test";
import { createDatabase } from "../src/db.js";

function shop(t) {
  const db = createDatabase(":memory:");
  t.after(() => db.close());
  db.exec(`
    INSERT INTO users (id, name, email, password_hash, role, home_address, tax_id) VALUES
      (1, 'Buyer', 'buyer@example.test', 'h', 'customer', 'Home', '1234567890'),
      (2, 'Sales', 'sales@example.test', 'h', 'sales_manager', NULL, NULL),
      (3, 'Agent', 'agent@example.test', 'h', 'support_agent', NULL, NULL);
  `);
  return db;
}

test("discounts require a valid rate, product and date interval", (t) => {
  const db = shop(t);
  const add = db.prepare(`
    INSERT INTO discounts(product_id, rate_bps, starts_at, ends_at, created_by)
    VALUES (?, ?, '2026-12-01', ?, 2)
  `);
  add.run("p-101", 1250, "2026-12-31");
  assert.throws(() => add.run("p-101", 0, null), /CHECK/);
  assert.throws(() => add.run("p-101", 10001, null), /CHECK/);
  assert.throws(() => add.run("p-101", 1000, "2026-11-30"), /CHECK/);
  assert.throws(() => add.run("missing", 1000, null), /FOREIGN KEY/);
});

test("wishlist entries are unique per customer and removed with the account", (t) => {
  const db = shop(t);
  const add = db.prepare("INSERT INTO wishlist_items(user_id, product_id) VALUES (1, ?)");
  add.run("p-101");
  assert.throws(() => add.run("p-101"), /UNIQUE/);
  assert.throws(() => add.run("missing"), /FOREIGN KEY/);
  db.exec("DELETE FROM users WHERE id = 1");
  assert.equal(db.prepare("SELECT count(*) FROM wishlist_items").pluck().get(), 0);
});

test("refunds reserve only paid quantities at the original price and release rejected units", (t) => {
  const db = shop(t);
  db.exec(`
    INSERT INTO orders(id, user_id) VALUES (7, 1);
    INSERT INTO order_items(order_id, product_id, product_name, unit_price_cents, quantity)
      VALUES (7, 'p-101', 'Headphones', 200, 2);
    INSERT INTO payments(order_id, amount_cents, status) VALUES (7, 400, 'completed');
  `);
  const refund = db.prepare("INSERT INTO refunds(order_id, product_id, quantity, amount_cents) VALUES (7, ?, ?, ?)");
  assert.throws(() => refund.run("p-101", 1, 200), /delivered/);
  db.exec("UPDATE orders SET status = 'delivered'");
  assert.throws(() => refund.run("p-102", 1, 200), /refund quantity|FOREIGN KEY/);
  assert.throws(() => refund.run("p-101", 1, 12999), /refund quantity/);
  const first = refund.run("p-101", 1, 200).lastInsertRowid;
  assert.throws(() => refund.run("p-101", 2, 400), /refund quantity/);
  db.prepare("UPDATE refunds SET status = 'rejected', decided_by = 2, decided_at = CURRENT_TIMESTAMP WHERE id = ?").run(first);
  refund.run("p-101", 2, 400);
  assert.throws(() => db.exec("UPDATE refunds SET quantity = 3, amount_cents = 600 WHERE status = 'pending'"), /refund quantity/);
  db.exec("UPDATE orders SET created_at = datetime('now', '-31 days')");
  assert.throws(() => refund.run("p-101", 1, 200), /30 days/);
});

test("support chat accepts only the guest or customer and assigned agent, with attachments tied to messages", (t) => {
  const db = shop(t);
  db.exec(`
    INSERT INTO chat_conversations(id, guest_hash, agent_id) VALUES (1, 'guest-hash', 3);
    INSERT INTO chat_conversations(id, customer_id) VALUES (2, 1);
  `);
  assert.throws(() => db.exec("INSERT INTO chat_conversations(customer_id, guest_hash) VALUES (1, 'both')"), /CHECK/);
  const send = db.prepare("INSERT INTO chat_messages(conversation_id, sender_id, body) VALUES (?, ?, 'Hello')");
  const message = send.run(1, null).lastInsertRowid;
  send.run(1, 3);
  send.run(2, 1);
  assert.throws(() => send.run(2, null), /Invalid sender/);
  assert.throws(() => send.run(1, 1), /Invalid sender/);
  assert.throws(() => send.run(2, 3), /Invalid sender/);
  db.prepare(`
    INSERT INTO chat_attachments(message_id, file_name, media_type, size_bytes, storage_key)
    VALUES (?, 'item.jpg', 'image/jpeg', 400, 'file1')
  `).run(message);
  db.exec("UPDATE chat_conversations SET closed_at = CURRENT_TIMESTAMP WHERE id = 1");
  assert.throws(() => send.run(1, 3), /closed conversation/);
  db.exec("DELETE FROM chat_conversations WHERE id = 1");
  assert.equal(db.prepare("SELECT count(*) FROM chat_attachments").pluck().get(), 0);
  assert.equal(db.prepare("SELECT count(*) FROM chat_messages").pluck().get(), 1);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
});

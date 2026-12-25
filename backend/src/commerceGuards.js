// Migration 17 extends the existing order, return and support tables in place.
export function addCommerceGuards(db) {
  db.exec(`
    CREATE TRIGGER orders_guard_cancellation BEFORE UPDATE OF status ON orders
    WHEN OLD.status <> NEW.status AND (
      OLD.status = 'cancelled' OR (NEW.status = 'cancelled' AND OLD.status <> 'processing')
    )
    BEGIN
      SELECT RAISE(ABORT, 'Invalid cancellation transition');
    END;

    CREATE TRIGGER returns_check_purchase BEFORE INSERT ON return_requests
    WHEN NOT EXISTS (
      SELECT 1 FROM orders o JOIN payments p ON p.order_id = o.id
      WHERE o.id = NEW.order_id AND o.status = 'delivered' AND p.status = 'completed'
        AND julianday(NEW.created_at) - julianday(o.created_at) BETWEEN 0 AND 30
    )
    BEGIN
      SELECT RAISE(ABORT, 'Return requires a paid, delivered purchase within 30 days');
    END;

    CREATE TRIGGER returns_keep_purchase BEFORE UPDATE OF order_id, product_id, created_at ON return_requests
    WHEN NEW.order_id <> OLD.order_id OR NEW.product_id <> OLD.product_id OR NEW.created_at <> OLD.created_at
    BEGIN
      SELECT RAISE(ABORT, 'Cannot change the purchased line or request time');
    END;

    CREATE TRIGGER support_check_chat BEFORE INSERT ON support_messages
    WHEN EXISTS (
      SELECT 1 FROM support_chats WHERE id = NEW.chat_id
        AND (status = 'closed' OR (NEW.sender = 'agent' AND agent_id IS NULL))
    )
    BEGIN
      SELECT RAISE(ABORT, 'Closed conversation or unassigned agent');
    END;
  `);

  // The open-request index allows another request after a partial refund.
  // Previously refunded units still count against the quantity bought.
  for (const operation of ["INSERT", "UPDATE"]) {
    db.exec(`
      CREATE TRIGGER returns_check_quantity_${operation} AFTER ${operation} ON return_requests
      WHEN NEW.status <> 'rejected'
      BEGIN
        SELECT RAISE(ABORT, 'Invalid return quantity')
        WHERE typeof(NEW.quantity) <> 'integer' OR (
          SELECT SUM(quantity) FROM return_requests
          WHERE order_id = NEW.order_id AND product_id = NEW.product_id AND status <> 'rejected'
        ) > (
          SELECT quantity FROM order_items
          WHERE order_id = NEW.order_id AND product_id = NEW.product_id
        );
      END;
    `);
  }
}

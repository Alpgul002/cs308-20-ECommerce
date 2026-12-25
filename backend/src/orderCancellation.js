import { CANCELLED } from "./deliveryStatus.js";
import { HttpError } from "./errors.js";

const REFUSALS = {
  "in-transit": "This order has already shipped, so it can no longer be cancelled.",
  delivered: "This order was already delivered, so it can no longer be cancelled.",
  [CANCELLED]: "This order is already cancelled."
};

/**
 * PDF item 14: a customer may cancel an order only while it is processing. The units go back to
 * stock and the payment is marked refunded in the same step.
 *
 * IMMEDIATE takes the write lock before reading the status. If the product manager ships the
 * order at the same moment, one of the two wins and the other gets a 409.
 */
export function cancelOrder(db, { orderId, userId }) {
  db.transaction(() => {
    const order = db.prepare("SELECT status FROM orders WHERE id = ? AND user_id = ?").get(orderId, userId);
    if (!order) throw new HttpError(404, "Order not found.");
    if (order.status !== "processing") {
      throw new HttpError(409, REFUSALS[order.status], undefined, {
        code: "order_not_cancellable", currentStatus: order.status
      });
    }
    db.prepare(`
      UPDATE orders SET status = '${CANCELLED}', cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?
    `).run(orderId);
    // A removed product keeps its row, so its units are counted too.
    db.prepare(`
      UPDATE products SET stock = stock + i.quantity
      FROM order_items i WHERE i.order_id = ? AND i.product_id = products.id
    `).run(orderId);
    db.prepare("UPDATE payments SET status = 'refunded' WHERE order_id = ? AND status = 'completed'").run(orderId);
    // An invoice that has not left yet would bill a purchase that no longer exists.
    db.prepare("DELETE FROM invoice_email_jobs WHERE order_id = ? AND status IN ('pending', 'failed')").run(orderId);
  }).immediate();
}

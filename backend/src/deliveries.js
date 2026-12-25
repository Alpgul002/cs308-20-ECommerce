import { reveal } from "./privateFields.js";
import { HttpError } from "./errors.js";
import { CANCELLED, DELIVERY_STATUSES, nextStatus, timestampColumnFor, transitionProblem } from "./deliveryStatus.js";

// Migration 9: when the order left the warehouse and when it was delivered.
export function addDeliveryTimestamps(db) {
  db.exec(`
    ALTER TABLE orders ADD COLUMN in_transit_at TEXT;
    ALTER TABLE orders ADD COLUMN delivered_at TEXT;
  `);
}

// Only paid orders are deliveries. Fields follow the delivery list in PDF item 12:
// delivery ID, customer ID, products and quantities, total, address and whether it is done.
const DELIVERY_COLUMNS = `
  o.id, o.user_id AS customerId, COALESCE(o.customer_name, u.name) AS customerName, u.email AS customerEmail,
  o.delivery_address AS deliveryAddress, o.status, o.created_at AS createdAt,
  o.in_transit_at AS inTransitAt, o.delivered_at AS deliveredAt,
  COALESCE(o.total_cents,
    (SELECT SUM(unit_price_cents * quantity) FROM order_items WHERE order_id = o.id), 0) AS totalCents
`;
const PAID = "EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'completed')";

function toDelivery(db, row) {
  const items = db.prepare(`
    SELECT product_id AS productId, product_name AS name, quantity FROM order_items WHERE order_id = ? ORDER BY rowid
  `).all(row.id);
  return {
    deliveryId: row.id,
    orderId: row.id,
    customer: { id: row.customerId, name: row.customerName, email: row.customerEmail },
    deliveryAddress: reveal(db, "delivery_address", row.deliveryAddress),
    items,
    totalCents: row.totalCents,
    status: row.status,
    completed: row.status === "delivered",
    nextStatus: nextStatus(row.status),
    createdAt: row.createdAt,
    inTransitAt: row.inTransitAt,
    deliveredAt: row.deliveredAt
  };
}

// Open deliveries first (processing, then in transit), oldest first within each.
export function listDeliveries(db, { status } = {}) {
  const filter = status ? "AND o.status = ?" : "";
  return db.prepare(`
    SELECT ${DELIVERY_COLUMNS}
    FROM orders o JOIN users u ON u.id = o.user_id
    WHERE ${PAID} AND o.status <> '${CANCELLED}' ${filter}
    ORDER BY CASE o.status WHEN 'processing' THEN 0 WHEN 'in-transit' THEN 1 ELSE 2 END, o.created_at, o.id
  `).all(...(status ? [status] : [])).map((row) => toDelivery(db, row));
}

// A cancelled order is found too, so a manager with an old screen learns why it cannot move.
function findDelivery(db, orderId) {
  const row = db.prepare(`
    SELECT ${DELIVERY_COLUMNS} FROM orders o JOIN users u ON u.id = o.user_id
    WHERE o.id = ? AND (${PAID} OR o.status = '${CANCELLED}')
  `).get(orderId);
  return row ? toDelivery(db, row) : null;
}

// IMMEDIATE takes the write lock before reading, so the status check and the update happen
// as one step: two managers clicking at once are serialized, and the second gets a 409.
export function advanceDelivery(db, orderId, to) {
  return db.transaction(() => {
    const delivery = findDelivery(db, orderId);
    if (!delivery) throw new HttpError(404, "Delivery not found.");
    const problem = transitionProblem(delivery.status, to);
    if (problem) {
      throw new HttpError(409, `This order is ${delivery.status}; it can only move to ${delivery.nextStatus ?? "no further status"}.`,
        undefined, { code: "invalid_transition", reason: problem, currentStatus: delivery.status, allowedNext: delivery.nextStatus });
    }
    db.prepare(`
      UPDATE orders SET status = ?, ${timestampColumnFor(to)} = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?
    `).run(to, orderId);
    return findDelivery(db, orderId);
  }).immediate();
}

export function isKnownStatus(value) {
  return DELIVERY_STATUSES.includes(value);
}

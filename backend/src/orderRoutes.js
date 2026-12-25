import { Router } from "express";
import { ROLES } from "./auth.js";
import { HttpError } from "./errors.js";
import { invoiceForOrder } from "./invoice.js";
import { getInvoiceEmailJob, retryInvoiceEmail } from "./invoiceEmailJobs.js";
import { renderInvoicePdf } from "./invoicePdf.js";
import { requireAuth, requireRole } from "./middleware.js";
import { cancelOrder } from "./orderCancellation.js";
import { getOrder, listOrdersForUser } from "./orders.js";

// PDF items 11 and 12: product managers handle deliveries and sales managers invoices,
// so both may open any order. Support agents get customer context in a later sprint.
const STAFF_READERS = new Set([ROLES.PRODUCT_MANAGER, ROLES.SALES_MANAGER]);

export { invoiceNumber } from "./invoice.js";

export function createOrderRouter(db) {
  const router = Router();

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // A customer only ever sees their own orders. Someone else's order answers 404, not 403,
  // so order IDs cannot be probed for existence.
  function readableOrder(req) {
    const found = /^[1-9][0-9]{0,9}$/.test(req.params.id) ? getOrder(db, Number(req.params.id)) : null;
    const isOwner = found && found.userId === req.user.id;
    if (!isOwner && req.user.role === ROLES.CUSTOMER) throw new HttpError(404, "Order not found.");
    if (!isOwner && !STAFF_READERS.has(req.user.role)) throw new HttpError(403, "You do not have permission to do this.");
    if (!found) throw new HttpError(404, "Order not found.");
    return found.order;
  }

  router.get("/", requireRole(ROLES.CUSTOMER), (req, res) => {
    res.json({ orders: listOrdersForUser(db, req.user.id) });
  });

  router.get("/:id", requireAuth, (req, res) => {
    res.json({ order: readableOrder(req) });
  });

  // PDF item 14. The service decides whether the order may still be cancelled.
  router.post("/:id/cancel", requireRole(ROLES.CUSTOMER), (req, res) => {
    const { id } = readableOrder(req);
    cancelOrder(db, { orderId: id, userId: req.user.id });
    res.json({ order: getOrder(db, id).order });
  });

  function readableInvoice(req) {
    return invoiceForOrder(db, readableOrder(req));
  }

  router.get("/:id/invoice", requireAuth, (req, res) => {
    res.json({ invoice: readableInvoice(req) });
  });

  router.get("/:id/invoice.pdf", requireAuth, async (req, res) => {
    const invoice = readableInvoice(req);
    const pdf = await renderInvoicePdf(invoice);
    res.attachment(`${invoice.number}.pdf`).send(pdf);
  });

  router.get("/:id/invoice/email", requireAuth, (req, res) => {
    const invoice = readableInvoice(req);
    res.json({ delivery: getInvoiceEmailJob(db, invoice.orderId) });
  });

  router.post("/:id/invoice/email/retry", requireAuth, (req, res) => {
    const invoice = readableInvoice(req);
    res.status(202).json({ delivery: retryInvoiceEmail(db, invoice.orderId) });
  });

  return router;
}

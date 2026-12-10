import { Router } from "express";
import { ROLES } from "./auth.js";
import { advanceDelivery, isKnownStatus, listDeliveries } from "./deliveries.js";
import { HttpError } from "./errors.js";
import { requireRole } from "./middleware.js";

// PDF item 12: the product manager is also the delivery department.
export function createDeliveryRouter(db) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(requireRole(ROLES.PRODUCT_MANAGER));

  router.get("/", (req, res) => {
    const { status } = req.query;
    if (status !== undefined && !isKnownStatus(status)) {
      throw new HttpError(400, "status must be processing, in-transit or delivered.");
    }
    res.json({ deliveries: listDeliveries(db, { status }) });
  });

  router.patch("/:id", (req, res) => {
    const orderId = /^[1-9][0-9]{0,9}$/.test(req.params.id) ? Number(req.params.id) : null;
    if (!orderId) throw new HttpError(404, "Delivery not found.");
    const status = req.body?.status;
    if (!isKnownStatus(status)) {
      throw new HttpError(400, "Please choose a delivery status.", { status: "Choose in-transit or delivered." });
    }
    res.json({ delivery: advanceDelivery(db, orderId, status) });
  });

  return router;
}

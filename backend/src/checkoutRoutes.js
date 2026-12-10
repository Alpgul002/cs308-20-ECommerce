import { Router } from "express";
import { ROLES } from "./auth.js";
import { IDEMPOTENCY_KEY_PATTERN, findAttempt, placeOrder } from "./checkout.js";
import { validateCard } from "./bank.js";
import { HttpError } from "./errors.js";
import { invoiceDetailsFrom } from "./invoiceDetails.js";
import { requireRole } from "./middleware.js";
import { getOrder } from "./orders.js";

function deliveryAddressFor(req) {
  const given = req.body?.deliveryAddress;
  const { deliveryAddressId } = req.body ?? {};
  if (given !== undefined && typeof given !== "string") {
    throw new HttpError(400, "Please check the delivery address.", { deliveryAddress: "Enter a delivery address." });
  }
  if (deliveryAddressId !== undefined) {
    if (!Number.isSafeInteger(deliveryAddressId) || deliveryAddressId < 1) {
      throw new HttpError(400, "Select a saved delivery address.");
    }
    return given;
  }
  const address = (given ?? req.user.homeAddress ?? "").trim();
  if (address.length < 5 || (given !== undefined && address.length > 300)) {
    throw new HttpError(400, "Please check the delivery address.", { deliveryAddress: "Enter a delivery address." });
  }
  return address;
}

// PDF items 3 and 4: only a signed-in customer can pay, and the order starts as processing.
export function createCheckoutRouter(db, bank) {
  const router = Router();

  router.get("/attempts/:key", requireRole(ROLES.CUSTOMER), (req, res) => {
    res.set("Cache-Control", "no-store");
    const { key } = req.params;
    const attempt = IDEMPOTENCY_KEY_PATTERN.test(key) && findAttempt(db, req.user.id, key);
    if (!attempt) throw new HttpError(404, "No recorded payment attempt.");
    if (attempt.outcome === "declined") {
      return res.json({ outcome: "declined", reason: attempt.declineReason });
    }
    res.json({ outcome: "approved", order: getOrder(db, attempt.orderId).order });
  });

  router.post("/", requireRole(ROLES.CUSTOMER), (req, res) => {
    res.set("Cache-Control", "no-store");
    const idempotencyKey = req.get("Idempotency-Key");
    if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey ?? "")) {
      throw new HttpError(400, "Send a unique Idempotency-Key header (8-100 letters, digits, - or _) with each payment attempt.");
    }
    const expectedTotalCents = req.body?.expectedTotalCents;
    if (expectedTotalCents !== undefined && !Number.isSafeInteger(expectedTotalCents)) {
      throw new HttpError(400, "expectedTotalCents must be a whole number of cents.");
    }
    const deliveryAddress = deliveryAddressFor(req);
    // A saved address is read inside the order transaction, so "billing address same as
    // delivery" is filled in there (null here) instead of from the text sent by the client.
    const usesSavedAddress = req.body?.deliveryAddressId !== undefined;
    const invoice = invoiceDetailsFrom(req.body?.invoice, {
      accountName: req.user.name, deliveryAddress: usesSavedAddress ? null : deliveryAddress
    });
    const card = validateCard(req.body?.payment);

    let result;
    try {
      result = placeOrder(db, {
        userId: req.user.id,
        idempotencyKey,
        customerName: req.user.name,
        deliveryAddress,
        deliveryAddressId: req.body?.deliveryAddressId,
        invoice,
        expectedTotalCents,
        charge: ({ amountCents }) => bank.charge({ amountCents, card })
      });
    } catch (error) {
      if (error instanceof HttpError) throw error;
      // Everything was rolled back, so nothing was bought and the same key can be retried.
      console.error(error);
      throw new HttpError(503, "The payment could not be completed. You have not been charged; please try again.");
    }

    if (result.outcome === "declined") {
      throw new HttpError(402, `Payment declined: ${result.declineReason}.`, undefined, {
        code: "payment_declined", replayed: result.replayed
      });
    }
    const { order } = getOrder(db, result.orderId);
    res.status(result.replayed ? 200 : 201).json({ order, replayed: result.replayed });
  });

  return router;
}

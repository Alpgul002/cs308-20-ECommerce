import { Router } from "express";
import { addAddress, deleteAddress, listAddresses, updateAddress } from "./addresses.js";
import { ROLES } from "./auth.js";
import { HttpError } from "./errors.js";
import { requireRole } from "./middleware.js";

function addressId(value) {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id < 1) {
    throw new HttpError(404, "Saved address not found.");
  }
  return id;
}

export function createAddressRouter(db) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  }, requireRole(ROLES.CUSTOMER));

  router.get("/", (req, res) => {
    res.json({ addresses: listAddresses(db, req.user.id) });
  });
  router.post("/", (req, res) => {
    res.status(201).json({ address: addAddress(db, req.user.id, req.body) });
  });
  router.put("/:id", (req, res) => {
    res.json({ address: updateAddress(db, req.user.id, addressId(req.params.id), req.body) });
  });
  router.delete("/:id", (req, res) => {
    deleteAddress(db, req.user.id, addressId(req.params.id));
    res.json({ ok: true });
  });
  return router;
}

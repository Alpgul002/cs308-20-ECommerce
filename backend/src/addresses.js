import { addressErrors, normalizeAddress } from "../../shared/address.mjs";
import { addressFields, reveal, seal } from "./privateFields.js";
import { HttpError } from "./errors.js";

const ADDRESS_COLUMNS = "id, " + addressFields.join(", ");
const names = { full_name: "fullName", address_line: "addressLine" };

function addressValues(db, address) {
  return addressFields.map((field) => seal(db, field, address[names[field] ?? field]));
}

export function createAddressTable(db) {
  db.exec(`
    CREATE TABLE saved_addresses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      province TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      neighborhood TEXT NOT NULL DEFAULT '',
      address_line TEXT NOT NULL
    );
    CREATE INDEX idx_saved_addresses_user ON saved_addresses(user_id, id);
    INSERT INTO saved_addresses (user_id, title, full_name, address_line)
      SELECT id, 'Home', name, trim(home_address)
      FROM users
      WHERE role = 'customer' AND length(trim(home_address)) >= 5;
  `);
}

export function streetAddress(address) {
  if (!address.province) return address.addressLine;
  return `${address.addressLine}\n${address.neighborhood}, ${address.district} / ${address.province}`;
}

function addressView(db, saved) {
  const row = { id: saved.id };
  for (const field of addressFields) row[names[field] ?? field] = reveal(db, field, saved[field]);
  return {
    ...row,
    deliveryAddress: row.phone ? `${row.fullName} · ${row.phone}\n${streetAddress(row)}` : streetAddress(row)
  };
}

export function listAddresses(db, userId) {
  const rows = db.prepare(`SELECT ${ADDRESS_COLUMNS} FROM saved_addresses WHERE user_id = ? ORDER BY id`).all(userId);
  return rows.map((row) => addressView(db, row));
}

export function getAddress(db, userId, id) {
  const row = db.prepare(`SELECT ${ADDRESS_COLUMNS} FROM saved_addresses WHERE user_id = ? AND id = ?`).get(userId, id);
  return row ? addressView(db, row) : null;
}

export function legacyAddress(fullName, addressLine) {
  return normalizeAddress({ title: "Home", fullName, addressLine });
}

export function insertAddress(db, userId, address) {
  const { lastInsertRowid } = db.prepare(`
    INSERT INTO saved_addresses (user_id, title, full_name, phone, province, district, neighborhood, address_line)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, ...addressValues(db, address));
  return getAddress(db, userId, lastInsertRowid);
}

function validatedAddress(input) {
  const address = normalizeAddress(input);
  const fields = addressErrors(address);
  if (Object.keys(fields).length) throw new HttpError(400, "Please check the address fields.", fields);
  return address;
}

// Older API clients still fall back to users.home_address during checkout.
function syncHomeAddress(db, userId) {
  const first = db.prepare(`SELECT ${ADDRESS_COLUMNS} FROM saved_addresses WHERE user_id = ? ORDER BY id LIMIT 1`).get(userId);
  db.prepare("UPDATE users SET home_address = ? WHERE id = ?").run(
    seal(db, "home_address", first ? streetAddress(addressView(db, first)) : ""), userId);
}

export function addAddress(db, userId, input) {
  const address = validatedAddress(input);
  return db.transaction(() => {
    const saved = insertAddress(db, userId, address);
    syncHomeAddress(db, userId);
    return saved;
  }).immediate();
}

export function updateAddress(db, userId, id, input) {
  const address = validatedAddress(input);
  return db.transaction(() => {
    const { changes } = db.prepare(`
      UPDATE saved_addresses
      SET title = ?, full_name = ?, phone = ?, province = ?, district = ?, neighborhood = ?, address_line = ?
      WHERE user_id = ? AND id = ?
    `).run(...addressValues(db, address), userId, id);
    if (!changes) throw new HttpError(404, "Saved address not found.");
    syncHomeAddress(db, userId);
    return getAddress(db, userId, id);
  }).immediate();
}

export function deleteAddress(db, userId, id) {
  db.transaction(() => {
    const { changes } = db.prepare("DELETE FROM saved_addresses WHERE user_id = ? AND id = ?").run(userId, id);
    if (!changes) throw new HttpError(404, "Saved address not found.");
    syncHomeAddress(db, userId);
  }).immediate();
}

import { ROLES } from "./auth.js";
import { getProduct } from "./catalog.js";
import { HttpError } from "./errors.js";

// Must match the icons in frontend/src/ProductArt.jsx and the .art--* classes in styles.css.
// products.test.js fails if these lists drift apart.
export const IMAGE_KEYS = Object.freeze([
  "headphones", "speaker", "earbuds", "laptop", "keyboard", "mouse", "watch", "tablet", "camera"
]);
export const ACCENTS = Object.freeze(["violet", "orange", "mint", "blue", "rose", "sand"]);

const TEXT_LIMITS = {
  name: 120, brand: 60, model: 60, serialNumber: 60, description: 2000, warrantyStatus: 40, distributor: 120
};
const NUMBER_RANGES = {
  stock: [0, 1_000_000], priceCents: [1, 100_000_000], warrantyMonths: [0, 120], costCents: [0, 100_000_000]
};
const CHOICES = { imageKey: IMAGE_KEYS, accent: ACCENTS };
const MAX_STOCK = NUMBER_RANGES.stock[1];
const MAX_PRODUCT_NUMBER = 999; // Frontend and cart validation both require the p-NNN format.

// The columns an update may write. stock is missing on purpose: see validateProductChanges.
const COLUMNS = {
  name: "name", brand: "brand", model: "model", serialNumber: "serial_number", description: "description",
  warrantyMonths: "warranty_months", warrantyStatus: "warranty_status", distributor: "distributor",
  categorySlug: "category_slug", imageKey: "image_key", accent: "accent",
  costCents: "cost_cents", priceCents: "price_cents"
};
const CREATE_FIELDS = [
  ...Object.keys(TEXT_LIMITS), ...Object.keys(NUMBER_RANGES), "categorySlug", ...Object.keys(CHOICES)
];

function isWholeNumberInRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

// Adding and editing a product share these rules. Returns the clean value and what is wrong with it.
function checkField(db, field, raw) {
  if (Object.hasOwn(TEXT_LIMITS, field)) {
    const max = TEXT_LIMITS[field];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (!value) return { value, problem: `${field} is required.` };
    return { value, problem: value.length > max ? `${field} must be at most ${max} characters.` : null };
  }
  if (Object.hasOwn(NUMBER_RANGES, field)) {
    const [min, max] = NUMBER_RANGES[field];
    const valid = isWholeNumberInRange(raw, min, max);
    return { value: raw, problem: valid ? null : `${field} must be a whole number from ${min} to ${max}.` };
  }
  if (field === "categorySlug") {
    const exists = typeof raw === "string" && db.prepare("SELECT 1 FROM categories WHERE slug = ?").get(raw);
    return { value: raw, problem: exists ? null : "Choose an existing category." };
  }
  const valid = CHOICES[field].includes(raw);
  return { value: raw, problem: valid ? null : `${field} must be one of: ${CHOICES[field].join(", ")}.` };
}

function failIfInvalid(fields) {
  if (Object.keys(fields).length) throw new HttpError(400, "Please check the highlighted fields.", fields);
}

// Reads only known fields, so id, popularity and deleted_at cannot be set by the client.
export function validateProductInput(db, body) {
  // PDF item 11: the cost defaults to 50% of the sale price unless the manager gives one.
  const defaults = {
    costCents: Math.floor(body?.priceCents / 2), imageKey: IMAGE_KEYS[0], accent: ACCENTS[0]
  };
  const input = {};
  const fields = {};
  for (const field of CREATE_FIELDS) {
    const { value, problem } = checkField(db, field, body?.[field] ?? defaults[field]);
    input[field] = value;
    if (problem) fields[field] = problem;
  }
  // Without a valid price the default cost means nothing, so report the price alone.
  if (fields.priceCents) delete fields.costCents;
  failIfInvalid(fields);
  return input;
}

// PDF items 11 and 12: the sales manager sets the price; the product manager has the rest.
function editorOf(field) {
  if (field === "priceCents") return ROLES.SALES_MANAGER;
  return field === "stockChange" || Object.hasOwn(COLUMNS, field) ? ROLES.PRODUCT_MANAGER : null;
}

/**
 * Checks the fields of a partial update. Only fields that were sent are changed.
 * Stock is sent as stockChange, the number of units to add or remove: customers keep buying
 * while a manager has the page open, and an absolute number would undo those sales.
 */
export function validateProductChanges(db, body, role) {
  if (!body || typeof body !== "object" || Array.isArray(body) || !Object.keys(body).length) {
    throw new HttpError(400, "Send at least one product field to change.");
  }
  const changes = {};
  const fields = {};
  const forbidden = [];
  for (const [field, raw] of Object.entries(body)) {
    const editor = editorOf(field);
    if (field === "stock") {
      fields.stock = "Send stockChange, the number of units to add or remove.";
    } else if (!editor) {
      fields[field] = "This field cannot be changed.";
    } else if (editor !== role) {
      forbidden.push(field);
    } else if (field === "stockChange") {
      changes.stockChange = raw;
      if (raw === 0 || !isWholeNumberInRange(raw, -MAX_STOCK, MAX_STOCK)) {
        fields.stockChange = `stockChange must be a whole number from -${MAX_STOCK} to ${MAX_STOCK}, except 0.`;
      }
    } else {
      const { value, problem } = checkField(db, field, raw);
      changes[field] = value;
      if (problem) fields[field] = problem;
    }
  }
  if (forbidden.length) {
    const editor = role === ROLES.SALES_MANAGER ? "product" : "sales";
    throw new HttpError(403, `Only the ${editor} manager can change: ${forbidden.join(", ")}.`);
  }
  failIfInvalid(fields);
  return changes;
}

function duplicateSerialOr(error) {
  if (error.code !== "SQLITE_CONSTRAINT_UNIQUE") return error;
  return new HttpError(409, "A product with this serial number already exists.", {
    serialNumber: "A product with this serial number already exists."
  });
}

// Removed products keep their row, so MAX() can never hand a used ID out again.
function nextProductId(db) {
  const { highest } = db.prepare("SELECT MAX(CAST(SUBSTR(id, 3) AS INTEGER)) AS highest FROM products").get();
  const next = (highest ?? 100) + 1;
  if (next > MAX_PRODUCT_NUMBER) throw new HttpError(409, "No product IDs are left.");
  return `p-${next}`;
}

export function createProduct(db, input) {
  try {
    // IMMEDIATE holds the write lock from reading the highest ID until the insert.
    const id = db.transaction(() => {
      const newId = nextProductId(db);
      db.prepare(`
        INSERT INTO products (id, category_slug, name, brand, model, serial_number, description, stock,
          price_cents, cost_cents, warranty_months, warranty_status, distributor, image_key, accent)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(newId, input.categorySlug, input.name, input.brand, input.model, input.serialNumber,
        input.description, input.stock, input.priceCents, input.costCents, input.warrantyMonths,
        input.warrantyStatus, input.distributor, input.imageKey, input.accent);
      return newId;
    }).immediate();
    // The public catalog never exposes cost, so it is added only for the manager who set it.
    return { ...getProduct(db, id), costCents: input.costCents };
  } catch (error) {
    throw duplicateSerialOr(error);
  }
}

// Returns null when the product does not exist. Only the changed columns are written, so a price
// change and a description change at the same time both survive.
export function updateProduct(db, id, { stockChange = 0, ...changes }) {
  try {
    // IMMEDIATE holds the write lock from reading the stock until the update.
    return db.transaction(() => {
      const row = db.prepare("SELECT stock FROM products WHERE id = ? AND deleted_at IS NULL").get(id);
      if (!row) return null;
      const stock = row.stock + stockChange;
      if (stock < 0) {
        throw new HttpError(409, `Only ${row.stock} in stock, so ${-stockChange} cannot be removed.`, undefined, {
          code: "insufficient_stock", stock: row.stock
        });
      }
      if (stock > MAX_STOCK) failIfInvalid({ stockChange: `Stock can be at most ${MAX_STOCK}.` });
      const names = Object.keys(changes);
      const assignments = ["stock = ?", ...names.map((name) => `${COLUMNS[name]} = ?`)];
      db.prepare(`UPDATE products SET ${assignments.join(", ")} WHERE id = ?`)
        .run(stock, ...names.map((name) => changes[name]), id);
      const { costCents } = db.prepare("SELECT cost_cents AS costCents FROM products WHERE id = ?").get(id);
      return { ...getProduct(db, id), costCents };
    }).immediate();
  } catch (error) {
    throw duplicateSerialOr(error);
  }
}

// Returns false when there is nothing to remove, which also makes concurrent removals safe.
export function removeProduct(db, id) {
  const { changes } = db.prepare(`
    UPDATE products SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? AND deleted_at IS NULL
  `).run(id);
  return changes === 1;
}

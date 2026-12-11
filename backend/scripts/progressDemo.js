// Rehearsal fixtures only; normal catalog seeds and existing stores are unchanged.
export const DEMO_PRODUCTS = Object.freeze([
  { letter: "A", id: "p-109", name: "Mirrorless Camera", stock: 0 },
  { letter: "B", id: "p-105", name: "Mechanical Keyboard", stock: 1 },
  { letter: "C", id: "p-102", name: "Pocket Speaker", stock: 34, search: "water resistance" }
]);

export function prepareProgressDemo(db) {
  db.transaction(() => {
    for (const table of ["users", "carts", "orders"]) {
      if (db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count) {
        throw new Error("Progress demo fixtures require a fresh database.");
      }
    }
    for (const product of DEMO_PRODUCTS) {
      if (db.prepare("UPDATE products SET stock=? WHERE id=?").run(product.stock, product.id).changes !== 1) {
        throw new Error(`Missing demo product: ${product.id}`);
      }
    }
  })();
}

export function rehearsalOptions(env) {
  if (env.NODE_ENV === "production") throw new Error("The rehearsal cannot run in production.");
  const port = Number(env.DEMO_PORT || 5173);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("DEMO_PORT must be between 1024 and 65535.");
  const mailMode = env.DEMO_MAIL_MODE || "local";
  if (!["local", "external"].includes(mailMode)) throw new Error("DEMO_MAIL_MODE must be local or external.");
  if (mailMode === "external" && (!env.SMTP_HOST?.trim() || !env.SMTP_FROM?.trim())) {
    throw new Error("External email requires SMTP_HOST and SMTP_FROM in .env.demo.");
  }
  return { port, mailMode };
}

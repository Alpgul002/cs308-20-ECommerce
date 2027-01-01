import { fetchJson } from "./api.js";

// Unconfirmed proposal. Enable only after both Product Manager routes are deployed.
// POST /api/categories { name } -> 201 { category: { slug, name, productCount } }
// DELETE /api/categories/:slug -> 200 { removed: true }. Both return 409 on conflict.
// Server must enforce unique names and reject referenced categories atomically,
// including historical references not counted by GET /api/categories.
export const categoryWritesEnabled = false;

export async function changeCategory({ name, slug }, signal) {
  if (slug) {
    const result = await fetchJson(`/api/categories/${encodeURIComponent(slug)}`, { method: "DELETE", signal });
    if (result.removed !== true) throw new Error("Removal not confirmed");
  } else {
    const result = await fetchJson("/api/categories", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }), signal
    });
    if (!result.category?.slug) throw new Error("Creation not confirmed");
  }
}

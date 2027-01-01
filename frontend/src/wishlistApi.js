import { fetchJson } from "./api.js";

// Proposed contract only. Keep disabled until the backend implements docs/WISHLIST_API.md.
export const wishlistEnabled = false;

export async function requestWishlist(userId, signal, change) {
  const path = change ? `/api/wishlist/items/${encodeURIComponent(change.id)}` : "/api/wishlist";
  const method = change ? (change.saved ? "DELETE" : "PUT") : "GET";
  const data = await fetchJson(path, { method, signal });
  if (data.userId !== userId) throw Object.assign(new Error("Account changed"), { status: 403 });
  if (!Array.isArray(data.products) || !Array.isArray(data.unavailableIds)) {
    throw new Error("Invalid wishlist response");
  }
  return data;
}

# SCRUM-74 customer wishlist — proposed, unconfirmed

These routes do not exist on main at f584ac2. Keep `wishlistEnabled` in
`frontend/src/wishlistApi.js` false until the backend contract is agreed,
implemented and tested end to end. Only automated tests simulate this API.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | /api/wishlist | Read the current customer's saved products |
| PUT | /api/wishlist/items/:productId | Save an active product, including one with zero stock |
| DELETE | /api/wishlist/items/:productId | Remove a saved product, including a retired one |

Use the store session cookie. Derive ownership exclusively from the authenticated
session. No user ID parameter or request body. Mutations should be idempotent
and enforce the same origin protections as the bag. Use the existing
wishlist_items key (user_id, product_id) for persistence.

All successful responses should return HTTP 200, Cache-Control: no-store and a
complete snapshot after the operation. The proposed JSON fields are

- `userId` — same type and value as GET /api/auth/me's user.id, used to reject stale responses.
- `products` — array of current, active catalog products in the GET /api/products
  representation, including artwork, priceCents, stock and categoryName.
- `unavailableIds` — array of saved, retired product IDs that can still be removed.
  Do not include them in products. An empty wishlist has two empty arrays.

Reject missing/expired sessions with 401, non-customers with 403 and attempts
to save unknown or retired products with 404. Return the standard JSON error
body. On ambiguous failures the client reloads the list before another write.
No wishlist data is persisted in browser storage. Discount alerts are out of scope.

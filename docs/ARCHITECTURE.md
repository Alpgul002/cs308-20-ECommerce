# Architecture & decisions

## Request path

```text
Browser (React / Vite :5173)
    |
    |  GET /api/products , /api/categories
    |  POST /api/cart/validate
    v
Vite development proxy
    |
    v
Node.js / Express API (:4000)
    |
    v
SQLite database (backend/data/store.sqlite)
```

The frontend always loads the catalog from the API; UI filters are applied to the
loaded catalog for instant interaction. The API independently exposes server-side
category/search/sort endpoints for other clients and future pagination. Do not treat
browser calculations as authoritative checkout totals.

## Data model

Schema changes go through versioned migrations in `backend/src/migrations.js`.

- `categories(slug PK, name)`
- `products(id PK, category_slug FK, name, brand, model, serial_number, description,
   stock, price_cents, cost_cents, warranty_months, warranty_status, distributor, popularity,
   image_key, accent, deleted_at)`
- `users(id PK, name, email UNIQUE, tax_id, home_address, password_hash, role, email_verified_at, created_at)`
- `sessions(token_hash PK, user_id FK, created_at, expires_at)`
- `carts(id PK, user_id FK or guest_hash, expires_at)` stores guest carts for the 30-day
  lifetime of the cookie. Reads and sign-in check expiry immediately. Removing the
  last line deletes a guest cart. Database startup removes abandoned empty carts.
  Expired rows and their lines are purged on startup, hourly in the API server and
  when creating a guest cart. Account carts have no guest expiry.
- `orders(..., status, cancelled_at)`: `processing`, `in-transit`, `delivered` or `cancelled`.
- `order_items(order_id, product_id, product_name, unit_price_cents, unit_cost_cents, quantity)`:
  price and cost are copied at the time of sale. Use
  `(unit_price_cents - unit_cost_cents) * quantity` for the line margin.
  Migration 14 backfills earlier sales once using the catalog cost at upgrade
  time, or half the recorded price if the cost is missing. Those values are
  estimates if costs changed before migration. Costs stay internal.

### Tables waiting for their features

Migration 16 created these tables. Migration 17 adds checks for cancellations,
return quantities and eligibility, and support message state. The API still
needs to authorize the actors and handle the workflows below. The support tables
are in use; see [Support chat](#support-chat).

| Table | Enforced by the database | Left to the service |
| --- | --- | --- |
| `wishlist_items` | A product is on a customer's list once | |
| `discounts` | 1–99 percent, one active discount per product | Set `products.price_cents` when it starts and restore `original_price_cents` when it ends. Refuse a price change through `PATCH /api/products/:id` while a discount is active |
| `return_requests` | Paid and delivered purchase within 30 days, one open request per item, cumulative quantity limited to units purchased excluding rejected requests, decision history | Issue the refund using the original unit price and restock returned units |

Cancelling an order (`orderCancellation.js`) checks in one transaction that it is still
`processing`, sets `status` and `cancelled_at`, puts the units back in stock, marks the payment
`refunded` and drops an invoice email that has not been sent. If the product manager ships the
order at the same moment, one of the two succeeds and the other gets a 409.
The database allows cancellation only from `processing` and prevents reopening.
Cancelled orders stay in history and are excluded from delivery, units sold and feedback eligibility.

Removing a product sets `deleted_at` and keeps the row, so orders and refunds can still
resolve it and its ID is never reused.

`price_cents` is an integer, never a floating-point money value. Stock is
constrained nonnegative. Seed data is fake demo content; serial numbers are
demo *model identifiers*, not one serial per physical unit.

`POST /api/cart/validate` checks product IDs, unique line items, integer quantities
(1–20), prices, and stock. It DOES NOT reserve stock, process cards, or place orders.

### Support chat

Migration 18 added the bot to the support tables. A chat moves `bot → waiting → active → closed`.

- **Bot** (`supportBot.js`): fixed rules over the shop's own data, with no outside service. It
  answers only while the chat is in `bot`. The first matching rule wins. A signed-in customer
  only gets answers about their own orders.
- **Who can read a chat:** its owner (the account, or the guest whose cookie hash it stores) and
  the agent who claimed it. An agent sees customer details only while the chat is open.
- **Signing in** moves the guest's chat to the account inside the sign-in transaction. If the
  account already has an open chat, the one that got further stays open.
- **Live updates:** Server-Sent Events that only say "changed"; the page then reads the chat
  through the normal routes. The events live in the API process, so several API processes would
  need a shared channel.
- **Files:** stored in SQLite, up to 10 MB each and 20 per chat. The type comes from the file's
  first bytes, never from its name. PDFs are always downloaded.

## Authentication and authorization

- Migration 19 uses SCRUM-58 AES-256-GCM with fresh nonces and column names as
  authenticated data for account tax IDs and addresses, all saved-address fields,
  order delivery and billing addresses, billing tax offices and billing tax IDs.
  The old numeric tax column is cleared and `billing_tax_id_encrypted` holds the
  encrypted invoice value. The API checks a stored encrypted proof on startup.
  Keys are configured separately from SQLite. Existing authorization rules still
  control access to addresses and invoices. The delivered PDF contains the billing details.
- Migration 20 adds email verification and `account_links`. Only hashes of 32-byte
  random link tokens persist. Reissue replaces the old link for that account and
  purpose. Verification expires after 24 hours and recovery after 15 minutes.
  A POST consumes the token under a write lock. Opening a link alone leaves it valid.
  Reset and change revoke all sessions and outstanding reset links.
- New passwords require at least 15 characters, reject predictable patterns and stay
  within the bcrypt limit of 72 UTF-8 bytes. Existing passwords can still be used
  to sign in. Passwords are hashed with bcrypt at 12 rounds.
- Migration 21 stores declined attempts by account, hashed network key and time.
  A rolling 15-minute window blocks a new charge after 5 declines per account or
  20 per network key. HTTP 429 includes `Retry-After`. An idempotent replay returns its
  previous outcome before checking the limit. Only actual declines consume the quota.
  Expired counters are removed at startup, hourly and before the next charge.
- Migration 22 marks on-disk databases for a one-time VACUUM and WAL truncation
  outside the migration transaction. This covers stores upgraded by versions 19–21.
  Only a successful checkpoint sets `field_key_check.compacted_at`.
- A session is a random 32-byte token in an HttpOnly, SameSite=Lax cookie (Secure in
  production). The `sessions` table stores only its SHA-256, and it expires after 7 days.
- `requireRole` checks the role server-side on each request, reading the user fresh from the
  database. Public sign-up only creates customers and ignores any role in the request.
- Login gives one message for a wrong password and an unknown email, runs bcrypt in both
  cases and rate limits failures per IP and email, and per IP across all emails (BUG-08).
- A state-changing request that carries a session cookie must come from an origin in
  `CORS_ORIGIN`.

## Future architecture / constraints from specification

### Authentication and authorization
- Migrate guest cart into the signed-in cart without losing products.

### Checkout and concurrency
- Order creation requires authentication.
- Use atomic stock updates within a DB transaction. Conditional updates must
  verify `stock >= quantity` to prevent overselling across concurrent requests.
- Snapshot unit sale price on each order item; never use today's price to issue
  historical refunds or invoices.
- Use a **mock payment service**: do not store actual credit card numbers or CVVs.
  For any future real integration, use payment tokenization with a compliant provider.
- Create order + delivery tasks; status: processing -> in-transit -> delivered.
- Only processing orders may be cancelled. Only delivered orders may be returned
  subject to the 30-day purchase window; the sales manager approves refunds.

### Roles and workflows
- Ratings/comments require a delivered purchase. Publish rating immediately;
  moderate comment through product-manager approval.
- Product managers: categories, products, inventory, shipping status, moderation.
- Sales managers: price/discounts, wishlist notifications, invoices, reports.
- Support agents: real-time chat for guests/authenticated users, with attachments
  and authenticated-order context.
- Implement your own managerial UI (not an out-of-the-box Django admin screen).
- Generate an invoice for confirmed purchases; display it and email a PDF.
- Test security, input validation, inventory concurrency, and role boundaries.

### Scaling decision
SQLite makes the first increment runnable without Docker or an external database.
The assignment requires concurrency; before simultaneous production-like demo tests,
evaluate moving this schema to PostgreSQL, also suggested by the course. Database
writes must stay transactional either way.

## Known omissions and demo scope

Not built yet: wish lists, discounts and reports (**11**), and returns of delivered items (**14**).
Payment uses a mock bank, so a refund only changes the payment's status.

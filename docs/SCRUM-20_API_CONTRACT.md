# SCRUM-20 Sprint 3 API contract

Updated 4 December 2026 against the demo candidate. The frontend and backend owners still need to record their agreement. Examples use fictional data and the mock bank.

`SCRUM-20` is the current Jira task for the shared API/error contract. It corresponds to planning item **S3-14**, owned by the former **SCRUM-12 role**. Planning IDs such as **S3-20** are different: S3-20/S3-21/S3-22 describe the former SCRUM-13 role's checkout/payment/order implementation. Their existing implementation and `docs/S3_CHECKOUT_ORDERS_API.md` retain that attribution.

## 1. Shared rules

- Base path: `/api`. JSON bodies use `Content-Type: application/json`; body limit is 32 KB. Send cookies with `credentials: "include"`. Sessions use `orbit_session`; guest carts use `orbit_guest_cart`. Both are HttpOnly, SameSite=Lax and Secure in production. No bearer token is returned in JSON.
- Roles are exactly `customer`, `product_manager`, `sales_manager`, `support_agent`. A missing/expired session normally returns 401; a disallowed authenticated role returns 403. Public registration always creates a customer, regardless of a supplied role.
- Monetary payload fields ending in `Cents` are integers. Current checkout, order and quote currency is `USD`. **Exception:** catalog query parameters `minPrice`/`maxPrice` are decimal dollar strings, converted to cents by the server.
- Product IDs use `p-NNN` for cart writes. Order IDs are positive integers; order lookup accepts 1–10 decimal digits without a leading zero. Database timestamps are UTC ISO strings.
- Auth, cart, orders, feedback, payment history and catalog reads set `Cache-Control: no-store`; checkout sets it after the customer-role guard. A quote does not reserve inventory or create a payment/order.
- Existing `HttpError` responses flatten details into the JSON body: `{ "error": "message", "fields": { ... }, "code": "...", ... }`. `fields`, `code` and other details are optional; do not assume every failure has a code. Unknown routes return 404. Malformed JSON returns 400; oversized bodies return 413; unexpected failures return 500. Cookie-bearing writes from a disallowed Origin return 403.

### Client error adapter

The integrated client retains HTTP status as `error.status`, the message as `error.message`, the parsed error body as `error.details`, and supplied `code`, `fields`, `items`, `totalCents`, `replayed` as direct error properties. Existing abort/timeout behavior is preserved. `frontend/src/scrum20.api.test.js` verifies the adapter; it does not change the wire response. A network error/timeout is an **unknown checkout outcome**, not proof that payment failed.

```json
{
  "error": "Prices changed since you opened checkout. Please review the new total.",
  "code": "price_changed",
  "totalCents": 13999
}
```

This HTTP 409 should become `error.status === 409`, `error.code === "price_changed"`, `error.totalCents === 13999`, with the complete body retained in `error.details`.

## 2. Authentication and guest-cart merge — IMPLEMENTED

| Method and path | Request | Success | Expected failures |
| --- | --- | --- | --- |
| POST `/auth/register` | Registration object below | 201 `{ user, cartAdjustments }`, session cookie | 400 fields; 409 existing email; 429 rate limit |
| POST `/auth/login` | `{ "email": "customer@example.test", "password": "<test-only-password>" }` | 200 `{ user, cartAdjustments }`, new session cookie | 400 fields; 401 invalid credentials; 429 rate limit |
| GET `/auth/me` | No body; authenticated | 200 `{ user }` | 401 |
| POST `/auth/logout` | No body; may be unauthenticated | 200 `{ "ok": true }`, clears session | Shared errors only |

Registration example (the password text is a placeholder, not a credential):

```json
{
  "name": "Demo Customer",
  "email": "customer@example.test",
  "password": "<test-only-password>",
  "taxId": "0000000000",
  "homeAddress": "1 Example Street, Test City"
}
```

Name: trimmed 2–100 characters; address: trimmed 5–300; tax ID: 10–11 digits. Password: at least 8 characters and at most 72 UTF-8 bytes. Email is trimmed/lowercased, must match the implementation's basic email pattern, and is at most 254 characters. Login requires a nonempty password. Public user objects exclude password/hash and tax ID:

```json
{
  "user": {
    "id": 1, "name": "Demo Customer", "email": "customer@example.test",
    "role": "customer", "homeAddress": "1 Example Street, Test City"
  },
  "cartAdjustments": [
    {
      "productId": "p-101", "name": "Example Headphones",
      "requestedQuantity": 5, "quantity": 3, "reason": "stock"
    }
  ]
}
```

Login/register merge the guest cart into the account cart in the session transaction, then clear the guest cookie. Overlapping quantities are **added**, capped by stock and 20 per product. Account lines have priority at the 40-line cap. Removed products and zero-stock lines are dropped. Adjustments report only reduced/removed quantities; reason is `stock`, `removed`, `bag_limit` or `item_limit`. An unchanged merge returns `[]`. Display adjustments and fetch `/cart` after login; the auth response does not contain the resulting cart. Default limits are 10 failed logins per IP+email/15 minutes and 30 registrations per IP/hour; server configuration can override them.

Sources: `backend/src/auth.js`, `authRoutes.js`, `cartRoutes.js`, `middleware.js`. Existing cart/merge ownership: former SCRUM-14 role, planning S3-25.

### Saved delivery addresses

The registration form sends `address` with `fullName`, `phone`, `province`, `district`, `neighborhood`, `addressLine`, and `title`. Registration saves it with the new account. The legacy `homeAddress` registration payload remains accepted and becomes a saved Home address.

| Method and path | Request | Success |
| --- | --- | --- |
| GET `/addresses` | Signed-in customer | 200 `{ addresses }` |
| POST `/addresses` | Address fields above | 201 `{ address }` |
| PUT `/addresses/:id` | Address fields above | 200 `{ address }` |
| DELETE `/addresses/:id` | Address ID | 200 `{ ok: true }` |

Each address has an `id` and a server-formatted `deliveryAddress`. Editing or removing an address is limited to its owner. Existing Home addresses are migrated without requiring customers to re-enter them.

## 3. Server cart and quote — IMPLEMENTED

Cart routes work for guests and authenticated users. Guests can use their cart for 30 days from creation. Removing the last line clears the guest cookie and cart. An expired token cannot load or merge a cart. Account carts have no guest expiry. All successful mutations return the complete current `{ items }`, with no price fields.

| Method and path | Request | Success | Expected failures |
| --- | --- | --- | --- |
| GET `/cart` | No body | 200 `{ "items": [] }` or cart below | Shared errors |
| PUT `/cart/items/p-101` | `{ "quantity": 2 }` | 200 cart | 400 bad ID/quantity; 404 missing/deleted product; 409 stock/40-line limit |
| PATCH `/cart/items/p-101` | `{ "change": 1 }` or `{ "change": -1 }` | 200 cart; the step applies to the stored quantity, and 0 removes the line | 400 bad ID/change; 404 missing/deleted product; 409 stock/20-unit/40-line limit |
| DELETE `/cart/items/p-101` | No body | 200 cart; absent line is harmless | Shared errors |
| POST `/cart/import` | Cart object below | 200 cart | 400 invalid items |
| POST `/cart/validate` | Cart object below | 200 quote, even if unavailable | 400 invalid items |

```json
{ "items": [{ "productId": "p-101", "quantity": 2 }] }
```

`items` accepts 0–40 distinct `p-NNN` IDs; quantity must be an integer 1–20. Use DELETE, not quantity 0. Import is for legacy local carts: it keeps the larger of existing quantity and the stock-capped imported quantity; **it does not add quantities**. Missing/removed or excess new lines are skipped, and no adjustments array is returned by import. Inspect the returned cart.

Quote example:

```json
{
  "valid": true,
  "items": [{
    "productId": "p-101", "name": "Example Headphones", "quantity": 2,
    "stock": 3, "available": true, "reason": null,
    "unitPriceCents": 12999, "lineTotalCents": 25998
  }],
  "subtotalCents": 25998,
  "currency": "USD"
}
```

A missing-product quote line has `available: false`, `reason: "Product not found"`, `unitPriceCents: null`, `lineTotalCents: 0`, and omits `name`/`stock`. Other unavailable reasons are `Out of stock` and `Insufficient stock`. A quote validates the supplied lines; checkout independently reads the authenticated user's **server** cart.

Sources: `backend/src/cartRoutes.js`, `catalog.js`, `app.js`.

## 4. Checkout, confirmation and recovery

Only a `customer` can POST `/checkout`. The payment processor is currently a synchronous mock. The request does not take item lines, a user ID or an authoritative charge amount.

```http
POST /api/checkout
Content-Type: application/json
Idempotency-Key: demo-checkout-0001
```

```json
{
  "payment": {
    "cardNumber": "4242424242424242", "cardHolder": "Demo Customer",
    "expiryMonth": 12, "expiryYear": 2030, "cvc": "123"
  },
  "deliveryAddressId": 1,
  "deliveryAddress": "1 Example Street, Test City",
  "invoice": {
    "type": "corporate", "name": "Example Bilisim Ltd. Sti.",
    "taxId": "1234567890", "taxOffice": "Kadikoy", "billingAddress": null
  },
  "expectedTotalCents": 25998
}
```

`Idempotency-Key` is mandatory, 8–100 ASCII letters/digits/`-`/`_`, unique per intentional attempt. The UI sends a `deliveryAddressId` and the reviewed `deliveryAddress` from the address book. The server resolves the customer's address and snapshots it on the order. An edited, removed, or unavailable address returns 409 `delivery_address_changed` before charging. Legacy requests without an ID may still send a 5–300 character `deliveryAddress` or fall back to the profile address. `expectedTotalCents` is optional but should always be sent by the UI after review; when supplied it must be a safe integer and match the current server total. The server does not use it to set prices.

`invoice` (SCRUM-45) is optional. Left out, the invoice is individual, issued to the account name at the delivery address. `type` is `individual` (default) or `corporate`. Individual: `name` defaults to the account name (2–100 characters); `taxId` is an optional TCKN of 11 digits not starting with 0. Corporate: `name` is the company title (2–150), `taxId` a VKN of exactly 10 digits and `taxOffice` 2–100 characters, all required. `billingAddress` null or missing means "same as delivery"; otherwise 5–300 characters. Errors are 400 with `fields` keys `invoiceType`, `invoiceName`, `invoiceTaxId`, `invoiceTaxOffice`, `billingAddress`; nothing is charged or written. The details are stored on the order as a snapshot.

Card number: string, spaces/hyphens removed, 12–19 digits passing Luhn. Holder: 2–100 trimmed characters. Month: integer 1–12; year: integer 2000–2100 and not expired by UTC month. CVC: string of 3–4 digits. Only the last four digits are stored. Use the documented test cards, never a real card: `4242424242424242` approves, `4000000000000002` declines, `4000000000009995` returns insufficient funds. Keep example expiry dates current in tests.

| Status | Response | Client interpretation |
| --- | --- | --- |
| 201 | `{ order, replayed: false }` | New paid order; cart emptied, stock reduced |
| 200 | `{ order, replayed: true }` | Previously approved attempt; no second charge/order |
| 400 | `{ error, fields? }` | Bad key/card/address/total type, or empty cart |
| 401 / 403 | `{ error }` | Sign-in required / non-customer |
| 402 | `{ error, code: "payment_declined", replayed }` | Decline saved for this key; cart/stock/orders unchanged |
| 409 | `{ error, code: "stock_changed", items? }` | Review current stock; `items` may be absent on a guarded-write conflict |
| 409 | `{ error, code: "price_changed", totalCents }` | Review changed price before another attempt |
| 503 | `{ error }` | Current mock transaction failed and rolled back; retry same attempt/key |

Approved response:

```json
{
  "order": {
    "id": 1, "status": "processing", "createdAt": "2026-11-27T12:00:00.000Z",
    "customerName": "Demo Customer", "deliveryAddress": "1 Example Street, Test City",
    "totalCents": 25998, "currency": "USD",
    "items": [{
      "productId": "p-101", "name": "Example Headphones",
      "unitPriceCents": 12999, "quantity": 2, "lineTotalCents": 25998
    }],
    "payment": { "status": "completed", "amountCents": 25998, "cardLast4": "4242" }
  },
  "replayed": false
}
```

Stock-error example:

```json
{
  "error": "Some items are no longer available in the requested quantity.",
  "code": "stock_changed",
  "items": [{ "productId": "p-101", "name": "Example Headphones", "requested": 2, "available": 1 }]
}
```

### Safe client attempt lifecycle

1. Await cart writes and auth merge, fetch the server cart, validate it, and display the total. Create one key with `crypto.randomUUID()` when the customer explicitly pays. Disable repeat submission while the request is pending.
2. Keep the key for that attempt until its outcome is resolved. A timeout, connection loss or response-parsing failure must not generate a new key or claim that no order exists. Retry the same key and valid original request; after session expiry, sign into the **same account** first.
3. The payment page saves the opaque key in session storage under the customer ID. After reload or sign-in, GET `/checkout/attempts/:key` reads that customer's result. An approval returns 200 with `{ outcome: "approved", order }`. A known decline returns 200 with `{ outcome: "declined", reason }`. An unrecorded key returns 404 and is reused if the customer retries. Guest and non-customer requests receive 401 and 403. The read has no payment or inventory side effects. If browser storage is blocked, the in-page retry still works and the customer can check My orders after a refresh.
4. On a received 201/200, show that order and refresh `/cart`, catalog list and open product detail. On a received 402, show the decline; a deliberate corrected payment uses a **new** key. A retry with the old key keeps returning the saved decline. On a received 409, re-fetch/review the cart and changed price/stock; use a new key for the newly confirmed attempt.

Implementation limits: lookup is by `(user_id, idempotency_key)`; the request body has no fingerprint. **POST** validates the address and card before replay lookup. The read-only GET accepts the attempt key alone. Once an approved/declined result exists, changed valid input with the same key returns that result instead of submitting a new purchase. Do not reuse a key for a different cart/payment intention. Replayed approval reads the saved order by ID; it is not a byte-for-byte cached HTTP response. The mock's synchronous transaction assumptions must be redesigned before adding a real asynchronous payment provider.

Sources/credit: former SCRUM-13 role, planning S3-20/S3-21, `backend/src/checkoutRoutes.js`, `checkout.js`, `bank.js`, `orderSchema.js`.

## 5. Orders, invoices and payment history — IMPLEMENTED

| Method and path | Access | 200 response | Expected failures |
| --- | --- | --- | --- |
| GET `/orders` | Customer only | `{ "orders": [order] }`, newest timestamp then ID first | 401/403 |
| GET `/orders/1` | Authenticated owner, product manager or sales manager | `{ "order": order }` | 401; foreign customer/missing order 404; non-owner support agent 403 |
| GET `/orders/1/invoice` | Same as order detail; latest payment must be completed | `{ "invoice": invoice }` | Same as detail; no completed payment 404 |
| GET `/orders/1/invoice.pdf` | Same as invoice JSON | PDF attachment named `INV-000001.pdf` | Same as invoice JSON; 409 inconsistent payment total |
| GET `/orders/1/invoice/email` | Same as invoice JSON | `{ "delivery": { "status": "pending", "attempts": 0, "sentAt": null } }` | Same as invoice JSON; 404 if email was never queued |
| GET `/account/payments` | Any authenticated user, own records only | `{ "payments": [paymentRecord] }` | 401 |
| POST `/orders/1/cancel` | Customer, own order only, while `processing` | `{ "order": order }` with status `cancelled` and payment `refunded` | 401; staff 403; missing or foreign order 404; 409 `order_not_cancellable` with `currentStatus` |

POST `/orders/1/invoice/email/retry` uses invoice access rules and returns 202 with the same
`delivery` object. Only a failed job can be requeued. Other job states return 409. SMTP
configuration and status semantics are in [S3_CHECKOUT_ORDERS_API.md](S3_CHECKOUT_ORDERS_API.md).

`order` is the object in the checkout example. Legacy orders can have null customer/address fields, and `payment` can be null. Status values in the schema are `processing`, `in-transit`, `delivered`, `cancelled`; checkout creates `processing`. Product managers advance the status through the deliveries routes in section 8. The order also exposes nullable `inTransitAt`, `deliveredAt` and `cancelledAt` timestamps.

Invoice response example:

```json
{
  "invoice": {
    "number": "INV-000001", "orderId": 1, "issuedAt": "2026-11-27T12:00:00.000Z",
    "customer": { "name": "Demo Customer", "email": "customer@example.test" },
    "deliveryAddress": "1 Example Street, Test City",
    "items": [{ "productId": "p-101", "name": "Example Headphones", "unitPriceCents": 12999, "quantity": 2, "lineTotalCents": 25998 }],
    "totalCents": 25998, "currency": "USD",
    "seller": { "name": "Orbit Store Elektronik A.Ş.", "address": "...", "taxOffice": "Tuzla", "taxId": "6400000027", "email": "billing@orbit.test" },
    "buyer": { "type": "individual", "name": "Demo Customer", "taxId": null, "taxOffice": null, "address": "1 Example Street, Test City" },
    "vat": { "pricesIncludeVat": true, "ratePercent": 20, "netCents": 21665, "vatCents": 4333 },
    "payment": { "status": "completed", "amountCents": 25998, "cardLast4": "4242" }
  }
}
```

`seller`, `buyer` and `vat` were added in SCRUM-45. Catalog prices include VAT; `vat` only shows the VAT contained in `totalCents`, and `netCents + vatCents` always equals it. Orders placed before migration 10 report an individual buyer with the original name and delivery address.

Order name/address/product names/prices are purchase-time snapshots. Invoice email is currently read from the user's present database record, **not snapshotted**. The browser reads the invoice number from this JSON, displays the purchase snapshot, and links to the PDF attachment from both confirmation and paid order history.

Payment-history response example (this older endpoint has a different item shape):

```json
{
  "payments": [{
    "id": 1, "orderId": 1, "amountCents": 25998, "currency": "USD", "status": "completed",
    "createdAt": "2026-11-27T12:00:00.000Z",
    "items": [{ "productId": "p-101", "name": "Example Headphones", "unitPriceCents": 12999, "quantity": 2 }]
  }]
}
```

Payment history does not include order delivery status, `cardLast4` or `lineTotalCents`. Schema payment statuses are `pending`, `completed`, `failed`, `refunded`; current checkout only creates completed payment rows. A declined attempt does not create a failed payment row.

Sources/credit: order/invoice JSON, former SCRUM-13 role (planning S3-22), `orderRoutes.js`, `orders.js`; older payment history, former SCRUM-14 role, `shopRoutes.js`.

## 6. Product feedback and review moderation — IMPLEMENTED

For an existing active product, GET `/products/p-101/feedback` is public. Missing/deleted products return 404. Example for a signed-in customer with an eligible delivered purchase and no previous review:

```json
{
  "likes": 0, "liked": 0, "reviews": [],
  "eligibility": { "eligible": true, "reason": null },
  "canReview": true, "reviewReason": null, "myReviewStatus": null, "myReview": null, "canRate": true,
  "rating": { "average": null, "count": 0, "myRating": null }
}
```

`liked` is currently numeric 0/1, including on review records. Each public review is `{ "id": 1, "body": "Useful product.", "createdAt": "2026-11-27T12:00:00.000Z", "author": "Demo Customer", "likes": 0, "liked": 0 }`. Reviews are newest ID first. Eligibility reasons are `sign_in_required`, `purchase_required`, `delivery_required` or null. Eligible means the user has an order containing this product with status `delivered` and a completed payment. A pending or approved review changes `canReview` to false and `reviewReason` to `already_reviewed`. Eligible customers can resubmit a rejected review.

| Method and path | Request | Success | Expected failures |
| --- | --- | --- | --- |
| PUT `/products/p-101/feedback/rating` | `{ "value": 5 }` | 200 `{ "rating": { "average": 5, "count": 1, "myRating": 5 } }` | 400 noninteger/outside 1–5; 401; 403 ineligible; 404 product |
| POST `/products/p-101/feedback/reviews` | `{ "body": "Useful product." }` | 201 `{ "ok": true, "review": { id, body, status, revision } }` | 400 empty/>2000 trimmed characters, 401, 403 ineligible, 404 product, 409 pending or approved review already exists |
| PATCH `/products/p-101/feedback/reviews/1` | `{ "body": "Updated comment.", "revision": "<myReview.revision>" }` | 200 `{ "ok": true, "review": { id, body, status, revision } }` | 400 invalid body, 401, 403 ineligible, 404 product or owned review, 409 `review_changed` |
| DELETE `/products/p-101/feedback/reviews/1` | `{ "revision": "<myReview.revision>" }` | 200 `{ "ok": true }` | 401, 404 product or owned review, 409 `review_changed` |
| PUT `/products/p-101/feedback/like` | `{ "liked": true }` | 200 `{ "ok": true }` | 400 nonboolean; 401; 404 product |
| PUT `/products/p-101/feedback/reviews/1/like` | `{ "liked": false }` | 200 `{ "ok": true }` | 400 nonboolean; 401; 404 missing product or unpublished review |

Public feedback lists approved reviews. `myReview` contains the signed-in author's own
`{ id, body, status, revision }` in every moderation state. `myReview` and `myReviewStatus` are
`null` for visitors and users without a review. Resubmissions and changes to the body
return the comment to pending. Authors can delete their own review in any state.
Stars and comments are independent. Another rating PUT updates the user's score
without increasing the count. Ratings appear immediately and their average is arithmetic.

| Method and path | Request | Success | Expected failures |
| --- | --- | --- | --- |
| GET `/admin/reviews?status=pending` | Optional `status` defaults to `pending`. Pass `after=<id>` for the next page. | 200 `{ "reviews": [], "nextAfter": null }`. Up to 50 rows in ascending ID order. | 400 invalid filter or cursor; 401/403 |
| PATCH `/admin/reviews/1` | `{ "status": "approved", "revision": "<queue entry revision>" }`. Status can also be `rejected`. | 200 `{ "review": { "id": 1, "status": "approved", "moderatedBy": 2, "moderatedAt": "2026-11-27T12:00:00.000Z" } }` | 400 invalid ID/status/revision, 401/403, 404 missing, 409 `review_already_decided` or `review_changed` |

Only a product manager can use these admin routes. Each queue row has `id`, `productId`,
`productName`, `authorId`, `author`, `body`, `createdAt`, `status`, `moderatedBy`,
`moderatedAt` and `revision`. The moderation screen sends the displayed revision with
its decision and reloads the queue on a revision conflict. The API accepts older
moderation clients that omit the revision. Migration 11 assigns revisions to existing comments.
Migration 12 reconciles the invoice and saved-address branches. It creates any missing
invoice columns or address table and preserves the data already present in either schema.

Code for planning items S3-28, S3-29 and S3-30 is in `shopRoutes.js`, `feedback.js`,
`reviewModerationRoutes.js` and `reviewSchema.js`.

## 7. Catalog — IMPLEMENTED

GET `/categories` returns 200 `{ "categories": [{ "slug": "audio", "name": "Audio", "productCount": 1 }] }`. Counts include active products regardless of stock. GET `/products` returns `{ "products": [product] }`; GET `/products/p-101` returns `{ "product": product }` or 404. All are public and exclude soft-deleted products.

```http
GET /api/products?search=headphones&category=audio&sort=price-asc&minPrice=10.00&maxPrice=200&inStock=true
```

Search: at most 100 characters, trimmed literal name/description substring; `%`, `_`, `!` are escaped. Category: `all` (default) or 1–30 lowercase letters/hyphens. Sort: `popular` (default), `price-asc`, `price-desc`, `name`. `inStock`: string `true`/`false`, default false. Prices: 1–7 digits, optionally 1–2 decimal places, nonnegative, minimum ≤ maximum. Invalid filters return 400. Unknown well-formed categories yield an empty list. Filtering and sorting happen on the server; no pagination is currently applied.

Public product example:

```json
{
  "product": {
    "id": "p-101", "name": "Example Headphones", "brand": "Demo Brand", "model": "DEMO-1",
    "serialNumber": "DEMO-0001", "description": "Example audio product.", "stock": 3,
    "priceCents": 12999, "warrantyMonths": 24, "warrantyStatus": "Active",
    "distributor": "Demo Distributor", "popularity": 90,
    "imageKey": "headphones", "accent": "violet", "categorySlug": "audio", "categoryName": "Audio"
  }
}
```

The nine required business fields are ID, name, model, serial number, description, stock, price, warranty status and distributor. `popularity` is the number of units sold on orders with a completed payment, counted when the product is read. Current sort expressions are popularity descending/average rating descending/launch order (the stored `products.popularity` column)/name ascending, price ascending or descending/name ascending, and name case-insensitive ascending. Do not claim a further equal-name tie-break unless it is added and tested during regression work.

Existing manager operations: POST `/products` is product-manager-only, returning 201 `{ product }` plus `Location`; DELETE `/products/:id` is product-manager-only, returning 200 `{ "deleted": true, "id": "p-101" }` or 404. Both return 401/403 on authorization failure. Creation accepts the public product fields except server-assigned `id`, `popularity`, `categoryName`; optional `costCents` defaults to half price rounded down and is returned only in the creation response. Required strings, numeric ranges, existing category and art values are validated in `productAdmin.js`; invalid input is 400 with fields, duplicate active serial/exhausted IDs is 409.

PATCH `/products/:id` changes only the fields that are sent and returns 200 `{ product }` including `costCents`. The fields depend on the role:

| Role | Fields |
| --- | --- |
| Sales manager | `priceCents` |
| Product manager | `stockChange`, `costCents`, `name`, `brand`, `model`, `serialNumber`, `description`, `warrantyMonths`, `warrantyStatus`, `distributor`, `categorySlug`, `imageKey`, `accent` |

`stockChange` is the number of units to add (`25`) or remove (`-3`). An absolute `stock` is refused with 400, because it would undo sales made while the manager had the page open. Errors: 400 with `fields` for an invalid or unknown field, 401, 403 for another role's field, 404 for a missing or removed product, 409 `insufficient_stock` with the current `stock` when more units are removed than exist, and 409 for a duplicate serial number. A refused request changes nothing. There is no idempotency key, so do not resend a `stockChange` automatically.

Sources: `backend/src/app.js`, `catalog.js`, `catalogFilters.js`, `productAdminRoutes.js`, `productAdmin.js`. Existing catalog/filter integration credit: former SCRUM-12 role; product administration/authentication changes: former SCRUM-13 role; catalog foundation and database work retain their existing Git history attribution.

## 8. Delivery management

Both routes require the `product_manager` role. Guests receive 401 and other roles receive 403.

| Method and path | Input | Success | Other outcomes |
| --- | --- | --- | --- |
| GET `/deliveries` | Optional `status` of `processing`, `in-transit` or `delivered` | 200 `{ deliveries: [...] }` | 400 for an unknown filter |
| PATCH `/deliveries/:id` | `{ "status": "in-transit" }` or the next valid state | 200 `{ delivery: {...} }` | 400 unknown status, 404 missing paid delivery, 409 invalid transition |

The record includes `deliveryId`, `orderId`, `customer` (ID, name and email), address, items with quantities, total cents, current and next status, completion flag and timestamps. The list places processing deliveries first, followed by in-transit and delivered. Within each group it orders by creation time and ID.

The two allowed steps are `processing → in-transit → delivered`. A 409 returns `code: "invalid_transition"`, `reason`, `currentStatus` and `allowedNext`. Cancelled orders are not in the list; moving one returns 409 with reason `order_cancelled`. A completed delivery has a null next status. The manager and the customer read the same order.

## 9. Support chat

Customer routes work for guests and customers; staff get 403. A guest is identified by the HttpOnly `orbit_support` cookie, set with the first message. Every answer is `{ "chat": chat }`, where `chat` is null before the first message:

```json
{
  "id": 5, "status": "active", "agentName": "Example Agent",
  "messages": [{
    "id": 9, "sender": "agent", "body": "", "createdAt": "2026-12-25T10:00:00.000Z",
    "file": { "id": 3, "name": "guide.pdf", "mediaType": "application/pdf", "size": 20480 }
  }]
}
```

`status` is `bot`, `waiting`, `active` or `closed`; `sender` is `customer`, `bot` or `agent`; `file` is null for a text message.

| Method and path | Input | Outcomes |
| --- | --- | --- |
| GET `/support/chat` | | 200. An ended chat is returned for one day |
| POST `/support/chat/messages` | `{ "body": "1 to 2000 characters" }` | 201 with the bot's answer, 400, 429 (30 a minute) |
| POST `/support/chat/files` | Raw file, `Content-Type: application/octet-stream`, URL-encoded `X-File-Name` | 201, 400 wrong type, 409 after 20 files, 413 over 10 MB, 429 (20 an hour) |
| POST `/support/chat/close` | | 200, 404 no open chat |
| GET `/support/chat/events` | | Event stream, 404 no chat |

Agent routes require `support_agent`; guests get 401 and other roles 403.

| Method and path | Outcomes |
| --- | --- |
| GET `/support/chats` | 200 `{ waiting, active }`: the queue, longest wait first, and the agent's own chats |
| POST `/support/chats/5/claim` | 200 `{ chat }`, 409 when it is no longer waiting |
| GET `/support/chats/5` | 200 `{ chat }`, 404 unless this agent claimed it |
| POST `/support/chats/5/messages`, `/files`, `/close` | As above; 404 for another agent's chat, 409 after it ended |
| GET `/support/events` | Event stream |

For an open chat with a signed-in customer, the agent's `chat.customer` has `name`, `email`, `homeAddress`, `cart`, `wishlist` and the last 10 `orders`. It is null for guests and ended chats.

GET `/support/files/3` returns the file to the customer or the agent of that chat, and 404 to anyone else. An event only says that something changed, so read the chat again after each one.

## 10. Schema and review

Migration 4 adds carts, orders, payments and reviews. Migration 5 adds checkout snapshots and idempotency. Migrations 6, 7, 8 and 9 add ratings, invoice email jobs, review moderation and delivery timestamps respectively. Migration 10 adds the invoice buyer/billing snapshot used by individual and corporate invoices (SCRUM-45). Recovery reads the existing attempts table.

The paid order snapshots its address, item names and prices. The email queue stores the recipient when checkout commits. The JSON invoice reads the account's current email address. The PDF uses the stored name, address, line items and payment amount.

Team acceptance and the demo checks are tracked in [the handoff](SPRINT3_OZAN_HANDOFF.md).

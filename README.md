# Food Delivery Platform Starter
Food ordering and delivery platform with separate frontend and backend applications. Each responsibility is separated into its own file.

## Stack
- Frontend: Next.js + TypeScript
- Backend: Node.js + Express + TypeScript
- Database: MongoDB + Mongoose

## Prerequisites
- Node.js 20 or later and npm
- A local MongoDB instance, or a MongoDB URI configured for development

## Run backend
```powershell
Set-Location backend
npm install
npm run dev
```
The backend reads local configuration from `backend/.env`. This file is user-managed and ignored by Git; do not overwrite an existing file. For a fresh checkout, copy `backend/.env.example` to `backend/.env`, then replace the placeholder application secrets with unique random values. Create `frontend/.env.local` from `frontend/.env.example` only when neither `frontend/.env` nor `frontend/.env.local` already exists; preserve any existing local settings. Configure the SMTP values together to enable email delivery. Stripe and backend Clerk middleware are optional paired settings; Clerk sign-in is not currently connected to the BiteWay frontend authentication flow. See Authentication for secret requirements.

## Run frontend (new terminal)
```powershell
Set-Location frontend
npm install
npm run dev
```
Open http://localhost:3000. Backend health: http://localhost:4000/api/health
The homepage loads active restaurants from `http://localhost:4000/api/restaurants` by default. The frontend reads `NEXT_PUBLIC_API_BASE_URL` when the API runs at a different origin; configure it in a local `frontend/.env` or `frontend/.env.local` file without replacing existing configuration.

## Build and tests
- Backend build: run `npm run build` from `backend`.
- Frontend production build: run `npm run build` from `frontend`.
- Backend integration suites: run the relevant `npm run test:<suite>` command from `backend`; the suites and their safety requirements are documented below.

## Restaurant discovery API

`GET /api/restaurants` lists approved restaurants and legacy `ACTIVE` restaurants. It returns public fields `_id`, `name`, `description`, `address`, `cuisineCategory`, `operatingHours`, `status`, `isAvailable`, `logoUrl` and `coverImageUrl`; owner IDs, account status, commission rates, contact details and timestamps are not included.

Supported query parameters:

| Parameter | Default | Supported values |
| --- | --- | --- |
| `page` | `1` | Positive whole number, up to `100000` |
| `limit` | `12` | Positive whole number, up to `50` |
| `search` | — | Case-insensitive substring search on restaurant name; 1–100 characters |
| `cuisineCategory` | — | Case-insensitive substring search on the restaurant-managed cuisine field; 1–100 characters |
| `status` | `ACTIVE` | `ACTIVE` only for public discovery; includes legacy `ACTIVE` and newly `APPROVED` records |
| `sortBy` | `createdAt` | `name` or `createdAt` |
| `sortOrder` | `desc` | `asc` or `desc` |

Unknown parameters and invalid or repeated values return HTTP 400. Cuisine is filtered server-side against the cuisine value saved on each restaurant; it is not derived from homepage menu categories. `isAvailable` means the restaurant has an approved/active status; no live opening-hours calculation is configured. For example:

```text
GET http://localhost:4000/api/restaurants?page=1&limit=2&search=napoli&cuisineCategory=Italian&status=ACTIVE&sortBy=name&sortOrder=asc
```

Successful responses use a consistent envelope:

```json
{
  "success": true,
  "message": "Restaurants retrieved successfully.",
  "data": [
    {
      "_id": "651000000000000000000012",
      "name": "Little Napoli",
      "description": "Hand-stretched pizza baked to order.",
      "address": "48 River Avenue, Portland, OR",
      "cuisineCategory": null,
      "operatingHours": null,
      "status": "ACTIVE",
      "isAvailable": true,
      "logoUrl": null,
      "coverImageUrl": null
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 2,
    "total": 1,
    "totalPages": 1,
    "hasNextPage": false,
    "hasPreviousPage": false
  }
}
```

Invalid query responses use HTTP 400 with `success: false`, a clear `message`, `data: null`, and `error.code: "INVALID_QUERY"`.

## Restaurant menu, cart and ordering

Customer-facing pages use the shared emerald design system, responsive BiteWay header, and route-aware footer. The customer browse pages are `/menu` and `/restaurants`. `/menu` loads published dishes from existing restaurant menu APIs and supports search, category filters, sorting, and adding available items to the cart; `/restaurants/:restaurantId` shows a restaurant's full menu. Selecting a dish opens the existing product details dialog; no separate item-details route is required. The persistent cart is `/cart`, checkout is `/checkout`, and customer order history, details, and tracking use `/orders`, `/orders/:orderId`, and `/orders/:orderId/track`. Checkout supports cash on delivery and Stripe-hosted card payment using existing saved-address selection and order APIs. The account page includes recent-order counts and links.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/restaurants/:restaurantId` | Public | Approved restaurant detail |
| `GET` | `/api/restaurants/:restaurantId/menu` | Public | Restaurant menu, prices in USD cents, and availability |
| `GET` | `/api/restaurants/:restaurantId/images/:kind` | Public | Approved restaurant logo or cover image |
| `GET` | `/api/restaurants/:restaurantId/menu-images/:imageId` | Public | Published menu-item image |
| `GET` | `/api/customer/cart` | Authenticated customer | Read the customer's MongoDB cart and server-computed totals |
| `POST` | `/api/customer/cart/items` | Authenticated customer + CSRF | Add `{ "menuItemId": "...", "quantity": 1 }` |
| `PATCH` | `/api/customer/cart/items/:menuItemId` | Authenticated customer + CSRF | Set a cart quantity from 1 to 100 |
| `DELETE` | `/api/customer/cart/items/:menuItemId` | Authenticated customer + CSRF | Remove one item |
| `DELETE` | `/api/customer/cart` | Authenticated customer + CSRF | Clear the cart |
| `GET` | `/api/restaurant-owner/menu` | Approved restaurant owner | List own menu items and saved categories |
| `POST` | `/api/restaurant-owner/menu/categories` | Approved restaurant owner + CSRF | Save a restaurant menu category |
| `PATCH` | `/api/restaurant-owner/profile` | Approved restaurant owner + CSRF | Edit own restaurant details, weekly hours, logo/cover images, and order availability |
| `POST` | `/api/restaurant-owner/menu` | Approved restaurant owner + CSRF | Add a menu item |
| `PATCH` | `/api/restaurant-owner/menu/:menuItemId` | Approved restaurant owner + CSRF | Edit own menu item |
| `DELETE` | `/api/restaurant-owner/menu/:menuItemId` | Approved restaurant owner + CSRF | Deactivate own menu item |
| `GET` | `/api/restaurant-owner/orders` | Approved restaurant owner | List incoming orders for own restaurant |
| `GET` | `/api/restaurant-owner/sales?days=7` or `?days=30` | Approved restaurant owner | Sales, payment and order-type breakdowns, category totals, best sellers, and recent orders |
| `PATCH` | `/api/restaurant-owner/orders/:orderId/status` | Approved restaurant owner + CSRF | Advance `PLACED → ACCEPTED → PREPARING → READY` |
| `POST` | `/api/restaurant-owner/orders/:orderId/pickup-payment` | Approved restaurant owner + CSRF | Confirm the exact cash amount received for an eligible ready pickup order |
| `POST` | `/api/orders` | Authenticated customer + CSRF | Create an order from the server-validated cart |
| `POST` | `/api/orders/:orderId/checkout` | Authenticated owning customer + CSRF | Create or resume a Stripe-hosted checkout session for an owned Stripe order |
| `GET` | `/api/orders` | Authenticated customer | List owned orders; supports `page`, `limit`, `status`, and `type` |
| `GET` | `/api/orders/summary` | Authenticated customer | Recent orders and active/completed/cancelled counts |
| `GET` | `/api/orders/:orderId` | Authenticated owning customer | Read order snapshots, payment, delivery, and timeline details |
| `GET` | `/api/orders/:orderId/timeline` | Authenticated owning customer | Read recorded order and delivery lifecycle events |
| `GET` | `/api/orders/:orderId/payment` | Authenticated owning customer | Read payment status and customer-safe payment audit history |
| `POST` | `/api/orders/:orderId/reorder` | Authenticated owning customer + CSRF | Add available historical items to the current cart using current menu items/prices |

Cart membership, item availability, restaurant ownership/status, address ownership, payment method and amounts are checked server-side. The backend ignores no submitted prices—it rejects client-supplied price, subtotal, delivery-fee, total, restaurant, item-name or option fields—and recalculates order lines from current `MenuItem` records. Cart contents are persisted per customer, are restricted to one restaurant, and are not guest carts. There is no menu-variation model, so no variations are offered. Unavailable items remain visible as unavailable but cannot be added or checked out.

New order creation requires `{ "type": "DELIVERY" | "PICKUP", "addressId": "...", "paymentMethod": "COD" | "STRIPE", "idempotencyKey": "..." }`; `addressId` is required only for delivery. Generate a fresh idempotency key for each checkout and reuse that key on a retry. The server stores an immutable item/price snapshot and a delivery-address snapshot. COD orders clear the cart and create a delivery record immediately; Stripe orders remain `PENDING`, retain the cart if session creation fails, and only clear it after a hosted Stripe session is established. Stripe delivery records and restaurant notifications are created only after a signed provider webhook confirms payment. Owner order/sales APIs exclude unpaid Stripe orders and never expose customer addresses or contact information.

Order history is scoped to the authenticated customer and sorted newest first with bounded pagination. Details include the customer's immutable item and delivery-address snapshots. Timeline timestamps use the recorded order creation time, delivery history, accepted-assignment time, and cancellation record; historical restaurant-stage timestamps that were never recorded are not reconstructed. Rider names are returned only after an assignment is accepted. Reorder skips unavailable menu items with a response listing them, uses current menu prices when the cart is read, and rejects a different-restaurant cart. Customer cancellation is permitted only while an order is `PLACED`; see the cancellation policy and endpoints below.

## Payment lifecycle: COD and Stripe

`COD` and `STRIPE` remain the stored payment-method values for historical compatibility. New COD orders start `UNPAID`; Stripe orders remain `PENDING` until provider confirmation. Amounts are calculated from server-stored subtotal and delivery fee in USD cents. An append-only `PaymentHistory` ledger records COD initiation/collection/cash returns and Stripe session initiation, payment confirmation, failure and refund events with status, server timestamp, actor, provider reference and idempotency key. Existing order totals and statuses are not migrated. Card details are entered on Stripe's hosted Checkout page and are never collected by BiteWay.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/orders/:orderId/payment` | Authenticated owning customer | View payable amount, COD instructions, current status, and safe ledger history |
| `POST` | `/api/orders/:orderId/checkout` | Authenticated owning customer + CSRF | Create/resume a hosted Checkout session using the stored order amount |
| `POST` | `/api/payments/stripe/webhook` | Stripe signature verification | Confirm paid/failed/expired sessions; signed events are idempotently applied |
| `POST` | `/api/rider/deliveries/:deliveryId/cod-collection` | Assigned active rider + CSRF | Record exact COD cents only for an accepted delivery that is `OUT_FOR_DELIVERY` |
| `POST` | `/api/restaurant-owner/orders/:orderId/pickup-payment` | Authenticated, approved restaurant owner + CSRF | Confirm exact COD cents for the owner's pickup order when `READY` |
| `GET` | `/api/admin/payments` | Super Admin with `platform.reporting` | Paginated/searchable payment records, filters, and COD summary |
| `GET` | `/api/admin/payments/:orderId` | Super Admin with `platform.reporting` | Payment record and immutable audit history |

Rider COD collection verifies rider assignment, approved/active account, delivery state, exact server-computed amount, and a per-order unique idempotency key. COD delivery cannot be marked delivered until the matching collection record and paid state exist. Delivery failure never records cash or changes payment status. For pickup, an authenticated owner of the restaurant can confirm exact cash only after the order is `READY`; this creates a distinct immutable pickup collection event and updates payment status without changing order status. Duplicate confirmation is idempotent, and customer views report collection only when its ledger event exists. Restaurant owners can view payment method/status and order total but cannot edit financial values. The customer checkout, order history, details, tracking, rider screen, owner orders, and `/admin/payments` display recorded payment information only.

Stripe Checkout uses one server-calculated USD amount and provider-hosted card entry. BiteWay validates the webhook signature, order/customer metadata, current session ID, currency and exact order total before marking an order paid. Duplicate webhooks are safe; unpaid/expired sessions do not create a delivery or notify a restaurant. A stale session that settles after its order was cancelled is automatically refunded, with both charge and refund recorded. Customer refund requests and Super Admin approval/rejection/Stripe processing are implemented for eligible terminal orders; a real test refund remains unverified because the isolated test order did not meet the fulfillment guard. Cancellation of a pending or paid Stripe order is blocked and must be handled through the supported refund/support workflow. Legacy COD orders stored as paid without a matching collection event are reported as unverified, not as collected. No delivery-fee schedule exists, so the existing zero-cent delivery-fee default is retained; no fee is fabricated. The restaurant commission remains unchanged at 5%. Restaurant `operatingHours` are display-only and do not control availability.

Configure `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` together in `backend/.env`; no frontend publishable key is needed because payment entry is hosted by Stripe. For local testing, start Stripe CLI forwarding to `http://localhost:4000/api/payments/stripe/webhook` and set `STRIPE_WEBHOOK_SECRET` to the CLI-provided signing secret. Use Stripe test-mode keys and test cards only until a real account has been configured and reviewed. Never put Stripe credentials in frontend variables, source control, or chat.

Run `npm run test:payment-lifecycle` and `npm run test:pickup-payment` from `backend` for isolated delivery/pickup COD, ledger immutability, owner/rider authorization, idempotency, lifecycle validation, customer/admin visibility, and payment-transition checks. These tests refuse production and non-local MongoDB hosts and drop only their randomly named disposable databases.

## Order cancellation and cash return

Cancellation is a separate lifecycle transition and does not change payment status. Customer requests require ownership and a reason and are accepted only in `PLACED`. Verified restaurant owners may cancel their own unpicked delivery orders and pickup orders before `READY`. A Super Admin may cancel otherwise eligible orders; cancelling a `READY` pickup additionally requires an explicit attestation that the food was not handed off. Pending or paid Stripe orders cannot be cancelled through this workflow while no general refund flow exists; failed Stripe orders may be cancelled. No actor may cancel after rider pickup or delivery; riders continue to use the existing delivery-failure flow.

Each cancellation creates one immutable `OrderCancellationHistory` record with the actor, reason, timestamp, prior order/delivery/assignment/payment states, cash-return state and any handoff attestation. Conditional order locks serialize cancellation with pickup cash collection. Delivery and assignment histories are retained; active offers are invalidated, rider capacity is released, and cancelled orders cannot be reassigned or advanced by a rider. Unpaid COD cancellation does not create a collection event and is excluded from outstanding-COD totals.

Cash already collected is never automatically marked refunded. Only an active Super Admin can record a cash return, after confirming the full exact COD amount was physically returned and supplying a reason. The append-only `PaymentHistory` ledger records `CASH_RETURN_CONFIRMED`; the order becomes `REFUNDED` only after that event is stored. Partial returns, unverified historical payments, online payments, and duplicate ledger events are rejected or handled idempotently. Stripe has no general customer/admin refund workflow; only a late captured charge for an already-cancelled order is automatically refunded by its webhook handler.

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/orders/:orderId/cancel` | Owning customer + CSRF | Cancel a `PLACED` order with a reason |
| `GET` | `/api/orders/:orderId/cancellation` | Owning customer | Read the immutable cancellation record |
| `POST` | `/api/restaurant-owner/orders/:orderId/cancel` | Owning verified restaurant + CSRF | Cancel an eligible unpicked order |
| `GET` | `/api/restaurant-owner/orders/:orderId/cancellation` | Owning verified restaurant | Read the cancellation record |
| `GET` | `/api/admin/orders` | Super Admin | Search/filter orders with cancellation and return summaries |
| `GET` | `/api/admin/orders/:orderId` | Super Admin | Read order, delivery, cancellation and payment audit details |
| `POST` | `/api/admin/orders/:orderId/cancel` | Super Admin + CSRF | Cancel an eligible order with a reason; ready pickups require handoff attestation |
| `POST` | `/api/admin/payments/:orderId/cash-return` | Super Admin + CSRF | Record the full COD amount actually returned |

Customer history/details/tracking, restaurant order management, and the new `/admin/orders` page display recorded cancellation and return events. Run `npm run test:order-cancellation` from `backend` for isolated customer/owner/admin authorization and lifecycle checks, assignment invalidation and rider-capacity release, audit immutability, COD cancellation, full cash-return validation/idempotency, and protection for unverified historical payment data. The test refuses production and non-local MongoDB hosts and drops only its randomly named disposable database.

Restaurant owners can add/edit/deactivate menu items and upload optional JPEG, PNG or WebP images. Menu categories are saved per restaurant and combined with legacy item categories; owners can add categories before adding products, then select saved categories in the product form. Public menus start with an `All` filter followed by category filters. Image data is signature-checked, limited to 5 MB, stored under `backend/private/menu-images/` with generated filenames, and served publicly only for approved restaurant/menu records. Existing restaurant logos/covers are returned only when image MIME types are safe; private application documents are not exposed. Replacing/removing an image does not remove older unreferenced private files.

Run the disposable catalog/cart/order integration suites with `npm run test:ordering-workflow` and `npm run test:customer-orders` from `backend`. Both refuse production and non-local MongoDB hosts and drop only their randomly named test databases. `npm run test:customer-addresses` covers the existing address and snapshot workflow using the cart-backed order API.

## Super Admin restaurant management

The following endpoints require the authenticated, active, verified `SUPER_ADMIN` session. The backend checks the user’s actual MongoDB role for each request; frontend role values are not trusted. Mutations also require the existing double-submit CSRF token. The frontend’s admin API client obtains and sends this token.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/admin/restaurants` | Paginated list, search, filters, and status totals |
| `GET` | `/api/admin/restaurants/:restaurantId` | Restaurant details and review history |
| `POST` | `/api/admin/restaurants/:restaurantId/approve` | Approve a `PENDING` restaurant |
| `POST` | `/api/admin/restaurants/:restaurantId/reject` | Reject a `PENDING` restaurant with a required reason |

List query parameters:

| Parameter | Default | Supported values |
| --- | --- | --- |
| `page` | `1` | Positive whole number up to `100000` |
| `limit` | `10` | Positive whole number up to `50` |
| `search` | — | Case-insensitive substring in restaurant name or linked restaurant-owner email; 1–100 characters |
| `status` | — | `PENDING`, `APPROVED`, `ACTIVE` (legacy), `REJECTED`, or `SUSPENDED` |

For example:

```text
GET http://localhost:4000/api/admin/restaurants?page=1&limit=10&search=owner%40example.com&status=PENDING
GET http://localhost:4000/api/admin/restaurants/651000000000000000000012
POST http://localhost:4000/api/admin/restaurants/651000000000000000000012/approve
POST http://localhost:4000/api/admin/restaurants/651000000000000000000012/reject
Content-Type: application/json

{"reason":"Required licensing details were not provided."}
```

Successful listing responses contain `success`, `message`, `data`, pagination metadata and overall status totals. Restaurant owner contact fields are limited to name, email and optional phone; password hashes, OTP data and other authentication fields are never selected. Details include the restaurant’s status, address, description, commission rate, timestamps, safe owner contact, review metadata and review history.

Only a current `PENDING` record can transition to `APPROVED` or `REJECTED`. Updates use an atomic status compare-and-set, so concurrent or duplicate actions return HTTP 409 with `error.code: "INVALID_STATUS_TRANSITION"`. Rejection reasons are trimmed and required (5–1000 characters). Invalid IDs and inputs return HTTP 400; missing records return HTTP 404. Review metadata and an embedded `reviewHistory` entry are written atomically with the status change, including the administrator ID and timestamp.

The existing `ACTIVE` status remains valid and is not migrated or rewritten. Public discovery treats both `ACTIVE` and `APPROVED` as available, so existing seeded restaurants remain visible. Admin status totals count legacy `ACTIVE` listings with approved listings. No restaurant owners, documents, or verification outcomes are created by these APIs. Restaurant review does not change owner account approval.

The management page is `/admin/restaurants`, linked from the Admin sidebar. The automated API integration command is `npm run test:admin-restaurants` from `backend`; it refuses production and non-local MongoDB hosts and uses a randomly named disposable database that it drops after the test. It does not create test accounts or alter records in the configured application database.

## Authentication

The backend exposes these endpoints under `/api/auth`:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/csrf` | Issues a short-lived CSRF cookie and returns its request token |
| `POST` | `/register` | Creates a customer account and emails an email-verification OTP |
| `POST` | `/verify-email` | Verifies the email and starts a signed-in session |
| `POST` | `/resend-otp` | Resends an email-verification or password-reset code |
| `POST` | `/login` | Signs in a verified, active account |
| `POST` | `/forgot-password` | Emails a password-reset OTP without confirming whether an account exists |
| `POST` | `/reset-password` | Verifies a reset OTP, changes the password and invalidates prior sessions |
| `GET` | `/me` | Returns the current authenticated user's public profile |
| `POST` | `/logout` | Invalidates the current user's access-token version and clears the session cookie |

Set these variables in the existing `backend/.env` file without replacing its current contents:

```text
JWT_SECRET=<a unique random value of at least 32 characters>
OTP_HASH_SECRET=<a separate unique random value of at least 32 characters>
SMTP_HOST=<SMTP host>
SMTP_PORT=<SMTP port>
SMTP_SECURE=true|false
SMTP_USER=<SMTP username, if required>
SMTP_PASSWORD=<SMTP password, if required>
SMTP_FROM=<verified sender address>
CLIENT_ORIGIN=http://localhost:3000
```

Generate the two application secrets locally with a cryptographically secure generator; never commit them. SMTP authentication fields must either both be set or both be omitted. In development, valid SMTP configuration takes priority and sends OTP email through that SMTP server. If no SMTP host, port, sender, or authentication values are configured, `npm run dev` captures OTP emails in memory instead. Read a synthetic recipient's captured messages locally at `GET http://127.0.0.1:4000/api/dev/mailbox?email=<url-encoded-email>`; the endpoint is only mounted in mailbox mode, accepts loopback connections only, retains messages for at most 10 minutes and never logs or persists OTP values. Partial SMTP configuration returns an error instead of silently falling back. For Gmail, use `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, and set `SMTP_FROM` and `SMTP_USER` to the Gmail sender address. `SMTP_PASSWORD` must be a Google App Password (requires Google 2-Step Verification), not the normal Gmail password. Store it only in the local backend environment file; never share or commit it. Production `CLIENT_ORIGIN` must list only trusted frontend origins.

Passwords are hashed with bcrypt (12 rounds). OTPs are cryptographically generated, HMAC-hashed at rest, expire after 10 minutes, allow at most five verification attempts, and have a 60-second per-account resend cooldown. Per-IP request limits also apply. Access credentials are 15-minute, HS256 JWTs in `HttpOnly` cookies; they are not returned in JSON or stored by the frontend. Mutating requests use a double-submit CSRF token. In production the cookies are `Secure` and `SameSite=None`; host the frontend/backend on trusted origins and retain credentialed CORS restrictions.

Public registration accepts only name, email, optional phone and password, and always creates a `CUSTOMER`; user-supplied roles/statuses are rejected. Email verification is separate from account status/approval. Existing user documents are not migrated or rewritten at startup; older accounts without `emailVerified` are treated as unverified, and accounts without a password hash cannot use password login until a separate reviewed process sets one. No administrator account is provisioned automatically.

If SMTP or either secret is not configured, production auth requests return a configuration error rather than simulating success. The development mailbox is enabled only by `npm run dev` when SMTP is not configured; it is unavailable in production. Rate limits are process-local; use an appropriately shared limiter before running multiple production API instances.

## Database relationships, money and indexes

- A `User` may own multiple `Restaurant` records through `Restaurant.ownerId`. Users with the `CUSTOMER` role may have multiple `Order` records through `Order.customerId`.
- A `Restaurant` has multiple `MenuItem` records and `Order` records through their `restaurantId` fields. An order stores its ordered item names and unit prices as snapshots.
- Menu categories are stored on `MenuItem.category`; there is no separate category collection.

All monetary amounts use **USD integer cents**. `MenuItem.price`, `Order.items[].unitPrice`, `Order.subtotal` and `Order.deliveryFee` are cents (for example, `$12.34` is stored as `1234`). `dollarsToCents` rounds to the nearest cent, with half-cent ties away from zero; `centsToDollars` accepts only safe integer cents. Use `backend/src/utils/money.ts` for conversions. `Restaurant.commissionRate` is a percentage, not a money amount.

The `User` schema already defines a unique `email` index. Additional indexes include `User(role, status)`, `Restaurant(status)`, `Restaurant(ownerId, status)`, `MenuItem(restaurantId, category, isAvailable)`, unique `CustomerCart(customerId)`, `Order(customerId, createdAt descending)`, `Order(restaurantId, status, createdAt descending)`, `Order(paymentMethod, paymentStatus, createdAt descending)`, a partial unique `Order(customerId, idempotencyKey)` index, and unique `PaymentHistory(idempotencyKey)` plus `PaymentHistory(orderId, occurredAt)` indexes. The schemas contain no GeoJSON location field, so no geospatial index is created. The new indexes do not require deleting records.

No existing database values are converted automatically. Existing records written under the former dollar-value convention need an explicit, reviewed migration before using the cents-based fields: back up the database, convert `MenuItem.price`, `Order.items[].unitPrice`, `Order.subtotal` and `Order.deliveryFee` from dollars to cents, then verify the results. Do not run that migration as part of application startup or seeding.

## Development seed data

Run this manually from PowerShell in a local development environment:

```powershell
cd backend
$env:NODE_ENV = "development"
npm run seed:dev
```

The seed command is never run by the server, refuses non-development mode and non-local MongoDB hosts, and only inserts records with stable IDs when they are absent. It creates a passwordless development restaurant-owner fixture because `Restaurant.ownerId` is required, plus sample restaurants and menu items; it does not create customer/admin accounts or orders. Re-running it skips matching seed records and never updates or deletes existing records.

## Super Admin dashboard

The admin API is available only to an authenticated, active, email-verified `SUPER_ADMIN`. Administrator authorization is checked against the current MongoDB user record; browser-supplied roles are not trusted.

### Provisioning the first administrator

Provisioning is a manual backend CLI operation, never an application-startup or public-API action. From PowerShell:

```powershell
cd backend
npm run admin:provision
```

Enter the email at the prompt, then enter and confirm the password using the hidden terminal prompt. The CLI validates the email and password, requires typing `VERIFY:<email>` to attest control of the address, hashes the password using the existing bcrypt utility, and creates an active `SUPER_ADMIN`. This manual operator attestation is not email OTP verification. The command refuses non-local MongoDB hosts outside production and refuses to create another administrator if one already exists.

For automation, credentials may instead be supplied to the command process using `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD`; the command consumes and removes the password from its own process environment. Never put these values in source control, `.env` files, terminal transcripts, chat, or logs. It also accepts optional `SUPER_ADMIN_NAME`. In production, additionally provide `--confirm-production` and use a protected deployment secret mechanism. Production admin sign-in still requires the existing authentication secrets (`JWT_SECRET` and `OTP_HASH_SECRET`) to be configured; SMTP is not used by the dashboard.

If the sole existing administrator is active and verified but has lost access, run:

```powershell
npm run admin:provision -- --reset-existing admin@example.com
```

Supply the same existing address and a new password at the hidden prompt, then type `RESET:<email>` when asked. This explicit recovery procedure updates only that account's password hash and increments `tokenVersion` to invalidate existing sessions. It cannot change the administrator email or recover an inactive/unverified account. For ambiguous data, stop and inspect the database through the approved operator process; do not delete, demote, or recreate accounts as a shortcut. In production, also pass `--confirm-production`.

The User schema creates a partial unique index that permits at most one `SUPER_ADMIN`. Before deploying this index against an existing database, confirm it does not already contain multiple administrators; index creation will fail rather than remove or modify duplicate records.

### Admin dashboard API

`GET /api/admin/dashboard/summary` requires the existing authenticated session cookie and returns real MongoDB counts only. Requests without a valid session receive `401`; authenticated users who are not active, verified Super Admins receive `403`.

```text
GET http://localhost:4000/api/admin/dashboard/summary
```

Example response:

```json
{
  "success": true,
  "message": "Dashboard summary retrieved successfully.",
  "data": {
    "totalCustomers": 0,
    "totalRestaurantOwners": 1,
    "totalRiders": 0,
    "totalRestaurants": 3,
    "activeRestaurants": 3,
    "pendingRestaurants": 0,
    "totalOrders": 0,
    "recentActivity": []
  }
}
```

The example shows the current local development counts and is illustrative; the endpoint computes current values from MongoDB. Recent activity includes at most five actual latest orders, and is empty when there are none. User credentials, tokens, OTP metadata and private user fields are not returned. The responsive frontend is available at `/admin/login` and `/admin/dashboard`. The admin navigation's unimplemented sections are visibly disabled.

### Homepage content and design

The customer homepage uses the shared emerald design tokens and responsive marketplace layout in `frontend/app/design-system.css`, `frontend/app/page.tsx`, and `frontend/app/HomePage.module.css`. It combines the shared navigation, a searchable food/restaurant hero, Admin-managed promotional banners and categories, available menu items, real restaurant listings, ordering steps, the existing guest account callout, optional video playlist, new-restaurant rail, and footer. It does not show fabricated ratings, discounts, testimonials, app-download links, or newsletter signups.

Super Admins manage homepage content from `/admin/homepage`. The editor controls hero/search copy and image, promotion images and links, category tiles, guest banner, featured/explore headings, restaurant discovery copy, the three ordering steps, footer text, and the existing video playlist. Text and category/step content are persisted in the homepage `SiteSettings` MongoDB record and delivered through the public settings endpoint. The API defaults and frontend fallback use the same hero wording; saved administrator content remains authoritative.

Upload a JPEG, PNG, or WebP hero/reorder image up to 10 MB. The image is used in the hero composition and optional reorder banner, not as a full-cover background. Image bytes are stored in the private `platform-assets` document-storage namespace, and the active image reference is persisted in MongoDB.

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| `GET` | `/api/site-settings/homepage` | Public | Read homepage content and hero image URL |
| `GET` | `/api/site-settings/hero` | Public | Read the current hero image URL, or `null` when unset |
| `GET` | `/api/site-settings/hero-image` | Public | Serve the active hero image |
| `PATCH` | `/api/admin/site/homepage` | Super Admin with `platform.settings` + CSRF | Validate and save homepage content |
| `PATCH` | `/api/admin/site/hero-image` | Super Admin with `platform.settings` + CSRF | Upload and replace the homepage hero image |

## Super Admin rider management

`/admin/riders` provides the rider list, masked identity summary, detail modal, document viewer, and review controls. A rider profile is separate from `User`; existing rider users are preserved and a profile is created only by a real rider onboarding workflow or an explicit migration. This task does not invent rider registrations or documents.

Protected API endpoints:

```text
GET  /api/admin/riders?page=1&limit=10&search=driver&status=PENDING
GET  /api/admin/riders/availability?availability=ONLINE
GET  /api/admin/riders/:riderId
GET  /api/admin/riders/:riderId/history
GET  /api/admin/riders/:riderId/documents/:documentId
POST /api/admin/riders/:riderId/approve
POST /api/admin/riders/:riderId/reject
POST /api/admin/riders/:riderId/suspend
POST /api/admin/riders/:riderId/reactivate
```

Reject and suspend mutations require `{"reason":"..."};` rejection/suspension reasons must be 5–1000 characters. Approve and reactivate accept optional `{"notes":"..."}` verification notes. Every mutation requires the existing CSRF header and authenticated Super Admin session. Status transitions are atomic and conflicting transitions return HTTP 409.

Identity documents are private. No public frontend/static route is configured. Document references contain generated IDs and metadata only; storage paths are selected out of normal API responses and document downloads. Local development files use `backend/private/rider-documents/` outside the frontend. Only JPEG, PNG, WebP and PDF files up to 10 MB are accepted; MIME types and file signatures are checked, names are sanitized, and document contents are never logged. Rider registration and application resubmission upload documents; no paid cloud storage is configured.

All review and document-view actions can be recorded in `AdminAuditLog`. Audit entries exclude password/OTP values and document contents. Rider review history is also stored on `RiderProfile` for the same profile.

Run the isolated API suite:

```powershell
cd backend
npm run test:admin-riders
```

The test refuses production and non-local MongoDB hosts, creates only disposable database records and a disposable private test file, and drops the test database and file on completion.

This is a starter scaffold, not a finished production platform. Online payments, refunds, pickup cash reconciliation, maps/GPS, wallets, paid storage, and deployment hardening remain separate future work.

## Role-Based Access Control

The backend defines centralized permissions in `backend/src/utils/permissions.ts`. Database roles remain backward-compatible:

- `CUSTOMER`
- `RESTAURANT_OWNER` for existing records, with the additive `RESTAURANT` role for future canonical restaurant accounts
- `RIDER`
- `SUPER_ADMIN`

`RESTAURANT_OWNER` and `RESTAURANT` both map to the canonical `RESTAURANT` permission role. Super Admin, customer, restaurant, and rider permission groups cover the future areas listed by the platform: profiles, addresses, orders, menus, availability, deliveries, earnings, support, reporting, audit logs, and account management.

Protected routes use `authenticate`, `authorizeRoles`, and `authorizePermission`. The authenticated database user, not JWT claims or request fields, determines authorization. `GET /api/auth/rbac` returns the canonical role and its permission list to authenticated users.

Ownership helpers are in `backend/src/middleware/ownership.ts`:

- `requireResourceOwnership(param)` protects user/customer-owned resource IDs.
- `requireRestaurantOwnership(getOwnerId)` is for future restaurant profile, menu, order, earnings, and support endpoints.
- `requireRiderOwnership(getRiderUserId)` is for future rider profile, assignment, earnings, document, and support endpoints.

These helpers are not replacements for route-specific authorization and must receive a database-derived owner ID. They do not replace the existing Super Admin route protection.

Public registration rejects any `role` or `status` supplied in the request body and always creates a customer server-side. There is no public role-change endpoint. Privileged role changes require a separately reviewed, server-authorized workflow; existing registration and user records are not rewritten by RBAC startup code.

Frontend helpers in `frontend/utils/rbac.ts` provide canonical role and role-check helpers. The account page redirects Super Admin sessions to `/admin/dashboard`. Existing admin dashboard, restaurant, and rider pages retain their database-backed backend protection and session checks.

Run the isolated RBAC suite with:

```powershell
cd backend
npm run test:rbac
```

The suite refuses production and non-local MongoDB hosts and drops its disposable test database after testing.

## Rider onboarding

Rider registration, verification, and availability reuse the existing authentication and OTP implementation.

```text
POST /api/auth/rider/register
POST /api/auth/rider/verify-email
GET  /api/rider/dashboard
GET  /api/rider/availability
PATCH /api/rider/availability
POST /api/rider/application
GET  /api/rider/documents/:documentId
GET  /api/rider/deliveries
GET  /api/rider/deliveries/current
POST /api/rider/deliveries/:deliveryId/cod-collection
```

Public rider registration creates a PENDING `RIDER` user and PENDING `RiderProfile`. It requires the rider's personal information, address, date of birth, CNIC, license, vehicle details, and all five verification documents. The CNIC and vehicle registration numbers are stored privately and masked in normal APIs.

The frontend registration page is `/rider/register`; verified riders are redirected to `/rider/dashboard`. PENDING, REJECTED and SUSPENDED riders may view their account/application but cannot use delivery operations. APPROVED riders receive the account status ACTIVE and profile status APPROVED. Rejected riders receive the mandatory reason and may resubmit through the rider application endpoint.

Rider documents use the private storage interface, generated filenames and IDs, private/no-store responses, type and 10 MB limits, and Super Admin/rider-only authorization. Actual JPEG, PNG, WebP and PDF signatures are checked before storage.

Availability defaults to OFFLINE and is stored on `RiderProfile`. Only the authenticated rider may switch between OFFLINE and ONLINE; the server also requires an approved profile, active account, verified email, all five required documents, and an unexpired license before allowing ONLINE. BUSY is reserved for future assignment logic. Suspension, rejection, or an ineligible account forces availability OFFLINE. Super Admins can view availability summaries and filter/search riders in `/admin/riders`, but cannot set a rider's availability.

SMTP settings remain `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, `SMTP_USER`, and `SMTP_PASSWORD`. The existing environment has no SMTP configuration; real email delivery was not claimed or tested. The isolated suite uses a temporary loopback SMTP capture server.

Run:

```powershell
cd backend
npm run test:rider-onboarding
npm run test:rider-availability
```

## Delivery database foundation

The `Delivery` model separates delivery and assignment statuses from the existing `Order.status`. Active deliveries are unique per order and per eligible assigned rider; version-key compare-and-swap updates are available for future concurrent transitions. `AssignmentHistory` records unique attempts, blocks arbitrary model-level updates/deletions, and allows status/timestamp changes only through a guarded compare-and-swap transition helper. Assignment and delivery workflows are integrated with persistent in-app notifications.

Defaults are configured by `DELIVERY_ASSIGNMENT_TIMEOUT_SECONDS` (60 seconds) and `DELIVERY_MAX_ASSIGNMENT_ATTEMPTS` (3 attempts). Invalid non-positive or non-integer values fail explicitly. The assignment-history test uses a disposable local database; transaction rollback is tested only when MongoDB reports replica-set or sharded transaction support.

```powershell
cd backend
npm run test:delivery-models
```

## Restaurant owner onboarding

Owner registration and verification use the existing JWT, bcrypt, OTP, and SMTP systems. The dedicated registration and verification endpoints are:

```text
POST /api/auth/restaurant-owner/register
POST /api/auth/restaurant-owner/verify-email
POST /api/auth/resend-otp
GET  /api/restaurant-owner/dashboard
POST /api/restaurant-owner/application
PATCH /api/restaurant-owner/profile
GET  /api/restaurant-owner/documents/:documentId
GET  /api/restaurant-owner/sales?days=30
```

The owner registration request includes owner name, normalized email, phone, strong password and confirmation, restaurant name/address/description, contact details, cuisine category, operating hours, and optional private base64 document inputs for logo, cover, business registration, and owner identity.

Registration creates a `RESTAURANT_OWNER` account with `PENDING` status and an unverified email. It creates one PENDING restaurant record associated with that owner and stores private document metadata outside the frontend. Email verification uses the existing 6-digit OTP infrastructure. The restaurant remains PENDING until Super Admin approval.

Approved owners receive an `ACTIVE` account and `APPROVED` restaurant. Rejected owners receive `REJECTED` account and restaurant status. Rejection requires a reason. A rejected owner may resubmit the application through `POST /api/restaurant-owner/application`; successful resubmission returns both account and restaurant to PENDING. Suspended owners cannot submit applications.

Approved owners can update restaurant profile fields, image assets, and weekly opening-hour display through `PATCH /api/restaurant-owner/profile`; choosing a logo or cover in the dashboard uploads it immediately. Image bytes are stored in private restaurant-document storage while MongoDB stores their metadata and references; public restaurant pages use the returned image URLs for approved restaurants. Administrator-controlled approval status is not owner-editable. The availability switch controls whether restaurants accept cart additions and new checkout orders. Weekly hours are displayed information; they do not automatically change availability. The sales summary supports 7- and 30-day periods and includes non-cancelled order subtotals, payment-method/order-value totals, delivery-vs-pickup counts, sales by item category, top five products, and five recent orders. COD collected and returned amounts come from confirmed append-only payment-ledger events; outstanding COD includes only orders still marked unpaid or pending. Order value includes delivery fees, while order subtotal does not. Stripe-hosted online checkout is implemented and test-mode Checkout was verified; production payment configuration is not verified. Order acquisition/referral sources are not tracked.

Super Admin restaurant details include owner email verification, restaurant contact details, cuisine, operating hours, document metadata, review history, and secure document access:

```text
GET /api/admin/restaurants/:restaurantId/documents/:documentId
```

Private restaurant documents are stored using the private storage interface below `backend/private/restaurant-documents/` by default. They are not served from a public frontend folder and require authenticated Super Admin or relevant-owner authorization. Local storage accepts JPEG, PNG, WebP, and PDF files up to 10 MB, verifies content signatures and uses generated filenames.

### Private document storage configuration

The backend uses a local filesystem provider behind a typed private-document storage interface. In development, the default root is `backend/private/`; the `restaurant-documents/` and `rider-documents/` subdirectories and existing generated filename references are preserved. In production, the backend fails startup unless `PRIVATE_DOCUMENT_STORAGE_ROOT` is configured with an absolute path. Configure it through the deployment environment (do not commit it to an environment file) and mount a persistent, access-restricted volume at that path. The root must be outside frontend assets and contain the two document subdirectories.

Changing the configured root does not move or migrate existing files. To preserve current references, mount the existing directory at the same path or plan a separate, verified copy-and-cutover migration; the application does not modify existing files or database references. No public file URLs are generated. Restaurant logos/covers retain their existing approved-restaurant image API behavior; identity and verification documents remain available only through their protected owner/rider/admin endpoints.

Application-level encryption-at-rest is not implemented. Production infrastructure must provide encrypted persistent storage, centrally managed and rotated encryption keys, encrypted backups with separately protected keys, strict service/operator access controls, retention and deletion policies, and tested backup restoration. Local filesystem storage alone does not provide durability, encryption, or backup guarantees. Run `npm run test:private-document-storage` from `backend` for isolated provider, validation, configuration and failure-handling tests.

## Backup and disaster recovery foundation

The backend has no scheduled backup service. The controlled CLI below creates a paired backup bundle containing one MongoDB database archive and the complete configured private document root. The current MongoDB models are stored in the selected database; `mongodump` captures its collections and indexes. Each bundle has a unique ID, UTC timestamps, collection counts, a SHA-256 digest for the database archive, and a document manifest containing relative paths, file sizes and SHA-256 digests. The manifest is not signed: checksums detect accidental corruption but do not protect against a maliciously altered bundle.

### Prerequisites and backup

Install the free [MongoDB Database Tools](https://www.mongodb.com/try/download/database-tools) using the official instructions and make `mongodump` and `mongorestore` available on `PATH`. Do not install them as part of application dependency installation. The CLI reads `MONGODB_URI` from the process environment or the existing backend dotenv configuration and requires `BACKUP_DATABASE` to identify exactly one database. It never prints the URI. MongoDB tools receive it through a short-lived, mode-restricted temporary config file rather than a command-line argument; OS ACLs for the temporary directory must also be restricted.

Create the destination parent directory first and ensure it is on approved encrypted storage before considering its contents secure:

```powershell
Set-Location backend
$env:BACKUP_DATABASE = "food_delivery"
npm run backup:recovery -- backup "E:\protected-backups"
```

In `NODE_ENV=production`, the command also requires `--confirm-encrypted-destination`. This is an operator attestation, not automatic encryption detection. The command refuses to overwrite a bundle, checks database collection counts before and after the dump, copies documents only after the database archive is written, and verifies all recorded checksums. A count change aborts the backup. These checks do not make MongoDB and filesystem snapshots transactional or detect all concurrent edits.

Pause application writes that create or change document references for the full backup window (including onboarding, resubmission, administrative document actions and database writes). Take a coordinated storage/database snapshot or maintenance window where possible. Without quiescing writes, the database archive and file copy may represent different moments: a restored reference could be missing its file, or the bundle may contain unreferenced files. The application currently has no document deletion workflow, but filesystem changes outside the application must also be paused.

### Verify and restore

Verify a completed bundle before storing or restoring it:

```powershell
npm run backup:recovery -- verify "E:\protected-backups\food-delivery-<backup-id>"
```

Restore only creates a new, empty database named `food_delivery_restore_<12-32 hex characters>` and a new document directory. It refuses to restore into the manifest's source database, requires the exact target name as confirmation, verifies the entire bundle first, and never uses MongoDB's `--drop` option. The selected MongoDB credentials must have access to the target database. Run this only against an explicitly approved recovery environment:

```powershell
$restoreDb = "food_delivery_restore_0123456789abcdef"
npm run backup:recovery -- restore `
  "E:\protected-backups\food-delivery-<backup-id>" `
  $restoreDb `
  "E:\recovery\private-documents" `
  --confirm-target $restoreDb
```

The document target must be absolute, not already exist, and be separate from both the backup and configured private storage root. Restore verifies file counts, directory structure, sizes and checksums. The database restore verifies collection counts and that non-empty collections contain representative records. It leaves a failed explicitly confirmed database target for operator inspection rather than automatically dropping it; do not use that target until a complete verification succeeds. After recovery, perform application-level checks on representative synthetic or approved records and ensure database references resolve to the restored document files before cutover.

### Encryption, retention and recovery targets

Encryption is **not implemented or verified by this CLI**. Enable and verify encryption on the backup destination before production use (for example, encrypted volumes/filesystems using the operating system or storage provider). Keep encryption keys separate from backup files, restrict who can access both, document key rotation and retain a tested recovery copy of the necessary keys separately. Encrypt off-site copies and protect the manifest and MongoDB archive to the same standard as the document files. Do not treat checksums, filesystem permissions, or the production confirmation flag as encryption.

Proposed policy, pending operational approval and testing:

| Backup cadence | Retain |
| --- | --- |
| Daily | 14 days |
| Weekly | 8 weeks |
| Monthly | 12 months |

Keep at least one encrypted off-site copy, alert an operator on backup or verification failure, and securely delete expired copies using the storage provider's documented deletion process (including replicas and snapshots). A proposed initial target is **RPO ≤ 24 hours** and **RTO ≤ 4 hours**. These are targets only; they are not demonstrated service levels until scheduling, backup duration, data volumes, access recovery and full restoration are tested.

Recovery checklist:

1. **Database corruption or accidental deletion:** preserve the affected system for investigation; verify the newest suitable bundle; restore to a new disposable database; validate counts and application-level records; plan a reviewed connection-string cutover. Daily dumps do not provide point-in-time recovery.
2. **Private-document loss:** restore the matching bundle's document tree to a new directory, verify its manifest, then confirm document references before redirecting the configured storage root.
3. **Server/container replacement:** provision a new restricted, encrypted persistent volume; restore both database and documents from the same bundle; configure deployment environment values without placing secrets in source control; verify health and authorized document access before traffic.
4. **Failed deployment:** roll back application code only when compatible with the restored schema; restore data only to a new database and directory first. Never overwrite the active database or private storage as an unreviewed rollback shortcut.
5. **Key loss or rotation:** follow the separately stored key recovery procedure before attempting to decrypt backups; retain old keys until every backup that depends on them has expired and restoration has been tested.

`npm run test:backup-recovery` exercises document backup/restore and failure handling using temporary synthetic files. MongoDB backup/restore requires the official Database Tools; availability and live recovery-test results are reported with each audit. No automated schedule, off-site replication, encryption verification, point-in-time recovery, external alert provider or production restore was introduced by this foundation.

The frontend pages are `/restaurant/register` and `/restaurant/dashboard`. Existing `/verify-email` recognizes restaurant-owner registrations and redirects verified owners to the owner dashboard.

SMTP variables remain the existing `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, `SMTP_USER`, and `SMTP_PASSWORD` settings. If SMTP is not configured, owner registration and OTP resend return a configuration/delivery error rather than claiming delivery succeeded. Real delivery was not tested with the user's SMTP credentials because no SMTP credentials are configured. The automated suite uses an isolated loopback SMTP capture server and passed local email/OTP delivery testing.

Run the isolated owner suite:

```powershell
cd backend
npm run test:restaurant-owner
```

The suite refuses production and non-local MongoDB hosts, uses disposable accounts and restaurants, captures OTP emails through a temporary loopback SMTP server, and drops the test database and private test files.

## In-app notifications

Notifications are persisted in MongoDB and delivered in real time through Socket.IO when the recipient is connected. The socket handshake uses the existing `biteway_access` cookie and revalidates the current user, role, account status, email verification, token version, and JWT expiry. Room membership is derived on the server; clients cannot join arbitrary rooms. Notification history remains available through the REST API when sockets are unavailable.

```text
GET   /api/notifications?page=1&limit=20&read=false
PATCH /api/notifications/:notificationId/read
POST  /api/notifications/read-all
```

All endpoints require authentication. Mutations also require the existing CSRF token. Responses contain recipient-owned notification content, unread counts, and pagination; cross-user IDs return not found. Notifications are immutable apart from read state, deduplicated per recipient and event, and do not include delivery addresses or payment credentials.

The customer, restaurant owner, rider, and Super Admin dashboards include a notification bell and center. The client polls every 60 seconds only while the socket is disconnected; reconnecting refreshes persistent history to recover missed events. In-app notifications are the only delivery channel currently enabled. Email, SMS, and push may be integrated later through separately configured providers; no external messaging service is activated by this feature.

Run the isolated notification suite with `npm run test:notifications` from `backend`. It requires a local MongoDB connection, refuses production/non-local database hosts, uses a uniquely named disposable database, and drops only that database.

## Production operations and deployment preparation

### Health, logs and alerts

The existing `GET /api/health` response is preserved. `GET /api/health/live` is a liveness probe; `GET /api/health/ready` returns 200 only while MongoDB responds to a ping, private document storage is readable/writable, and shutdown has not started. Readiness failures return a generic 503 without revealing dependency details.

Backend output is newline-delimited structured JSON. HTTP request records include a validated/generated `X-Request-ID`, method, Express route template, response status and duration; request bodies, query strings, cookies, tokens, user identifiers, document contents and client IP addresses are not logged. Secret-like fields, MongoDB URIs and filesystem paths are redacted. Pass a UUID in `X-Request-ID` to correlate a request with server logs; invalid values are replaced.

The built-in alert adapter writes thresholded operational alerts to the same local structured logs. It signals repeated API 5xx responses, repeated 401/403 responses, MongoDB connection failures, private-storage errors, backup CLI failures, assignment polling errors, and shutdown failures. Configure `ALERT_THRESHOLD` (default `5`), `ALERT_WINDOW_MS` (default `60000`), and `ALERTS_ENABLED` (`false` disables alerts). This is **not** an external monitoring or paging integration: production must ship logs to an access-controlled log service and configure independent uptime, backup-failure and on-call alerts. The test adapter is exercised by `npm run test:operational-foundation` in `backend`.

### Security and proxy configuration

Production `CLIENT_ORIGIN` must list one or more exact HTTPS frontend origins; wildcard origins are rejected. Production startup also requires the existing 32-character `JWT_SECRET` and `OTP_HASH_SECRET`, an explicit `TRUST_PROXY_HOPS`, and the absolute `PRIVATE_DOCUMENT_STORAGE_ROOT`. Set `TRUST_PROXY_HOPS=1` only when there is exactly one trusted reverse proxy and network rules prevent clients from reaching the backend directly; otherwise use the actual trusted hop count. Never set Express proxy trust to `true`. Restrict access to MongoDB, the private-document volume, backups, logs and deployment secrets.

The frontend middleware applies a nonce-based Content Security Policy, frame/content/referrer/permissions headers, and HSTS only when a production HTTPS request is detected. The policy allows the existing Google Fonts assets and the configured API/Socket.IO origins. Backend Helmet uses `Cross-Origin-Resource-Policy: same-site` so same-site frontend/API subdomains can load approved restaurant images without permitting cross-site embedding of private documents. Deploy the frontend and API on the same site (or proxy the API under the frontend origin); a cross-site API requires a separately reviewed resource policy. `NEXT_PUBLIC_API_BASE_URL` is a public, build-time frontend setting; production must use an HTTPS API origin and the frontend image must be rebuilt if it changes. Production backend CORS must exactly match the frontend origin. The application currently uses process-local rate-limit counters and in-process Socket.IO rooms and assignment polling: deploy exactly one backend process/replica. Multi-instance deployment is unsupported until a shared rate-limit store, Socket.IO adapter, and coordinated single-leader assignment poller are designed and tested. If an ALB or other proxy is used, restrict backend ingress to that proxy.

Access tokens remain short-lived JWTs and account `tokenVersion` supports revocation. No new authentication or session mechanism is introduced here. Existing API authorization, CSRF, route-level rate limits and Socket.IO authentication remain application controls; browser and integration tests do not replace an independent penetration test or a review of production identity configuration.

### Container build and non-deploying CI

The backend and frontend have separate multi-stage Dockerfiles. Both runtime images use a non-root identity; the backend image does not include local private documents or environment files. The frontend image requires an HTTPS `NEXT_PUBLIC_API_BASE_URL` build argument and uses Next.js standalone output and copies `public/` assets into the runtime image. The backend image sets `PRIVATE_DOCUMENT_STORAGE_ROOT=/app/private` and declares `/app/private` as a volume; production deployments should replace or mount that volume with persistent, access-restricted encrypted storage and keep `PRIVATE_DOCUMENT_STORAGE_ROOT` pointed at the mounted absolute path.

Example build commands:

```powershell
docker build -f backend/Dockerfile -t biteway-api backend
docker build -f frontend/Dockerfile --build-arg NEXT_PUBLIC_API_BASE_URL=https://api.example.com -t biteway-web frontend
```

Runtime configuration is injected by the deployment secret/configuration manager, not baked into images. At minimum configure `NODE_ENV=production`, `MONGODB_URI`, `JWT_SECRET`, `OTP_HASH_SECRET`, an exact HTTPS `CLIENT_ORIGIN`, `TRUST_PROXY_HOPS`, and `PRIVATE_DOCUMENT_STORAGE_ROOT`; configure SMTP if registration/OTP email is required. Terminate TLS at a trusted proxy, set restrictive network rules, mount encrypted persistent document storage, and confirm `/api/health/ready` before routing traffic. Do not use the example domain or placeholder values as production settings.

The `.github/workflows/ci.yml` workflow is non-deploying and has read-only repository permissions. It runs TypeScript/build checks, regression suites against a fresh MongoDB service with synthetic credentials, and builds both container images. It does not access production data or use repository secrets. GitHub-hosted CI may consume the repository/account's included minutes and storage; any usage beyond the account's free allowance can be billable. The workflow has not been run from this workspace; review repository Actions policy and quota before enabling it.

### AWS options, costs and release constraints

No AWS account, cloud resource, hosted database, paid service or deployment was created or contacted for this task. A comparatively simple option is one appropriately sized EC2/Lightsail virtual machine running the two separate containers behind a TLS reverse proxy, with the private volume mounted persistently and MongoDB hosted separately or on a carefully managed existing service. This keeps the current single-process assumptions but leaves patching, availability, volume recovery and backups to the operator. Small single-instance hosts can be in the **tens of US dollars per month** before a separate managed MongoDB service, email delivery, domain, substantial storage, data transfer and backups; a machine large enough for the app plus an on-host database can cost more and still has a single failure domain.

An AWS-managed topology (for example separate ECS/Fargate services, an Application Load Balancer, ECR, CloudWatch, encrypted persistent document storage and a managed MongoDB-compatible database) has more operational controls but usually starts in the **tens to low hundreds of US dollars per month before managed MongoDB, email and higher data/backup usage**. NAT gateways, load balancers, public IPv4, logs, snapshots, database capacity and egress can each add charges. Exact totals depend on region, uptime, request/transfer volume, retention and current account eligibility; calculate them in the AWS Pricing Calculator before approval. Free-tier eligibility is account- and time-dependent and is not a production durability, encryption, or backup guarantee. A no-cost development MongoDB tier must not be treated as a verified production recovery solution.

Before any production release, verify: backup tools and a full paired database/document restore into new targets; encrypted storage and backups with separately recoverable keys; retention/off-site copies and alerts; the persistent-volume mount and access policy; TLS/CORS/proxy origin configuration; secret injection; one-backend-replica enforcement; SMTP delivery if required; tested startup/readiness/shutdown; and a reviewed rollback plan. Database and private-document backups are not transactionally consistent without quiescing writes. Database restore, cloud configuration, encryption, external monitoring/paging, failover, multi-instance behavior and production performance have not been verified by this task.

For isolated observability/security-header/API smoke checks run `npm run test:operational-foundation` from `backend`. The full frontend and backend production builds and all regression suites should be run before release; see this task's completion report for the exact commands executed and any unavailable checks.

### Production Routing Provider Options

The configured `NEXT_PUBLIC_OSRM_ROUTING_URL=https://router.project-osrm.org` is a public demo server with no SLA and must not be used in production. `validateProductionRoutingConfig()` in `frontend/services/routingService.ts` rejects empty, non-HTTPS, credential-bearing, or `router.project-osrm.org` URLs. Before production deployment, configure one of:
- **Self-hosted OSRM / Valhalla / GraphHopper** (Docker/VM): No per-request API fee or third-party coordinate sharing; requires ~4–16 GB RAM depending on region extract and operator maintenance (~tens of USD/month for VM/container). No external API key required.
- **Mapbox Directions API / Google Routes API**: Managed SLA and global coverage; requires server/client API key with domain/IP restrictions and incurs per-request usage billing beyond free tiers. Review provider data-retention and privacy terms before enabling.

### Stripe Live Dashboard Setup Steps

1. In Stripe Dashboard (**Live mode**), register `https://<api-domain>/api/payments/stripe/webhook` for exact events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `checkout.session.async_payment_failed`, and `refund.updated`.
2. Provision `STRIPE_SECRET_KEY` (`sk_live_...`) and `STRIPE_WEBHOOK_SECRET` (`whsec_...`) together in the production secret manager only (never in `.env` files committed to Git or `NEXT_PUBLIC_*` frontend variables).
3. Verify raw-body signature validation returns `HTTP 400` on invalid signatures and `HTTP 200` on signed live webhook probes before enabling live checkout.

### Final Independent Audit Status (2026-12-09)

- **Verified (`PASS`):** `42/42` backend suites, backend & frontend production builds, `0` `npm audit --omit=dev` vulnerabilities, Playwright RBAC/isolation/location-withdrawal/map E2E.
- **Blocked / Not Run:** External inbox email receipt (`BLOCKED`), Stripe Live Dashboard setup (`BLOCKED`), production routing provider (`BLOCKED`), physical mobile GPS device test (`NOT RUN`), cloud deployment & live backup-restore drill (`NOT RUN`).
- **Verdict:** **NOT PRODUCTION READY**.

### Pakistan Marketplace Payment Gateway Readiness

- **COD:** Verified independent of online payment (`test:cod-order-workflow`, `test:payment-lifecycle`, `test:pickup-payment`).
- **Online Gateway Adapter:** Before integrating **Safepay**, **NIFT ePay**, or **Avanza Premier (PayFast)**, extract a provider-independent `PaymentProviderAdapter` (session creation, raw-body webhook signature verification, idempotent event normalization, refund execution) and extend `PaymentHistory.currency` / `Order` to support `PKR` alongside `USD` while keeping Stripe test-mode intact. Do not integrate any gateway until merchant KYC/onboarding is approved and credentials are provisioned in the secret manager.

### Final UI/UX, Responsive & 4-Role E2E Status (2026-12-09)

- **Verified (`PASS` / `FIXED AND RETESTED`):** One-screen `/login` and zero horizontal overflow across all 10 desktop/tablet/mobile viewports; safe `?next=` preservation across `/register` → `/verify-email` with open-redirect blocking (`frontend/services/authRedirect.ts`); 4-role Playwright E2E (Customer COD order → Owner acceptance/prep/ready → Rider online/pickup/deliver/COD collection → Super Admin dashboard); `42/42` backend suites; backend & frontend builds; `0` `npm audit --omit=dev` vulnerabilities.
- **Verdict:** **NOT PRODUCTION READY** (external email inbox receipt, Stripe Live setup, production routing provider, physical mobile GPS, cloud deployment/restore drill, and Pakistani gateway onboarding remain blocked/not run).

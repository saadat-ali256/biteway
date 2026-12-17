# BiteWay API additions

All amounts are integer USD cents. Existing API authentication and CSRF conventions remain in force.

## Create an order

`POST /api/orders` — authenticated customer, CSRF required.

```json
{
  "type": "DELIVERY",
  "addressId": "owned-saved-address-id",
  "paymentMethod": "STRIPE",
  "idempotencyKey": "unique-key-for-this-checkout"
}
```

`addressId` is required for delivery and omitted for pickup. The API reads the customer's saved cart, validates menu availability and calculates prices itself. A Stripe order remains pending and is not operationally visible until the signed webhook confirms payment; delivery creation and restaurant notification happen after confirmation.

Delivery may include an explicitly opted-in, one-time `deliveryLocation` separate from the saved address:

```json
{ "deliveryLocation": { "latitude": 40.7128, "longitude": -74.006 } }
```

Coordinates are validated and shared only with the owning customer and assigned rider during an active delivery. They are deleted when delivery ends or can be removed by the customer; a TTL index expires abandoned location records after 24 hours, extended while the active tracking page is polled.

## Rider location consent and updates

- `PATCH /api/rider/location-consent` — authenticated rider, CSRF required; body is `{ "enabled": true }` or `{ "enabled": false }`. Enabling requires an active, approved rider who is online or on an active delivery.
- `POST /api/rider/location` — authenticated rider, CSRF required; body contains numeric `latitude` and `longitude`. Updates are accepted only while sharing is enabled and the rider is online/busy; the server limits writes to one per 10 seconds.

Going offline disables consent and clears the stored point. Customer tracking returns only a fresh rider point (at most two minutes old) during an active accepted delivery. `DELETE /api/orders/:orderId/delivery-location` lets the owning customer withdraw a previously shared point at any time.

Customer tracking receives authenticated Socket.IO order-status and consented rider-location events, with a 15-second HTTP polling fallback. Location events are sent only to the customer who owns the order while the assigned delivery is active. Map and road ETA are only requested after the customer explicitly chooses “Show map and ETA”; this sends the two consented coordinates to OpenStreetMap and the configured OSRM-compatible routing URL. Configure `NEXT_PUBLIC_OSRM_ROUTING_URL` for the free routing endpoint. Public demo endpoints are not production-SLA services.

## Restaurant coordinates and dispatch

- `PATCH /api/admin/restaurants/:restaurantId/location` — Super Admin with restaurant-management permission, CSRF required. Supply `{ "latitude": 40.7128, "longitude": -74.006 }`; sending both values as `null` clears the location. Coordinates must be verified map-pin values and are recorded in the admin audit log.
- Automatic assignment ranks eligible online riders by straight-line distance from the restaurant when the restaurant has coordinates and riders have opted-in, fresh location points. If restaurant coordinates or fresh rider points are unavailable, the existing workload/fairness ranking is used. It does not geocode addresses or invent locations.

## Start or resume hosted Checkout

`POST /api/orders/:orderId/checkout` — authenticated owning customer, CSRF required. The request body is empty. The API verifies ownership, reads the stored order total, and responds:

```json
{
  "success": true,
  "message": "Secure payment session is ready.",
  "data": {
    "orderId": "order-id",
    "status": "PENDING",
    "url": "https://checkout.stripe.com/..."
  }
}
```

The browser must redirect to this hosted Stripe URL. A null URL means payment is already confirmed/processing; check the owned order endpoint. No card details or client-supplied amount are accepted.

## Stripe webhook

`POST /api/payments/stripe/webhook` — Stripe provider only; raw JSON body with the `Stripe-Signature` header. Verify the signature using `STRIPE_WEBHOOK_SECRET`. Supported events:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`
- `refund.updated`

Payment confirmation additionally checks session order/customer metadata, current session ID, USD currency and exact stored total. Webhook events are safe to retry. Unpaid sessions do not create an operational delivery.

## Customer refund requests

`GET /api/orders/:orderId/refunds` returns refund requests for the authenticated customer who owns the order.

`POST /api/orders/:orderId/refunds` — authenticated owning customer, CSRF required. Refund requests are available only for paid Stripe orders in a terminal state (`DELIVERED`, `COMPLETED`, or `CANCELLED`). The customer submits a positive integer USD-cent amount and a reason:

```json
{ "amount": 2500, "reason": "Two items were missing from my order." }
```

Only one request per order may be pending or processing. A repeated identical request is idempotent. The requested amount cannot exceed the remaining captured total.

## Super Admin refund review

- `GET /api/admin/refund-requests` — recent requests for authorized Super Admins.
- `POST /api/admin/refund-requests/:requestId/approve` — CSRF required; body contains a 5–1000 character decision `reason`. Stripe processes the requested full or partial amount using an idempotency key.
- `POST /api/admin/refund-requests/:requestId/reject` — CSRF required; body contains a 5–1000 character decision `reason`.

Successful refunds are appended to the payment ledger and update the order to `PARTIALLY_REFUNDED` or `REFUNDED` based on the cumulative amount. Stripe refund webhook updates are idempotent. Refund approval requires the backend Stripe secret; without it, the request remains pending.

## Customer payment status

`GET /api/orders/:orderId/payment` and `GET /api/orders/:orderId` remain scoped to the owning customer. The frontend polls order status after hosted Checkout; redirects alone are never treated as proof of payment.

## Local webhook setup

Run Stripe CLI forwarding to `http://localhost:4000/api/payments/stripe/webhook`, then place the CLI-provided signing secret and a Stripe test secret key in `backend/.env`. Subscribe to the Checkout events above and `refund.updated`. See `README.md` for setup and safety notes. Never expose the secret key through `NEXT_PUBLIC_*`.

# BiteWay feature checklist

Status reflects repository review and this implementation pass; it is not a deployment certification.

## Existing marketplace

- [x] Customer restaurant/menu discovery, cart and saved-address checkout foundations.
- [x] Customer order history/details/tracking foundations.
- [x] Restaurant owner menu, order and sales workspaces.
- [x] Rider onboarding, approval, assignment and delivery workflows.
- [x] Super Admin customer, restaurant, rider, order and payment workspaces.
- [x] COD collection, append-only payment history and cash return foundations.
- [ ] Full visual/accessibility/device QA for every route.
- [ ] Complete audit of every page and backend feature against the long-form product wishlist.

## Stripe

- [x] Hosted Stripe Checkout; no BiteWay card-data handling.
- [x] Server-side order amount/currency validation before payment confirmation.
- [x] Signed provider webhook for paid, failed and expired Checkout sessions.
- [x] Idempotent payment ledger entries and webhook replay handling.
- [x] Keep unpaid Stripe orders out of restaurant operations and defer delivery creation.
- [x] Payment-return UI uses backend payment status, not the redirect as proof.
- [x] Auto-refund late captured sessions whose BiteWay order has already been cancelled.
- [ ] Configure Stripe account keys and verify webhook delivery in test mode.
- [x] Customer full/partial refund requests, Super Admin approval/rejection, and append-only Stripe refund ledger events.
- [ ] Reconciliation exports and broader payment discrepancy reporting.
- [ ] Production Stripe account/live-mode verification.

## Explicitly not delivered by this pass

- [x] Optional customer and rider GPS consent, active-delivery location sharing, customer withdrawal, location expiry/cleanup and live tracking polling.
- [x] Customer opt-in OpenStreetMap map and OSRM-compatible route/ETA estimate.
- [x] Super Admin-managed verified restaurant coordinates and distance-ranked nearest eligible rider assignment, with workload fallback when coordinates are unavailable.
- [ ] Paid promotion campaign billing and campaign analytics.
- [ ] AI support, push/SMS delivery and other external integrations.
- [ ] New tax, discount, delivery-fee or commission accounting rules.
- [ ] Production deployment, live data migration or database restore.

## Configuration user/operator supplies

- [ ] Backend `MONGODB_URI`, strong `JWT_SECRET` and separate `OTP_HASH_SECRET`.
- [ ] `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (both required together).
- [ ] Frontend API URL and optional Clerk/SMTP credentials, if those integrations are used.
- [ ] Optional `NEXT_PUBLIC_OSRM_ROUTING_URL` override; the public demo router has no production SLA.

# BiteWay project audit

## Scope and evidence

This is a source review of the supplied BiteWay workspace, its `README.md`, `guide.md`, `REVIEW_REPORT.md`, and the customer ordering/payment paths changed for this task. It is not a live production, penetration, accessibility, or full device audit. Existing project review findings in `REVIEW_REPORT.md` remain the baseline for unrelated modules.

## Architecture found

- `frontend/`: Next.js 15, React 18 and TypeScript; customer, restaurant, rider and Super Admin route groups; shared API clients, auth provider and design-system styles.
- `backend/`: Express and TypeScript API; Mongoose/MongoDB models; Socket.IO notifications; service/controller/route separation; cookie auth, role/permission checks and CSRF on mutations.
- Existing order creation rebuilds cart line items and totals from current menu records and stores immutable snapshots.
- COD has append-only payment history, rider/pickup collection checks and cash-return controls.
- Existing owner, rider and Super Admin workspaces are substantial; they are not all fully feature-complete against the supplied long-form wishlist.

## Key payment finding and change

Before this change, checkout exposed COD only and `createOwnedCustomerOrder` rejected all new `STRIPE` orders. The existing project already had Stripe as a historical payment enum, but did not have a provider SDK, hosted checkout, or webhook.

This change adds Stripe-hosted checkout, server-side order amount calculation, a signed webhook endpoint, idempotent payment-history events, pending-order isolation, and a return page that checks server payment status. Unpaid Stripe orders do not create delivery records or appear in restaurant order/sales views. The backend keeps card details on Stripe's hosted page.

The local startup smoke test also exposed an existing auth edge case: when optional Clerk configuration is absent, unauthenticated `/api/auth/me` requests previously reached Clerk's accessor and returned 500. The middleware now returns the expected 401 when neither a BiteWay session nor Clerk is configured.

## Other reviewed gaps

- Optional customer/rider location consent, active-delivery-only location sharing, location expiry/cleanup, live tracking, and opt-in OSM/OSRM map/ETA have been added. Super Admins can set verified restaurant coordinates; eligible riders with fresh consented points are ranked by straight-line distance, with workload/fairness fallback where coordinates are unavailable. Existing restaurants require coordinate entry before geographic ranking applies. The public demo routing endpoint is not a production service.
- Customer refund requests and Super Admin approval/rejection for full or partial Stripe refunds now use idempotent provider requests and append-only ledger events. Live Stripe delivery still requires credentials and sandbox verification. Broader reconciliation exports remain unimplemented.
- Production Stripe account configuration, live webhook delivery, production database operations, full accessibility/device checks and deployment were not performed here.
- No local `.env` files or secret values are included. Required external credentials remain operator-supplied.

# BiteWay implementation plan

## Completed in this pass

1. Reviewed repository handoff, architecture, existing order/payment code and the checkout styling boundary.
2. Added Stripe SDK dependency and hosted Checkout session creation for customer-owned Stripe orders.
3. Added a public signed webhook receiver for paid, failed, asynchronous-success and expired Checkout sessions.
4. Kept unpaid card orders out of restaurant operations; create delivery/notify the restaurant only after provider confirmation.
5. Added payment return/polling UI and accessible COD/card selection with reduced-motion-aware entrance animation.
6. Updated payment configuration examples and the directly related setup, audit, API, security, testing and deployment docs.
7. Added a focused payment-lifecycle regression assertion for server-priced pending Stripe orders and delivery gating.
8. Added customer refund requests, Super Admin approval/rejection, idempotent full/partial Stripe refunds, immutable ledger entries, refund webhooks and order payment-state updates.

## Remaining before production

1. Configure fresh backend credentials and a production Stripe account in its secret manager.
2. Register the deployed webhook URL in Stripe and validate signed delivery/retries against a test-mode endpoint.
3. Run backend/frontend builds and focused suites; run MongoDB integration tests only against a disposable local database.
4. Test customer checkout, webhook replay, session expiry, failed payment, stale session, cancellation/refund edge cases and order ownership in a browser.
5. Complete reconciliation exports, production accessibility/device QA, GPS/map work and the other gaps in `FEATURE_CHECKLIST.md`.
6. Complete production database backup/restore and deployment reviews before launch.

## Guardrails

- Keep all prices server-calculated in USD cents; never mark an order paid from a browser redirect.
- Preserve existing auth, ownership, CSRF, order idempotency, append-only ledgers and database records.
- Never run destructive seed, restore or integration tests against production.
- Do not claim a checklist item complete without an implementation and verification result.

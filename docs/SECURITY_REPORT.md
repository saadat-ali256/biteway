# BiteWay security notes

## Controls used by the changed flow

- Customer order and checkout-session creation require backend authentication, customer role/ownership and CSRF validation.
- Stripe Checkout is hosted by Stripe. BiteWay does not receive or store card numbers/CVC.
- Payment amount is recomputed from the immutable server-side order total; the browser cannot submit a price.
- Webhook payloads are parsed as raw bytes and verified against `STRIPE_WEBHOOK_SECRET`.
- Confirmation validates the session's order/customer metadata, active session ID, currency and exact total.
- Stripe payment ledger records are append-only and use deterministic idempotency keys.
- Stripe orders stay out of restaurant operations and have no delivery until provider confirmation.
- Customer refund requests are ownership-scoped, bounded by the remaining captured total and limited to terminal orders. Only Super Admins can approve/reject; successful refunds use Stripe idempotency and append-only ledger events.
- Customer and rider coordinates require explicit opt-in; coordinates are validated, customer locations are only returned to the owner and assigned rider during an active delivery, rider coordinates must be fresh, and customers can withdraw their shared point. Terminal/offline paths clear location records, with TTL expiry as a fallback.
- Support chat checks current admin status and custom `support.manage` permissions across REST and Socket.IO. Admin sockets are disconnected when Super Admin changes status or permissions so revoked admins cannot keep receiving events from existing rooms.
- Customer location withdrawal now deletes the stored coordinate and emits a coordinate-free clear event only to the active assigned rider's authenticated user room. Rider dashboard state clears the matching destination and refreshes on socket reconnection. Backend isolation/reconnection tests pass; real rendered UI verification remains blocked because the available browser redirects to login.
- External map/routing requests are initiated only after the customer clicks to view the map/ETA; coordinate disclosure to the configured OSM/OSRM-compatible provider is described in the UI.
- Restaurant coordinates are manually verified and editable only by authorized Super Admins; changes are audit logged. Rider ranking uses only opted-in points no older than two minutes and does not send coordinates to a third party.
- Stripe secret and webhook signing secret are backend-only and must be configured together.
- COD behavior and historical payment records are preserved.

## Customer Location Withdrawal Regression Evidence

- `backend npm run test:notifications`: **PASS** for owner-only deletion, two assigned-rider sessions, no coordinate leakage in the clear event, unrelated recipient isolation, disconnected-session reconnection, and null destination from the authoritative current-delivery endpoint after withdrawal.
- `backend npm run test:delivery-execution`: **PASS** for ownership isolation and terminal-delivery location cleanup.
- `frontend node --test services/riderLocationUpdate.test.mjs`: **PASS (4/4)**, including clearing only the matching order's coordinates.
- Backend build, frontend type-check and frontend production build: **PASS**.
- Real authenticated rider-dashboard interaction: **BLOCKED**; the available browser redirected to `/login`, and no isolated rider session was available. The map marker disappearing in a rendered browser remains unverified.

## Limits and operator responsibilities

- This is a code-level review, not a penetration test or provider certification.
- Production/live Stripe credentials and Dashboard webhook setup were not verified. Local test-mode Checkout and signed webhook delivery/completion were verified against an isolated test order.
- Browser geolocation, external map tiles and the public routing service were not live-tested; use an operator-controlled routing provider before production and complete a full privacy review.
- Refund request and admin decision flows are implemented, but a real test refund remains blocked by terminal-order eligibility; production provider delivery and reconciliation exports remain unverified/incomplete.
- The 2026-12-08 backend authorization review found no other actionable REST/Socket.IO authorization issue in scope. The focused chat suite and all 42 backend test scripts passed after the stale-room fix; this is not an independent penetration test.
- Late payment after cancellation is refunded by the webhook flow; other pending/paid Stripe orders cannot be cancelled through the normal order workflow.
- Protect keys with a secret manager, restrict access, rotate exposed values and use test mode before live mode.
- Use HTTPS for deployed frontend/API/webhooks; configure exact trusted `CLIENT_ORIGIN` and trusted proxy hops.
- Keep webhook response failures retryable; monitor Stripe delivery failures and payment/order discrepancies.
- Complete privacy, accessibility, device, operational and full-platform security reviews before production.
- **2026-12-09 Verification Update:** Customer location withdrawal browser E2E **PASSED** in isolated Playwright contexts (`127.0.0.1:3001` -> `127.0.0.1:4001`); Stripe test-mode Checkout, signed webhooks, async payment webhooks, expired session, and real test-mode refund + `refund.updated` reconciliation **PASSED** against an isolated disposable DB.
- **2026-12-09 Dependency Security Remediation:** Remediated `mongodb` critical advisories (`GHSA-qmhq-mh7j-xr7c`, `GHSA-77w5-j825-v4qm`) by upgrading `mongoose` to `^9.13.3` (`mongodb@7.9.1`) and remediated `ws` high advisory (`GHSA-37g9-w4hg-h9qr`) via `ws: "^8.23.1"` override in `frontend/package.json`. `npm audit --omit=dev` now reports **0 vulnerabilities** in both `backend` and `frontend`, and all 42/42 backend suites, builds, and location-privacy browser E2E **PASSED**.
- **2026-12-09 Owner & Super Admin Live Maps:** Implemented owner-scoped `/api/restaurant-owner/live-map` (no customer coordinates) and `SUPER_ADMIN`-only `/api/admin/live-map` (no unnecessary customer coordinates) with Socket.IO live updates and verified RBAC, isolation, and location withdrawal in Playwright.
- **2026-12-09 Production Readiness Audit:** Added `validateProductionRoutingConfig()` to reject `router.project-osrm.org` in production; verified `test:startup-config`, `test:dev-mailbox`, `test:stripe-webhook`, `test:operational-foundation`, and `test:backup-recovery`. Real external inbox delivery, Stripe Live webhook registration, and physical mobile GPS remain unverified/blocked.
- **2026-12-09 Final Independent Audit:** Confirmed `0` vulnerabilities in `npm audit --omit=dev` (backend & frontend), `42/42` backend suites passing, and Playwright RBAC/isolation/location-withdrawal passing. Verdict: **NOT PRODUCTION READY**.
- **2026-12-09 UI/UX Auth, Open-Redirect & 4-Role Isolation Verification:** Shared `sanitizeNextPath` (`frontend/services/authRedirect.ts`) blocks external/malformed `next` URLs across login, registration, and OTP verification. Isolated 4-role Playwright E2E, 10-viewport responsive checks, `42/42` backend suites, frontend/backend builds, and `npm audit --omit=dev` (`0` vulnerabilities) all **PASSED**.

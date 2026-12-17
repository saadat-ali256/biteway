# Build roadmap
1. Email OTP registration, password login/reset and role permissions.
2. Super Admin dashboard and approval queues.
3. Restaurant onboarding and menu CRUD.
4. Rider onboarding, documents and online/offline controls.
5. Customer search, cart, checkout, pickup/delivery and scheduled orders.
6. Order statuses, cancellation and refund policy.
7. Maps road-distance pricing and live GPS tracking.
8. Rider dispatch with 3/5/10 km expanding radius and safe first-accept locking.
9. COD and Stripe (only after eligible business account is approved).
10. Restaurant commissions, rider wallets and payout ledger.
11. Free regular offers, paid featured deals, reviews and loyalty.
12. Role-scoped AI support, analytics, tests and deployment.
11. **Phase 11 complete:** discovery homepage, nearby location search, highlighted restaurants/dishes/reviews/community, announcements and checkout coupon removal.
12. **Phase 12 complete:** loyalty ledger and balance, duplicate-safe completed-order earnings, safe point redemption, referral abuse prevention and reward history, marketing consent, abandoned-cart consent gate, coupon/promotion validation, reward notifications and Customer/Super Admin interfaces.
13. **Phase 13 implementation completed:** AI prompt PII redaction and conversation-history isolation are implemented and covered by tests. The HIGH support-chat custom-permission issue and MEDIUM stale-room issue were fixed and regression-tested. This is not a penetration test or provider/privacy certification.
14. **Phase 14 automated baseline completed:** the 2026-12-08 re-audit ran all 42 backend `test:*` scripts, backend build, frontend typecheck and frontend production build successfully. The customer location-withdrawal stale-cache gap has since been fixed and backend-tested, but real rendered dashboard verification remains blocked pending an authenticated browser/device session. Full production readiness remains partial: the real test refund is blocked by fulfillment eligibility, external SMTP and real GPS remain unverified, and complete owner/Super Admin live maps are not implemented. See `BITEWAY_FINAL_PENDING_AUDIT.md`.

**Current production-readiness note (2026-12-09 Final Independent Audit):** Verified `42/42` backend suites, backend/frontend builds, `0` `npm audit --omit=dev` vulnerabilities (`mongoose@9.13.3`/`mongodb@7.9.1`, `ws@8.23.1`), `validateProductionRoutingConfig()`, and Playwright map/privacy E2E. Verdict remains **NOT PRODUCTION READY** due to: unverified real external SMTP inbox receipt, unconfigured production Stripe live credentials/webhook, dev-only public OSRM routing endpoint requiring a production provider, unverified physical mobile GPS device movement, unverified production hosting/TLS/backup-restore infrastructure, and pending Pakistan payment gateway selection/onboarding (Safepay / NIFT ePay / Avanza Premier PayFast).


**2026-12-09 UI/UX Polish, One-Screen Login & 4-Role E2E:** Completed route inventory across 50 `page.tsx` routes, made `/login` fit one screen across all 10 desktop/tablet/mobile viewports (`zero` horizontal overflow), preserved safe `?next=` redirects through `/register` → `/verify-email`, added `prefers-reduced-motion` and responsive media guards, and verified Customer/Owner/Rider/Super Admin E2E workflows alongside `42/42` backend suites and `0` production dependency advisories.


**2026-12-09 Final Website Polish, Custom Card Payment & Live Demo:** Added `/checkout/payment` embedded Stripe Elements flow (`POST /api/orders/:orderId/payment-intent` + `payment_intent.*` webhooks), simplified public navigation, fixed `#FFFFFF` on `#0D9488` contrast and mobile layout/mascot issues, fixed `isPublicOrderableMenuItem` in `restaurantMenuService.ts`, enforced `PAID` requirement before promotional deal activation, and verified all 9 responsive viewports + builds + E2E.
- **Full-Width & Unified Dashboard Theme (2026-12-09):** Expanded layout width to `min(96vw, 1760px)` (`--bw-content-width`) and unified all 4 role dashboards under `dashboard-theme.css` (`#087F78` / `#0D9488` / `#F7FAF9` / `#FFFFFF` / `#172B2A` / `#E3ECE9`), verified with `npm run build` (52 routes) and 9-viewport Playwright E2E.

# BiteWay Security and Privacy Review

Date: 2026-12-08

## Severity Summary

| Severity | Finding | Status |
|---|---|---|
| MEDIUM | External AI prompt pipeline could transmit PII, including names, addresses and free-text identifiers. | Fixed |
| MEDIUM | Support-chat room membership remained after an administrator's `support.manage` permission was revoked. | Fixed and regression-tested |
| HIGH | Restricted ADMIN custom permissions were ignored by support-chat moderator checks in REST and Socket.IO authorization. | Fixed and regression-tested |

## Confirmed Findings and Remediation

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟠 HIGH | `backend/src/services/chatAuthorization.ts`; `backend/src/services/chatService.ts`; `backend/src/services/notificationSocket.ts` | `13-25`; `161, 500, 541, 720, 811`; `85` | FIXED: support-chat authorization checks current admin status and custom `support.manage` permission across REST and Socket.IO, and filters restricted recipients. | 9/10 |
| 2 | 🟡 MEDIUM | `backend/src/services/notificationSocket.ts`; `backend/src/services/adminUserService.ts` | `40-45`; `109-112` | FIXED: permission/status updates disconnect the administrator's existing sockets, removing stale chat-room membership; reconnect attempts are checked against current permissions. | 9/10 |
| 3 | 🟡 MEDIUM | `backend/src/services/geminiAiService.ts`; `backend/src/services/aiFoodAssistantService.ts` | `34-46`; `600` | FIXED: sensitive prompt fields are scrubbed before external AI requests; provider retention/DPA controls remain operator responsibilities. | 8/10 |

**Verification:** All 42 backend `test:*` scripts passed on 2026-12-08 after the socket-revocation change. `npm run test:phase5-chat` specifically covers legacy support-chat participants, message/attachment access, Socket.IO joins and event recipients, listings, unread counts, fallback assignment, allowed support admins, and revocation of an already-connected support admin. Backend build, frontend typecheck and frontend production build passed. Static authorization review found no other actionable REST/Socket.IO issue in its scope. This is not a penetration test.

## Fixes Implemented

- Restricted ADMIN support-chat access is denied unless the administrator has `support.manage`; REST and Socket.IO use the shared authorization helper.
- Restricted administrators are excluded from support conversation recipients, listings and unread counts, including legacy participant records.
- Admin sockets are disconnected when Super Admin updates account status or custom permissions, clearing existing room membership.
- Removed assistant conversation history from Gemini prompts.
- Expanded prompt redaction to cover email, phone, card numbers, payment keys, CNIC-style IDs, addresses, IP addresses, bearer/JWT tokens and database URIs.
- Preserved grounded marketplace JSON for recommendations.
- Added an isolated PII-redaction test.

## Remaining External/Deployment Controls

- **Location withdrawal follow-up (2026-12-08):** the prior stale-dashboard gap is fixed in code. The customer withdrawal path deletes stored coordinates and emits a coordinate-free clear event to only the active assigned rider's authenticated user room. The rider dashboard clears matching cached coordinates, invalidates stale in-flight refreshes, and refreshes authoritative current-delivery data on reconnect. Isolated backend tests pass for multiple sockets, unrelated recipients, disconnected/reconnected rider sessions, unauthorized customer/rider access, and terminal delivery cleanup. Real rendered UI verification is **BLOCKED** because the available browser redirects to login and no authorized isolated rider session was available.
- Configure a production third-party AI data-processing agreement and verify provider retention settings.
- Add explicit customer consent/disclosure for external AI processing where required by jurisdiction.
- Continue monitoring sensitive-log and PII redaction tests in CI.
- Production Stripe credentials/webhook registration, external SMTP delivery, real GPS movement and full penetration testing remain unverified.

## Location Withdrawal Privacy Regression Verification

- Backend `test:notifications`: **PASS**. Confirms successful owner withdrawal, database deletion, event delivery to both assigned-rider sessions only, no coordinates in the event, no delivery to unrelated customer/owner/rider/admin sockets, a disconnected rider's authenticated reconnection, and `destinationLocation: null` from the current-delivery API.
- Backend `test:delivery-execution`: **PASS**. Confirms ownership, active delivery scope and terminal cleanup.
- Backend build: **PASS**. Frontend `npx tsc --noEmit`: **PASS**. Frontend production build: **PASS**.
- Real rider-dashboard browser interaction (2026-12-09): **PASS**. Verified in isolated Playwright contexts (`127.0.0.1:3001` -> `127.0.0.1:4001`, disposable DB) with zero port-4000 requests: rider saw authorized destination marker, customer withdrew consent, rider map marker disappeared immediately without refresh and did not return after refresh, API refresh, reconnect, or new rider session, and unrelated rider could not retrieve coordinates.

## 2026-12-09 Dependency Security Audit & Remediation (`npm audit --omit=dev`)

- **Backend (`GHSA-qmhq-mh7j-xr7c`, `GHSA-77w5-j825-v4qm`):** **REMEDIATED.** Upgraded `mongoose` from `^8.5.0` (`mongodb@6.20.0`) to `^9.13.3` (`mongodb@7.9.1`) in `backend/package.json` without `npm audit fix --force`, and resolved all Mongoose 9 TypeScript strict-typing incompatibilities across controllers, services, and test scripts.
- **Frontend (`GHSA-37g9-w4hg-h9qr`):** **REMEDIATED.** Added `"ws": "^8.23.1"` override in `frontend/package.json` (`socket.io-client@4.8.4` → `engine.io-client@6.6.8` → `ws@8.23.1`).
- **Verification:** `npm audit --omit=dev` now reports **0 vulnerabilities** in both `backend` and `frontend`. Backend `npm run build`, all **42/42** backend `test:*` scripts, frontend `npx tsc --noEmit`, `riderLocationUpdate.test.mjs` (4/4), frontend `npm run build`, and isolated Playwright location-privacy E2E all **PASSED**.
- **2026-12-09 Map Dashboards Access & Privacy:** Added `GET /api/restaurant-owner/live-map` (owner-scoped, no customer coordinates) and `GET /api/admin/live-map` (`SUPER_ADMIN`-only, `ADMIN` sub-admins denied with HTTP 403, omits unnecessary customer coordinates), plus Socket.IO `admin:live-map` room restricted to `SUPER_ADMIN`. Isolated Playwright E2E confirmed RBAC, ownership isolation, live updates, and customer location withdrawal.
- **2026-12-09 Production Configuration Audit:** Confirmed `assertProductionEnvironment()` enforces HTTPS `CLIENT_ORIGIN`, `TRUST_PROXY_HOPS`, and strong auth secrets; `authCookies.ts` enforces `httpOnly`, `secure`, and `sameSite: "none"` in production; `validateProductionRoutingConfig()` rejects public OSRM demo URLs for production. External inbox receipt, Stripe Live Dashboard setup, and physical mobile GPS remain unverified/blocked.
- **2026-12-09 Final Independent Audit:** Re-verified `0` production dependency vulnerabilities (`npm audit --omit=dev`), `42/42` backend suites, builds, and Playwright RBAC/isolation/withdrawal E2E. Verdict: **NOT PRODUCTION READY**.

- **2026-12-09 UI/UX Auth & Open-Redirect Verification:** Added shared `sanitizeNextPath` (`frontend/services/authRedirect.ts`) rejecting protocol-relative (`//`), backslash (`/\`), scheme (`://`), and CRLF redirects across `/login`, `/register`, and `/verify-email`, plus duplicate-submit guards on registration forms. Playwright verified `/login?next=https://evil.example` stays on BiteWay origin, independent 4-role contexts remain isolated, `42/42` backend suites pass, and `npm audit --omit=dev` reports **0 vulnerabilities** (`mongoose@9.13.3`, `mongodb@7.9.1`, `ws@8.23.1`).

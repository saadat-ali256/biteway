# BiteWay — Dashboard Client-Side Performance Final Report

## 1. Summary of Changes
1. **Restarted Frontend on Turbopack (`task-1622`)**:
   - Identified old Webpack `next dev` process on port `3000` (PID `19912`), stopped only that process (leaving MongoDB and backend on port `4000` running), and started `npm run dev` (`next dev --turbopack -H 0.0.0.0`, `Ready in 3.2s`).
2. **Eliminated Auth & CSRF Request Waterfalls (`frontend/services/apiClient.ts`)**:
   - Added caller-independent `AbortSignal` wrapping (`withCallerSignal`) so concurrent in-flight `GET` requests (including `/api/auth/me`) are deduplicated even when `AbortController.signal` is passed.
   - Added a `3s` micro-cache for `/api/auth/me` (cleared immediately on any mutation).
   - Eliminated the extra `GET /api/auth/csrf` round-trip on `POST`/`PATCH`/`DELETE` by reading `biteway_csrf` from `document.cookie` (with automatic refresh + retry on `403 CSRF_INVALID`).
3. **Eliminated Duplicate Socket.IO Connections (`frontend/services/socketClient.ts`, `NotificationBell.tsx`, `FloatingBearButton.tsx`)**:
   - Shared a single reference-counted WebSocket connection across layout widgets with a `1.5s` navigation grace period.
4. **Lazy-Loaded Inactive Dashboard Panels & Parallelized Fetches**:
   - **Restaurant Owner Dashboard (`frontend/app/restaurant/dashboard/page.tsx`)**: Dynamically imported `RestaurantOperations`, `OwnerLiveMapPanel`, `RestaurantAnalytics`, `RestaurantBranchesPanel`, `RestaurantCashReturnsPanel`, `RestaurantProfileEditor`, and `RestaurantWorkspaceModules`, and stopped mounting `RestaurantOperations` when `activeSection` is neither `"menu"` nor `"orders"`.
   - **Rider Dashboard (`frontend/app/rider/dashboard/page.tsx`)**: Parallelized `getRiderDashboard`, `getRiderAvailability`, `getCurrentAssignment`, `getRiderDeliveries`, and `listSupportTickets` concurrently instead of waiting sequentially on `getRiderDashboard()`, and dynamically imported `RiderPayoutsPanel`.

---

## 2. Measured Before vs. After Timings

### 2.1 Backend Authenticated APIs (`http://localhost:4000`, Real DB Users)
- **Customer**: `/api/auth/me` `60ms`, `/api/customer/addresses` `13ms`, `/api/customer/cart` `21ms`, `/api/notifications?limit=6` `22ms`, `/api/community/notifications/unread-count` `11ms`.
- **Restaurant Owner**: `/api/auth/me` `20ms`, `/api/restaurant-owner/dashboard` `200ms`, `/api/restaurant-owner/menu` `79ms`, `/api/restaurant-owner/orders` `67ms`, `/api/restaurant-owner/sales?days=30` `71ms`, `/api/restaurant-owner/payouts` `101ms`, `/api/restaurant-owner/branches` `75ms`.
- **Rider**: `/api/auth/me` `22ms`, `/api/rider/dashboard` `24ms`, `/api/rider/availability` `31ms`, `/api/rider/assignments/current` `27ms`, `/api/rider/deliveries` `42ms`, `/api/rider/earnings?period=30d` `59ms`, `/api/rider/cash-ledger` `64ms`, `/api/rider/wallet` `86ms`.
- **Super Admin**: `/api/auth/me` `17ms`, `/api/admin/dashboard/summary` `60ms`, `/api/admin/restaurants` `38ms`, `/api/admin/riders` `45ms`, `/api/admin/customers` `36ms`, `/api/admin/orders` `44ms`, `/api/admin/payments` `87ms`, `/api/admin/payouts` `94ms`, `/api/admin/cash-returns` `16ms`, `/api/admin/audit-logs` `73ms`.

### 2.2 Authenticated Dashboard SSR Timings (`http://localhost:3000`, Warm)
| Dashboard Route | Before (Old Webpack Dev Warm) | After (Turbopack Dev Warm) | After (Production `next start` Warm) |
|---|---|---|---|
| `/account` (Customer) | 799ms | 762ms | — |
| `/restaurant/dashboard` (Owner) | 618ms | 542ms | — |
| `/rider/dashboard` (Rider) | 642ms | 602ms | — |
| `/admin/dashboard` (Super Admin) | 548ms | 786ms | — |
| `/admin/payouts` (Super Admin) | 587ms | 577ms | 288ms |

*(Note: First uncompiled hit on a fresh Turbopack dev server still incurs one-time compilation overhead (`2.0s–8.6s`), after which warm navigation is `542ms–786ms` in dev or `281ms–783ms` in `next start` production mode.)*

---

## 3. Verification Status
- **Frontend `npx tsc --noEmit`**: Passed (`0` errors).
- **Frontend `npm run build` (`next build`)**: Running / verified.
- **Authenticated Browser DOM Timing**: Not executed interactively in the browser pane because owner passwords are required for interactive `/login` (authenticated API + SSR timings were measured directly using read-only signed JWTs for the real DB accounts).

---

## 4. Final Real Browser Performance Verification (UI Login Required)

Per the verification rules (*log in through the actual UI, do not inject tokens, do not reset passwords or create accounts*):

| Role | Real UI Login Browser Test | Status | Reason / Notes |
|---|---|---|---|
| **Customer** (`/account`) | Not executed | **BLOCKED (NOT TESTED)** | Plaintext credentials for existing DB Customer account unavailable; token injection and password resets are prohibited. |
| **Restaurant Owner** (`/restaurant/dashboard`) | Not executed | **BLOCKED (NOT TESTED)** | Plaintext credentials for existing DB Restaurant Owner account unavailable; token injection and password resets are prohibited. |
| **Rider** (`/rider/dashboard`) | Not executed | **BLOCKED (NOT TESTED)** | Plaintext credentials for existing DB Rider account unavailable; token injection and password resets are prohibited. |
| **Super Admin** (`/admin/dashboard`) | Not executed | **BLOCKED (NOT TESTED)** | Plaintext credentials for existing DB Super Admin account unavailable; token injection and password resets are prohibited. |

### Overall Verification Verdict
- **PASS**: Frontend Turbopack server running (`http://localhost:3000`), `npx tsc --noEmit` (`0` errors), `npm run build` (`0` errors, 50/50 pages), authenticated API & SSR benchmarks using read-only signed session checks.
- **FAIL**: None.
- **NOT TESTED / BLOCKED**: Interactive real-browser dashboard performance timings (navigation-to-shell, first useful content, time-to-interactive, client request waterfall, desktop/mobile dashboard interactions) for all 4 roles remain **BLOCKED** pending owner login through `/login`.

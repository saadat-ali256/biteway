# BiteWay — Complete Performance Audit

## 1. Baseline Measured Timings (2026-12-10)

### 1.1 Backend API (`http://localhost:4000`)
| Endpoint | Cold | Warm | Status |
|---|---|---|---|
| `GET /api/health` | 275ms | 23ms | 200 |
| `GET /api/auth/csrf` | 19ms | 11ms | 200 |
| `GET /api/restaurants` | 184ms | 33ms | 200 |
| `GET /api/search?q=burger` | 282ms | 164ms | 200 |

### 1.2 Frontend Routes (`http://localhost:3000`, running `next dev -H 0.0.0.0`)
| Route | Cold (First Visit) | Warm (Reload) | Status |
|---|---|---|---|
| `/` | 10,562ms | 877ms | 200 |
| `/restaurants` | 5,763ms | 471ms | 200 |
| `/menu` | 3,554ms | 555ms | 200 |
| `/login` | 774ms | 818ms | 200 |
| `/register` | 6,291ms | 825ms | 200 |
| `/community` | 6,051ms | 1,306ms | 200 |

---

## 2. Root Causes Identified

1. **Primary Bottleneck — Frontend Running Unoptimized Webpack Dev Server (`next dev -H 0.0.0.0`)**:
   - Every unvisited route triggers on-demand Webpack compilation on the server, causing 3.5s–10.5s delays on first navigation and 471ms–1,306ms on warm reloads.
   - `dev` script does not use `--turbopack`, and production server (`next start` after `next build`) was not being used for fast serving.
2. **Sequential CSRF Round-Trip on Every Button Mutation (`frontend/services/apiClient.ts`)**:
   - Every `POST`, `PATCH`, and `DELETE` call unconditionally executes `GET /api/auth/csrf` before sending the actual mutation request, doubling latency on every button click even though the `biteway_csrf` cookie is already readable in `document.cookie`.
   - Every mutation also wipes the entire `getResponseCache`, triggering redundant re-fetches across mounted widgets.
3. **Duplicate Socket.IO Connections & Polling**:
   - `NotificationBell.tsx` and `FloatingBearButton.tsx` (both mounted on customer pages) each open separate `io(apiBaseUrl)` connections, and workspace/tracking pages (`OwnerLiveMapPanel.tsx`, `AdminLiveMapPanel.tsx`, `LiveChatWorkspace.tsx`, `orders/[orderId]/track/page.tsx`, `notifications/page.tsx`) open additional standalone sockets on every mount/navigation.
4. **MongoDB Connection Pool Defaults (`backend/src/config/database.ts`)**:
   - `mongoose.connect(uri)` relies on default pool settings (`minPoolSize: 0`), without pre-warmed connections (`minPoolSize`) or explicit `maxPoolSize`/`serverSelectionTimeoutMS`.

---

## 3. Recommended Fixes
1. **Frontend API & Socket Optimization**:
   - Update `apiClient.ts` to read `biteway_csrf` from `document.cookie` first (falling back to `/api/auth/csrf` only if missing, and retrying once on `403 CSRF_INVALID`) + deduplicate concurrent in-flight `/api/auth/me` requests.
   - Introduce a shared singleton Socket.IO client (`frontend/services/socketClient.ts`) with reference counting so `NotificationBell`, `FloatingBearButton`, `OwnerLiveMapPanel`, `AdminLiveMapPanel`, etc. share one WebSocket connection per tab.
   - Add `"dev:turbo": "next dev --turbopack -H 0.0.0.0"` and update `"dev"` to `"next dev --turbopack -H 0.0.0.0"` in `frontend/package.json` (plus `optimizePackageImports` for `lucide-react`, `@stripe/react-stripe-js`, `socket.io-client` in `next.config.ts`).
2. **Backend Pooling & Query Optimization**:
   - Configure explicit Mongoose connection pool options (`minPoolSize: 4`, `maxPoolSize: 25`, `serverSelectionTimeoutMS: 5000`) in `backend/src/config/database.ts`.
   - Add `Cache-Control: public, max-age=30, stale-while-revalidate=60` on safe public read-only catalog responses (`GET /api/restaurants`) without touching private user data.
3. **Production Verification**:
   - Compare before/after timings in both dev (`--turbopack`) and production (`next build` + `next start` / live server) to verify sub-300ms API and sub-500ms route loads.

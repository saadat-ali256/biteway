# BiteWay Authentication — Before Change Report

## 1. Purpose & Checkpoint
This report documents the existing authentication architecture of the BiteWay food delivery marketplace prior to unifying `/login` and `/register`.
- **Workspace**: `c:\Users\DELL\Downloads\BiteWay_Reviewed_Ready\BiteWay_Ready`
- **Git Status**: Workspace is not a Git repository (`fatal: not a git repository`).
- **Pre-change Backup**: Saved to `C:\Users\DELL\.gemini\antigravity\brain\b132b160-a9ed-496c-830f-bf5db2b05572\scratch\pre_unified_auth_backup\`.

---

## 2. Existing Backend Authentication Architecture

### 2.1 User Model & Roles (`backend/src/models/User.ts`)
- Single MongoDB `User` collection (`userSchema`) with:
  - `name`: string (required)
  - `email`: string (required, unique, lowercase)
  - `phone`: string (optional, **non-unique**)
  - `passwordHash`: string (`select: false`)
  - `role`: `"CUSTOMER" | "RESTAURANT" | "RESTAURANT_OWNER" | "RIDER" | "ADMIN" | "SUPER_ADMIN"`
  - `status`: `"PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED"`
  - `emailVerified`: boolean
  - `tokenVersion`: number
  - `otpHash`, `otpExpiresAt`, `otpPurpose`, `otpAttempts`
  - Unique partial index enforcing at most one `SUPER_ADMIN` (`role === "SUPER_ADMIN"`).
- **Important finding**: `User.email` is unique, whereas `User.phone` is not unique. Phone-based login must safely detect and reject ambiguous multi-account matches rather than picking an arbitrary record.

### 2.2 Auth Routes (`backend/src/routes/authRoutes.ts`)
- `GET /api/auth/csrf` — issues CSRF cookie + token
- `POST /api/auth/register` — customer registration (`role: "CUSTOMER"`, `status: "ACTIVE"`, `emailVerified: false`)
- `POST /api/auth/restaurant-owner/register` — creates `User` (`role: "RESTAURANT_OWNER"`, `status: "PENDING"`) + `Restaurant` (`status: "PENDING"`)
- `POST /api/auth/rider/register` — creates `User` (`role: "RIDER"`, `status: "PENDING"`) + `RiderProfile` (`status: "PENDING"`)
- `POST /api/auth/verify-email`, `/restaurant-owner/verify-email`, `/rider/verify-email`, `/resend-otp`
- `POST /api/auth/login` — rate-limited (10 requests / 15 min) login for all roles via `authService.login`
- `POST /api/auth/forgot-password`, `/reset-password`
- `GET /api/auth/me`, `GET /api/auth/rbac`, `POST /api/auth/logout`, `POST /api/auth/logout-all`
- `adminRoutes.ts` has **no separate admin login endpoint**; it protects all admin routes with `authenticate` + `authorizeRoles("SUPER_ADMIN", "ADMIN")` + `authorizePermission(...)`.

### 2.3 Auth Validation, Tokens & Cookies
- `backend/src/validation/authValidation.ts`:
  - `validateStrongPassword`: 12–128 characters, lowercase, uppercase, digit, symbol.
  - `validateLogin(body)`: currently requires `email` + `password` only (does not accept phone number or `rememberMe`).
- `backend/src/utils/authTokens.ts` & `authCookies.ts`:
  - HS256 JWT (`ACCESS_TOKEN_TTL_SECONDS = 60 * 60` = 1 hour), stored in `httpOnly` cookie `biteway_access`, paired with `biteway_csrf` cookie.

---

## 3. Existing Frontend Authentication Architecture

### 3.1 Separate / Fragmented Auth Pages
1. `/login` (`frontend/app/login/page.tsx`):
   - Shows a 4-tab role selector (`Customer`, `Restaurant`, `Rider`, `Super Admin` -> `/admin/login`).
   - Uses `?type=customer|restaurant|rider` and rejects login on the client if the returned role doesn't match the selected tab.
   - Only accepts `email` (not phone) and has no `Remember Me` option.
2. `/admin/login` (`frontend/app/admin/login/page.tsx`):
   - Separate administrator login page.
   - Referenced across 10+ admin pages (`app/admin/*/page.tsx` and `components/admin/*.tsx`) on unauthorized/logout redirects.
3. `/register` (`frontend/app/register/page.tsx`):
   - Customer-only registration form (no role dropdown, no confirm password, no terms checkbox).
4. `/restaurant/register` (`frontend/app/restaurant/register/page.tsx`):
   - Separate restaurant owner registration page.
5. `/rider/register` (`frontend/app/rider/register/page.tsx`):
   - Separate 3-step rider registration page.

### 3.2 Navigation & Redirects
- `frontend/app/account/page.tsx` displays 4 separate login buttons (`Customer login`, `Restaurant login`, `Rider login`, `Super Admin login`).
- `frontend/components/restaurant/RestaurantMenuItemDialog.tsx`, `ReviewSection.tsx`, `frontend/app/checkout/payment/page.tsx` link to `/login?type=customer`.
- `frontend/app/admin/*/page.tsx` and `frontend/components/admin/*.tsx` redirect to `/admin/login`.
- `frontend/services/authRedirect.ts` (`defaultDestinationForRole`): currently routes `CUSTOMER`, `RIDER`, `RESTAURANT`, `RESTAURANT_OWNER` to `customerFallback` (`/`) instead of role-appropriate dashboards.

---

## 4. Planned Modifications
1. **Backend**:
   - Update `validateLogin` + `login` + `loginUser` to accept `emailOrPhone` (preserving backward compatibility with `email`), `password`, and optional `rememberMe`.
   - Implement safe automatic DB role identification (handling phone collisions without arbitrary selection) and preserve existing Super Admin login, rate limiting, CSRF, OTP, and RBAC middleware.
   - Ensure `/api/auth/register` explicitly rejects any attempt to supply `role` (especially `ADMIN`/`SUPER_ADMIN`), and update `authController`/`riderValidation`/`authValidation` as needed so the unified `/register` form works cleanly while preserving existing backend onboarding workflows.
2. **Frontend**:
   - Redesign `/register` with BiteWay branding, `"What would you like to register as?"` dropdown (`Customer`, `Restaurant Owner`, `Delivery Rider` — no Admin), dynamic form rendering, validation, Confirm Password, and Terms & Conditions.
   - Redesign `/login` as a single unified login page for all 4 roles with Email or Phone Number, Password + Show/Hide, Remember Me, Forgot Password, Register link, and NO role dropdown/selector.
   - Replace `/admin/login`, `/restaurant/register`, `/rider/register` with clean redirects to `/login` / `/register`.
   - Update all website-wide links (`Header`, `Account`, `Admin` pages, `Checkout`, `Restaurant` dialogs/reviews) to `/login` and `/register`, and update `defaultDestinationForRole` so each role lands on its authorized dashboard (`/` for Customer, `/restaurant/dashboard` for Restaurant Owner, `/rider/dashboard` for Rider, `/admin/dashboard` for Super Admin/Admin) while honoring authorized `?next=` redirects.

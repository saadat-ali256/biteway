# BiteWay Food Delivery Project Guide (A-to-Z)

Yeh guide project ki current architecture, implemented features, local setup, tests, operational procedures, production blockers, aur aglay steps ka overview hai. Detailed feature-level documentation ke liye [README.md](./README.md) dekhein.

## 1. Project ka overview

BiteWay ek food-ordering/delivery platform hai jiska frontend aur backend alag applications hain:

- **Frontend:** Next.js, React, TypeScript
- **Backend:** Node.js, Express, TypeScript
- **Database:** MongoDB aur Mongoose
- **Real-time updates:** Socket.IO

Frontend aam tor par `http://localhost:3000` par aur backend `http://localhost:4000` par chalta hai. Backend development mein loopback interface par bind hota hai; production mein deployment proxy/network ko sahi tarah restrict karna zaroori hai.

## 2. Repository ka layout

```text
.
├── backend/                 # Express API, MongoDB models, tests, scripts
├── frontend/                # Next.js application
├── docs/                    # Project documentation
├── .github/workflows/ci.yml # Non-deploying verification workflow
├── README.md                # Detailed feature and operations documentation
└── guide.md                 # Yeh A-to-Z guide
```

Backend ke andar aham areas:

- `backend/src/config/` — database aur environment configuration
- `backend/src/controllers/` — request handlers
- `backend/src/middleware/` — auth, validation, error handling, request logging
- `backend/src/models/` — Mongoose models
- `backend/src/routes/` — API route registration
- `backend/src/services/` — business logic, notifications, lifecycle, alerts
- `backend/src/utils/` — shared helpers aur private document storage/backup code
- `backend/src/scripts/` — development, admin, backup, aur regression test commands

Frontend ke andar `frontend/app/` pages/layouts, `frontend/services/` API clients, aur `frontend/types/` shared TypeScript types rakhta hai.

## 3. Ab tak kya implement hua

Project mein existing customer, restaurant owner, rider, aur Super Admin workflows ke sath restaurant discovery, ordering, order management, rider availability/assignment, COD/payment lifecycle, cash-return handling, authentication/onboarding, aur in-app notifications ke features maujood hain. Feature details aur API examples [README.md](./README.md) mein hain.

Production-foundation work mein yeh shamil hai:

1. **Graceful shutdown:** assignment polling pehle band hoti hai; phir HTTP/Socket.IO connections close hote hain; MongoDB akhir mein disconnect hota hai. Shutdown idempotent aur bounded hai.
2. **Private document storage:** typed storage interface, local provider, generated safe keys, private directories, upload validation, aur production mein configurable absolute storage root.
3. **Backup/recovery foundation:** MongoDB archive aur private documents ko paired bundle mein rakhne wala CLI; manifest, counts, hashes, verification aur nayi target location/database mein restore safeguards.
4. **Observability:** structured JSON logs, request IDs, redaction, threshold-based local alerts, liveness/readiness endpoints.
5. **Security/deployment preparation:** production origin/proxy checks, Helmet/CSP/security headers, non-root multi-stage container definitions, aur read-only, non-deploying CI workflow.
6. **Log redaction fix:** Windows filesystem paths mein spaces hon to unka baqi hissa bhi redact hota hai; is ke liye regression assertion add ki gayi.

Stripe integration ke liye `backend/package.json`, us ka lockfile, backend source, frontend checkout aur `.env.example` update huay hain. Koi local secret file, credential value, ya MongoDB record add/change nahi kiya gaya; existing data ko preserve kiya gaya hai.

### Current progress (2026-12-03)

- **Stripe:** Hosted Checkout, signed webhook payment confirmation, refund requests aur Super Admin ke full/partial refund decisions ka code maujood hai. Stripe keys aur sandbox/webhook verification abhi defer hain; live payment verify ya production deploy nahi hua.
- **GPS aur tracking:** Customer checkout par optional delivery location de sakta hai; yeh saved address se alag hai aur customer baad mein location sharing hata sakta hai. Rider location sharing explicit opt-in hai, online/busy state tak limited hai, aur active accepted delivery mein hi customer aur assigned rider ko dikhai jati hai. Stale location expose nahi hoti; terminal/offline cleanup aur expiry maujood hain.
- **Nearest rider:** Super Admin verified restaurant coordinates manually set/clear kar sakta hai. Fresh, consenting online riders ko straight-line distance se rank kiya jata hai; coordinates ya usable rider location na ho to existing workload/fairness ranking fallback hai. Existing restaurants ke liye coordinates manually enter karne honge; address geocode ya location invent nahi hoti.
- **Map/ETA:** Customer map ya route/ETA dekhne ka action kare tab OSM/OSRM request hoti hai. Public demo routing service production SLA nahi deti.
- **Abhi ka verification:** Backend build, frontend TypeScript check aur frontend production build pass huay. MongoDB integration tests nahi chale kyun ke local MongoDB port `27017` par available nahi tha. Browser login page tak pohancha, lekin authenticated customer/admin session se workflow verify nahi hua.
- **Baqi kaam:** Paid promotion lifecycle/billing, AI support, push/SMS provider integration, broader reconciliation/accounting, full accessibility/device QA aur production readiness. Stripe sandbox verification user ke baad ke liye defer hai.

## 4. Local development setup

### Zaroori tools

- Node.js 20 ya us se naya version
- npm
- Local MongoDB ya approved development MongoDB instance

### Backend

PowerShell mein:

```powershell
Set-Location backend
npm ci
npm run dev
```

Backend ki local configuration `backend/.env` se load hoti hai. Agar file pehle se maujood hai to usay overwrite, rename, ya delete na karein. Fresh checkout par required variables apni local configuration mein set karein:

- `MONGODB_URI`
- `JWT_SECRET`
- `OTP_HASH_SECRET`

`PORT` aur `CLIENT_ORIGIN` optional hain. Email/OTP delivery ke liye SMTP configuration bhi darkar ho sakti hai. **Secret values ko source control, chat, logs, screenshots, ya is guide mein kabhi na likhein.**

### Frontend

Doosri PowerShell window mein:

```powershell
Set-Location frontend
npm ci
npm run dev
```

Browser mein `http://localhost:3000` kholein. Local backend health endpoint `http://localhost:4000/api/health` hai. Agar backend kisi aur address par ho to `NEXT_PUBLIC_API_BASE_URL` frontend ki local configuration mein set karein; yeh public URL hai, secret nahi. Production mein API URL HTTPS hona chahiye.

### Local smoke checks

- `GET http://localhost:4000/api/health`
- `GET http://localhost:4000/api/health/live`
- `GET http://localhost:4000/api/health/ready`
- `GET http://localhost:4000/api/restaurants`

Readiness check MongoDB, private storage, aur shutdown state check karta hai. Dependency unavailable ho to `503` aana expected hai.

## 5. Build aur test commands

Backend TypeScript build:

```powershell
Set-Location backend
npm run build
```

Frontend TypeScript check aur production build:

```powershell
Set-Location frontend
npx tsc --noEmit
npm run build
```

Focused backend tests:

```powershell
Set-Location backend
npm run test:server-lifecycle
npm run test:operational-foundation
npm run test:private-document-storage
npm run test:backup-recovery
```

Doosre feature tests ke liye available scripts `backend/package.json` mein hain, jin mein admin management, RBAC, restaurant/rider onboarding, rider availability, assignment, delivery execution, customer addresses/orders, payment/COD lifecycle, cash returns, cancellation, aur notifications shamil hain. MongoDB integration tests disposable databases use karte hain; phir bhi test command chalane se pehle `NODE_ENV` aur `MONGODB_URI` ko verify karein. Production database par tests kabhi na chalayein.

## 6. API, authentication aur security ka khulasa

- Public restaurant discovery: `GET /api/restaurants`.
- Health endpoints: `/api/health`, `/api/health/live`, `/api/health/ready`.
- Super Admin verified restaurant location: `PATCH /api/admin/restaurants/:restaurantId/location` (authenticated, permission-checked and CSRF-protected). Send verified `latitude`/`longitude`; both can be cleared together. Full GPS/tracking endpoint details are in [API_DOCUMENTATION.md](./docs/API_DOCUMENTATION.md).
- Protected routes existing authentication, role checks, CSRF protections, aur route-level rate limits use karte hain.
- In-app notifications Socket.IO ke sath REST history/fallback bhi rakhti hain.
- Server logs request body, cookies, tokens, document contents, ya client IP ko log nahi karte; sensitive values aur filesystem paths redact kiye jate hain.
- Production CORS wildcard use nahi karta. Exact HTTPS frontend origins set karein.
- `TRUST_PROXY_HOPS` sirf trusted proxy topology ke mutabiq set karein. Backend ko untrusted clients se seedha reachable na rakhein.

Yeh code-level controls hain, independent penetration test ya production identity/configuration review ka badal nahi.

## 7. Private documents

Restaurant aur rider documents public frontend assets mein nahi rakhne chahiye. Storage abstraction approved private workflows ke zariye access deta hai; generated storage keys user-provided traversal paths ko accept nahi karte. Development ka default root backend ke private folder ke neeche hai.

Production mein:

1. `PRIVATE_DOCUMENT_STORAGE_ROOT` ko absolute path dein.
2. Us path par persistent, access-restricted volume mount karein.
3. Root ko frontend/public assets ke bahar rakhein.
4. Existing storage root badalne se pehle alag verified copy-and-cutover plan banayein; root badalne se files ya database references migrate nahi hote.
5. Volume encryption, access policy, retention, aur recovery alag se verify karein.

**Application-level encryption implemented nahi hai.** Private folder ya file permissions ko encryption na samjhein.

## 8. Backup aur recovery

Backup CLI `backend` se chalti hai aur `MONGODB_URI` ke sath `BACKUP_DATABASE` require karti hai. MongoDB portion ke liye official, free MongoDB Database Tools (`mongodump`/`mongorestore`) PATH mein chahiye.

Backup destination pehle se banayein aur approved encrypted storage par honay ki tasdeeq karein:

```powershell
Set-Location backend
$env:BACKUP_DATABASE = "<database-name>"
npm run backup:recovery -- backup "<absolute-backup-parent>"
```

Bundle verify karne ke liye:

```powershell
npm run backup:recovery -- verify "<absolute-backup-bundle>"
```

Restore sirf alag, khali disposable database aur naye, pehle se na-maujood document directory mein karein. CLI source database par restore aur existing storage directory overwrite karne se rokta hai; target confirmation mangta hai. Exact command aur required confirmation flags ke liye [README.md ka backup section](./README.md#backup-and-disaster-recovery-foundation) dekhein.

Backup chalate waqt document references banane/change karne wali writes pause karein. Database aur file copy transactionally consistent nahi hoti. CLI checksums corruption pakar sakte hain, lekin manifest signed nahi hai aur checksum malicious modification se protection nahi deta.

Proposed retention: daily 14 din, weekly 8 haftay, monthly 12 mahine. Proposed RPO ≤ 24 ghantay aur RTO ≤ 4 ghantay hain; yeh tested guarantees nahi. Production backups aur private documents encrypt karein, keys alag aur recoverable rakhein, off-site copy rakhein, aur restore drill/alerts establish karein.

## 9. Observability aur shutdown

- `/api/health/live` process liveness deta hai.
- `/api/health/ready` dependencies ready honay par hi success deta hai.
- Logs newline-delimited structured JSON hain aur request IDs correlation ke liye use hote hain.
- `ALERT_THRESHOLD`, `ALERT_WINDOW_MS`, aur `ALERTS_ENABLED` local alert behavior control karte hain.
- Built-in alerts local logs tak mehdood hain; external monitoring/paging configured nahi.
- Shutdown assignment poller rokta hai, HTTP/Socket.IO band karta hai, phir MongoDB disconnect karta hai; bounded timeout forced hang se bachata hai.

## 10. CI aur containers

Backend aur frontend ke separate Dockerfiles hain; runtime images non-root user use karti hain. Frontend image ko HTTPS `NEXT_PUBLIC_API_BASE_URL` build argument chahiye. Backend container ko runtime par private storage root aur persistent mount dena hoga.

`.github/workflows/ci.yml` build, tests, dependency audits, aur Docker image builds ke liye hai; yeh deploy nahi karta. Is environment mein Docker daemon unavailable tha, is liye local Docker image builds aur CI execution verify nahi huay.

## 11. Abhi ke issues / production blockers

| Priority | Issue | Asar | Production se pehle kya karein |
|---|---|---|---|
| HIGH | Production private storage aur backup encryption/persistence verify nahi | Documents/backup lost ya unauthorized access ka risk | Encrypted persistent storage, ACLs, alag key management, backup encryption aur recovery verify karein |
| HIGH | MongoDB backup/restore ka live test nahi | Database disaster par recovery time/data loss maloom nahi | Tools install/configure kar ke disposable target par full restore test karein |
| HIGH | External monitoring/paging nahi; application process-local state rakhti hai | Incidents miss ho sakte hain; multiple replicas unsafe hain | External alerts configure karein aur filhal single backend replica enforce karein |
| MEDIUM | Docker/CI local run nahi hua | Release pipeline ka execution confirm nahi | Docker-enabled environment mein CI aur dono image builds chalayen |
| MEDIUM | Full accessibility aur production HTTPS end-to-end testing baqi | Kuch UI/API integration issues reh sakte hain | Accessibility audit aur production-like HTTPS browser smoke run karein |

Doosri limitations: Stripe sandbox/account configuration aur signed webhook delivery verify nahi huay; production database recovery, full accessibility/device QA aur deployment baqi hain. Paid promotion billing, AI support aur push/SMS integrations implemented nahi. MongoDB unavailable honay ki wajah se latest assignment/restaurant-coordinate integration tests nahi chale. Full feature status [FEATURE_CHECKLIST.md](./docs/FEATURE_CHECKLIST.md) aur [PROJECT_AUDIT.md](./docs/PROJECT_AUDIT.md) mein hai.

## 12. Is work ki verification summary

Latest coordinate/dispatch milestone ke checks:

- Backend `npm run build` pass.
- Frontend `npx tsc --noEmit` pass aur `npm run build` pass.
- MongoDB integration tests nahi chalaye: `127.0.0.1:27017` par MongoDB listener available nahi tha.
- Browser shared local app `/login` par khula; authenticated checkout/tracking ya admin coordinate-save flow verify nahi hua.
- Stripe sandbox, Stripe webhook delivery, production database, Docker/CI aur production deployment verify nahi huay.

Pichlay milestones ki test history [TEST_REPORT.md](./docs/TEST_REPORT.md) mein hai; woh latest GPS/dispatch changes ke integration-test result ka badal nahi.

Yeh verification history hai, production readiness ka claim nahi.

## 13. Cost aur operational planning

Koi paid service, cloud resource, ya deployment is guide ke liye create nahi hua. Chhota single-host setup aam tor par tens of US dollars/month se shuru ho sakta hai; managed components, database, storage, backups, logs, transfer, email, aur load balancers cost ko tens se low hundreds ya zyada tak le ja sakte hain. Exact cost region, workload, retention, aur account eligibility par depend karegi. Free tier ko production backup/durability guarantee na samjhein.

## 14. Safety checklist

- Existing `.env` files aur credentials ko preserve karein; guide mein actual values na daalein.
- Production database par development/test scripts ya restore commands na chalayein.
- Existing private uploads ko delete, move, ya overwrite na karein.
- Restore hamesha naye database aur naye document target par karein.
- Secrets ko Git, logs, tickets, screenshots, ya chat mein na bhejein.
- Production launch se pehle security, privacy, backup, access control, and rollback approvals hasil karein.

## 15. Website ka current UI aur user experience

Yeh section current frontend code ko dekh kar likha gaya hai. Isay screenshots ya purani planning ke bajaye **abhi implemented behavior** ka visual handoff samjhein. Agar kisi detail mein farq ho to page/component ka current code source of truth hai.

### 15.1 Shared storefront design aur navigation

- Homepage aur customer storefront/account/auth pages ek hi shared `Header` use karti hain. Is mein BiteWay logo, Home, Menu, Restaurants, Deals aur Track Order links, Account/Workspace link, live cart count, aur signed-in user ke liye notification bell shamil hain. Auth pages par bhi customer header aata hai; restaurant/rider/admin auth flows workspace shell hi use karte hain.
- Alag `/deals` page maujood nahi; Deals navigation homepage ke `/#deals` section par le jati hai. Us section mein sirf existing/Admin-managed promotional content dikhaya jata hai, guaranteed discount ya coupon nahi.
- Desktop par navigation horizontal hai. Current page ya section ko highlight kiya jata hai; mobile/tablet par hamburger se right-side drawer khulta hai. Drawer mein Home, Menu, Restaurants, Deals, Track Order, Account aur cart count ke sath Cart links hain.
- Drawer ke bahar click, Escape, route change, ya desktop viewport par wapas jane se drawer band hota hai. Open rehte hue body scrolling rok di jati hai. Motion CSS se hai; reduced-motion preference ko support kiya gaya hai.
- Cart count signed-in customer ke actual cart se aata hai; cart updates par foran refresh hota hai. Guest ke liye count 0 hota hai. API error par `!` dikhaya jata hai, isay 0 items na samjhein.
- Customer-facing design system emerald `#087c5a`, white surfaces, pale green-gray canvas `#f5f8f6`, dark charcoal text aur soft borders/shadows use karta hai. Reusable tokens, button/input/card/badge styles `frontend/app/design-system.css` mein hain; customer route overrides `frontend/app/customer-pages.css` mein hain. Admin, restaurant owner aur rider workspaces ka apna role-specific styling hai.
- `CustomerFooter` customer routes par shared footer dikhata hai: Menu, Restaurants, Deals, Track Order, Account aur Cart. Homepage par alag footer copy nahi hai; isi component ko Admin-managed `footerText` ke sath render kiya jata hai. Admin, restaurant owner aur rider workspaces par customer footer/header apply nahi hotay.
- Root layout mein style load order `globals.css` → `design-system.css` → `customer-pages.css` hai. Is se legacy shared CSS ke baad storefront-specific tokens/overrides apply hotay hain.

### 15.2 Homepage (`/`)

Homepage ka current top-to-bottom order:

1. **Shared responsive navigation:** Desktop BiteWay header; mobile hamburger drawer, Account/Workspace aur actual cart count.
2. **Hero:** Admin-configurable headline/copy, “Good Food. Great Mood.” default title, restaurant/dish search aur restaurant browse CTA. Search existing `/menu?search=...` route use karta hai, jahan dish name, description aur restaurant name search hotay hain. Image priority: Admin-uploaded hero image, actual available dish image, available restaurant image/logo, phir original BiteWay illustration. Floating item card actual menu item/restaurant/price se banti hai.
3. **Promotions & highlights:** Admin-uploaded image banners alt text aur optional link ke sath, continuous marquee. Hover/focus par pause; custom images na hon to original BiteWay art. Images ko discount/price offer assume na karein—backend mein discount model nahi.
4. **Categories:** Admin-configured category names/images. Desktop grid; mobile par horizontal scrolling rail. Category select se existing `/menu?category=...` filter khulta hai.
5. **Featured dishes:** Available restaurants/items mein se pehle 4; aglay 4 hon to Explore row. Product card “View details” se shared dialog khulta hai; Add to cart dialog ke existing authenticated flow se hota hai. Rating/discount invent nahi hota.
6. **Optional reorder banner:** Admin on/off, copy aur shared hero/reorder image control karta hai.
7. **Restaurant discovery:** Latest 3 public restaurant records, actual cover/logo aur availability badge ke sath. Popularity/rating metric nahi hai; newest-first listing ko “popular ranking” nahi kaha jata.
8. **How BiteWay works:** Teen Admin-editable steps.
9. **Why BiteWay:** Real menus, visible availability, recorded order status updates—existing system behavior par based.
10. **Guest account banner:** Sirf signed-out users ke liye.
11. **Advertisement video:** Sirf enabled non-empty Admin playlist par render hoti hai.
12. **New restaurants:** Newest public restaurants ka circular-logo/initials rail.
13. **Footer:** Shared route-aware footer; homepage par Admin-configurable text, customer routes par Menu, Restaurants, Deals, Track Order, Account aur Cart links.

Testimonials, app download aur newsletter section add nahi kiye gaye: verified review data, mobile app download flow ya newsletter subscription backend maujood nahi. Promotional carousel ko real coupon/discount keh kar display nahi kiya jata.

Homepage par menu data latest 50 public restaurants se manga jata hai, lekin homepage menu cards banane ke liye un mein se pehle 12 restaurants ka menu load hota hai. Current homepage featured rows mein restaurant name “KFC” ho to us restaurant ke dishes filter out kiye jate hain; `/menu` catalog ka behavior alag hai. Featured product rail 4 columns desktop aur 2 columns tablet/mobile use karti hai; restaurant listing 3 desktop cards tak, responsive tablet/mobile layout mein.

### 15.3 Homepage video ads: exact current behavior

- Admin panel ke **Homepage** editor mein ordered playlist manage hoti hai. MP4 aur WebM accepted hain; har file maximum **30 MiB** ho sakti hai. Nayi upload playlist ke end mein add hoti hai; har video ko alag remove kiya ja sakta hai. Section enable/disable bhi wahin hota hai.
- Homepage par video ek centered, responsive 16:9 player mein aati hai, advertisement heading ke neeche. Uske baad “New restaurants” brand rail aur phir footer hai.
- Video `muted`, `autoPlay` aur `playsInline` hoti hai; native video controls render nahi kiye jate. Agar playlist mein ek hi video ho to woh loop hoti hai. Multiple videos upload order mein `ended` event ke baad agli video par jati hain, phir playlist ke start par laut-ti hain.
- Browser autoplay policy/device settings phir bhi playback rok sakte hain; browser behavior ko bypass karne ka code nahi hai.
- **Important implementation detail:** Video element conditional section mein page load par render hota hai. Abhi viewport/intersection observer nahi hai jo video ko sirf screen par aane par start kare. Agar requirement “user video tak scroll kare tabhi play ho” ho to woh alag change hoga.
- Pehle large video upload/validation issue ko address kiya gaya tha: videos ko image-size validation se nahi guzarna chahiye. Current frontend cap 30 MiB aur accepted formats ko validate karta hai; backend asset validation/storage rules bhi barqarar rehne chahiye.

### 15.4 New restaurant rail

- Rail public restaurant list ko newest-first order mein load karti hai. List ko har 60 seconds baad refresh kiya jata hai; yeh live push/WebSocket guarantee nahi hai.
- Logo ho to circular frame mein dikhaya jata hai, warna restaurant naam ka pehla letter fallback hai. Click se `/restaurants/{restaurantId}` khulta hai.
- Rail smooth scroll karti hai aur left/right controls available hain. Auto-scroll taqriban har 2.8 seconds par aglay card ki taraf jata hai; hover/focus aur reduced-motion preference par auto-scroll rukta hai. Ek hi restaurant ho to auto-scroll/controls nahi dikhte.

### 15.5 Discovery, menu aur product details

- **`/restaurants`:** Approved/public restaurants ki searchable listing, supported cuisine filter aur sort options, restaurant cards aur pagination. Current page 12 restaurants tak request karti hai. Loading/error/empty states actual API result ko dikhate hain; rating ya cuisine info invent nahi hoti.
- **`/menu`:** BiteWay catalog heading, dish/restaurant search, available category filters, sort options, dish cards aur pagination. Current page 8 restaurants ke menu data se items gather karti hai. Yeh har restaurant ka tamam menu ek hi request/page mein dikhane ka wada nahi hai. Partial menu failures ko warning ke taur par dikhaya jata hai.
- **`/restaurants/{restaurantId}`:** Restaurant cover/logo, name/details, actual availability, menu categories aur category-wise menu items. Restaurant unavailable ya item unavailable ho to ordering actions us status ko respect karte hain. Loading aur unavailable/error states bhi maujood hain.
- **Product dialog:** Homepage, menu aur restaurant menu cards existing `RestaurantMenuItemDialog` reuse karte hain. “View”/card action par image, dish name, description/price aur quantity controls ke sath detail dialog khulta hai. User quantity choose karke dialog ke Add to cart action se cart mein dalta hai.
- Is project mein abhi dish variations/modifier model (misal: size, crust, topping selection) assume na karein. Server cart/order calculations aur item availability authoritative hain.

### 15.6 Cart (`/cart`)

- Cart page emerald-accented storefront header ke neeche “YOUR CART”, breadcrumb, subtitle aur hero artwork dikhati hai; cream/white surface aur responsive layout use hota hai.
- Har cart item mein product thumbnail, naam/description, current item price, line total, quantity decrease/increase aur remove action hota hai. `Clear cart` bhi available hai. Quantity/availability changes existing cart API/service ke zariye save hoti hain; unavailable items aur invalid checkout state explicitly dikhte hain.
- Desktop par item list aur order summary side-by-side; mobile par stacked. Summary mein sirf server-provided subtotal, delivery fee aur total hote hain. Checkout action invalid/unavailable cart ke liye disabled/prevented hota hai.
- Recommendations available menu items se banti hain; restaurant-specific cart mein usi restaurant ke items dikhte hain, aur cart mein pehle se maujood items exclude hote hain. Recommendation API failure ko status/error ke taur par dikhaya jata hai.
- Cart khaali ho to “Your cart is feeling lonely!” empty state aur Explore Menu action dikhaya jata hai. Cart load/API error ko empty cart samajh kar chupaya nahi jata; guest ko login par route kiya jata hai.
- Cart persistence, customer ownership, quantity limits aur final amount backend cart logic par depend karte hain. Frontend ko total ka source of truth na banayein.
- Promo-code input, discount campaign calculation ya configurable tax current cart behavior ka hissa nahi hain jab tak backend implementation alag se add na ki jaye.

### 15.7 Checkout aur order lifecycle

- **`/checkout`** premium emerald visual design mein delivery form aur sticky order-summary card dikhata hai. Desktop/tablet par two-column layout, mobile par stacked layout hai. Header ke neeche Cart → Delivery → Payment → Confirmation progress indicator hai.
- Form mein Delivery/Pickup choice cards, delivery ke liye saved address cards, COD aur Stripe-hosted card payment choices hain. Pickup mein address required nahi; delivery mein valid saved address select hona chahiye. Guest ko sign-in par route kiya jata hai; loading, empty cart, API errors aur invalid cart/address states handle hotay hain.
- Summary mein restaurant name, item names/quantities/line totals, server subtotal, delivery fee aur server total hain. Cash/card payment explanation aur Back to cart link bhi hai. Promo code aur discount/tax calculation abhi implemented nahi.
- Checkout server-validated cart se idempotent order banata hai. Stripe ke liye API ek hosted session URL deta hai; card data BiteWay tak nahi aata. Signed webhook payment confirm karne ke baad hi order restaurant ko dikhaya jata aur delivery create hoti hai. `/checkout/return` confirmation ko backend se poll karta hai; browser redirect ko payment proof nahi samjha jata.
- Scheduled delivery, promo discounts, fake order success, ya checkout mein naya tax calculation implemented samajh kar document/design na karein.
- **`/orders`:** Customer ki paginated order history, backend statuses ke mutabiq status filter, order detail/tracking links aur backend-permitted cancellation. Pehla order na ho to empty state.
- **`/orders/{orderId}`:** Real order reference, ordered item snapshot, totals, status/timeline, payment/fulfillment details, delivery destination aur backend-permitted actions. Reorder current menu availability/current prices use karta hai, purani order price nahi.
- **`/orders/{orderId}/track`:** Backend se current status, payment information, delivery details, assigned rider aur actual timeline milti hai. Customer ki optional consented delivery location aur rider ki fresh consented location active accepted delivery tak restricted hain. Map/route/ETA user ke action par OSM/OSRM se mangwaya jata hai; ETA road-routing provider par depend karta hai. Coordinates ya live point absent/stale hon to fake location/ETA nahi banaya jata.
- **`/notifications`:** Authenticated users ke notifications, read/unread filters, pagination, mark-read actions aur loading/empty/error states. Customer ko storefront header/footer aur “Back to account” link milta hai; restaurant/rider/admin user ko customer header/footer ke baghair unke apne workspace ka return link milta hai.

### 15.8 Authentication aur account

- `/login`, `/register`, email verification aur forgot/reset password customer authentication flow ka hissa hain. Account/customer data auth provider aur backend APIs se aata hai; UI mein hard-coded demo account assume nahi karna.
- `/account` customer profile aur saved address management ke liye hai. Addresses ko checkout delivery selection mein istemal kiya jata hai.
- Navbar Account link guest ko login, customer ko account aur restaurant/rider/Super Admin user ko unke workspace tak le jata hai. Role-based routes/permissions ko UI-only check se replace na karein; backend authorization zaroori hai.
- Customer auth pages shared storefront header ke sath emerald-accented responsive card layout use karti hain. Restaurant, rider aur admin auth/workspace flows apne role-specific shell ko retain karte hain.
- Login/register, email OTP verification, forgot-password aur reset-password screens existing API validation, messages, resend timers aur token/OTP workflows preserve karti hain. Auth card layouts mobile par single-column hotay hain.
- Account page par profile, saved/default addresses, address add/edit/delete/default actions aur recent-order information hain. Address/order changes existing services se persist hotay hain.

### 15.9 Admin aur business workspaces

- **Super Admin dashboard:** Platform-level overview aur management screens. Restaurant listing mein restaurant manage/edit action se selected restaurant ka dashboard khola ja sakta hai. Yeh restaurant dashboard ke context mein navigation hai; isay customer cart, fake owner account ya nayi restaurant record creation na samjhein.
- **Super Admin → Restaurant details:** Verified map-pin latitude/longitude manually set ya clear ki ja sakti hai. Yeh location nearest-rider ranking ke liye hai; automatic geocoding nahi hoti.
- **Admin → Homepage:** Hero/search copy, reorder image/banner, category artwork, guest banner, featured/explore headings, restaurant section copy, 3 “How it works” steps, carousel images aur ad video playlist manage hoti hai. Carousel par max 12 images, JPEG/PNG/WebP aur image upload max 10 MiB. Video limits aur behavior upar diye gaye hain.
- **Restaurant workspace:** Restaurant owner apne restaurant profile, menu items/categories, availability, orders aur related restaurant operations manage karta hai. Super Admin selected restaurant context ko manage kar sakta hai.
- **Rider workspace:** Rider apna onboarding/availability aur assigned delivery/order lifecycle manage karta hai. Customer tracking/order status backend workflow se aata hai.
- Workspace pages ko customer site ke cards/layout ke mutabiq rewrite karne se pehle unki role-specific forms, permissions, order transitions aur APIs preserve karein. Detailed workflows [README.md](./README.md) mein hain.

### 15.10 Frontend code map

- [Homepage page](./frontend/app/page.tsx) aur [homepage styles](./frontend/app/HomePage.module.css) — homepage order, search, product/restaurant cards, video playlist, restaurants rail, responsive styles.
- [Design system](./frontend/app/design-system.css) — emerald tokens and reusable button, input, card, badge and dialog styles.
- [Shared Header](./frontend/components/layout/Header.tsx) aur [global styles](./frontend/app/globals.css) — nav, responsive drawer, cart count, common customer surface styles.
- [Admin homepage editor](./frontend/components/admin/AdminHomepageEditor.tsx) — carousel/content/video configuration.
- [Menu page](./frontend/app/menu/page.tsx), [restaurant listing](./frontend/app/restaurants/page.tsx) aur [restaurant details](./frontend/app/restaurants/%5BrestaurantId%5D/page.tsx) — discovery and product catalog.
- [Cart page](./frontend/app/cart/page.tsx), [cart styles](./frontend/app/cart/CartPage.module.css) aur [checkout page](./frontend/app/checkout/page.tsx) — cart and current checkout flow.
- Frontend API service files in `frontend/services/` and types in `frontend/types/` backend contract ke liye aham hain. UI redesign ke sath in contracts ko bina wajah replace na karein.

## 16. Backend architecture aur request lifecycle

Backend `backend/` mein Node.js, Express aur TypeScript API hai. MongoDB/Mongoose persistent records store karte hain; Socket.IO connected users ko in-app notifications deta hai. Frontend API origin `NEXT_PUBLIC_API_BASE_URL` se configure hota hai; local default `http://localhost:4000` hai. Backend ka API prefix `/api` hai.

### 16.1 Startup aur shutdown

1. `backend/src/server.ts` production environment validate karta hai.
2. Private document storage initialize hoti hai; phir MongoDB connection establish hota hai.
3. Development server `127.0.0.1` par bind hota hai; production server `0.0.0.0` par, trusted proxy/network rules ke peeche bind hona chahiye.
4. HTTP API start hoti hai, usi server par authenticated Socket.IO notifications attach hote hain, phir expired assignment offers ka background poller start hota hai.
5. Ready state tab mark hoti hai jab dependencies initialize ho chuki hon. `/api/health/ready` database/storage availability check karta hai; `/api/health/live` liveness ke liye hai.
6. `SIGINT`/`SIGTERM` ya server error par shutdown pehle assignment poller rokta hai, phir HTTP/Socket.IO connections close karta hai aur akhir mein MongoDB disconnect karta hai. Shutdown bounded/idempotent hai; failure structured log aur operational alert deta hai.

### 16.2 Express request pipeline

- `backend/src/app.ts` `x-powered-by` disable karta hai; trusted proxy hop count configuration se set hota hai. Optional Clerk middleware sirf tab mount hota hai jab `CLERK_SECRET_KEY` aur `CLERK_PUBLISHABLE_KEY` dono set hon.
- Request logging, Helmet security headers, exact-origin credentialed CORS, JSON parsing, phir routes mount hote hain. General JSON body limit 20 MB hai; homepage ad-video upload route ka parser base64 payload ke liye 42 MB tak hai (30 MiB video plus encoding overhead).
- Unknown `/api` paths standard not-found handler par aur thrown/async errors centralized error handler par jate hain. Public API errors aam tor par `{ success, message, data, error: { code } }` envelope mein hotay hain; validation ke liye fields detail ho sakti hai. Production 500 responses internal stack trace expose nahi karte.
- Request IDs aur sanitized structured logs observability ke liye hain; request body, tokens, cookies, private document bytes aur sensitive auth data log nahi hone chahiye. Health, logging, alerting aur proxy controls ki deployment details Sections 9–11 mein hain.

### 16.3 Backend source folders

| Folder/file | Zimmedari |
|---|---|
| `backend/src/server.ts`, `app.ts` | Startup, HTTP/Socket.IO lifecycle, global middleware, route mounting |
| `backend/src/routes/` | HTTP methods/paths, authentication, role/permission and CSRF middleware wiring |
| `backend/src/controllers/` | Request parsing, service invocation, HTTP status/response serialization |
| `backend/src/services/` | Auth, cart/order, delivery, payment, admin, notifications and site-settings business rules |
| `backend/src/models/` | Mongoose schemas, validators, indexes and immutable snapshot protections |
| `backend/src/middleware/` | Authentication, role/permission checks, ownership, CSRF, validation-adjacent handling, logging, errors |
| `backend/src/validation/` | Request/input validators by domain |
| `backend/src/config/`, `constants/` | Environment, MongoDB, delivery/payment configuration and domain status constants |
| `backend/src/utils/`, `types/` | Money/auth/storage/logging helpers and shared backend type contracts |
| `backend/src/scripts/` | Development seed, admin provisioning, backup/recovery and isolated integration tests |

Typical request chain: route middleware authenticates the request and checks authorization/CSRF, controller validates/extracts input, service enforces domain state and persistence rules, Mongoose schema/index enforces record-level invariants, then controller returns the API envelope. Existing controller/service/API boundaries ko UI request ke sath casually merge na karein.

## 17. Backend routes aur access map

Yeh route map domain ka navigation aid hai; har endpoint ka exact schema, query parameters, response aur status transition [README.md](./README.md) aur `backend/src/routes/` mein source se verify karein. Routes ka sirf frontend mein link chhupa hona authorization nahi hota: server middleware har protected request par check karta hai.

| Route group | Important endpoints | Access / kaam |
|---|---|---|
| Health | `GET /api/health`, `/api/health/live`, `/api/health/ready` | Public liveness/readiness; ready check dependencies |
| Public restaurants | `GET /api/restaurants`, `GET /:restaurantId`, `GET /:restaurantId/menu`, `GET /:restaurantId/images/:kind`, `GET /:restaurantId/menu-images/:imageId` | Approved/active restaurant, menu aur approved public image data |
| Public homepage settings | `GET /api/site-settings/homepage`, `/hero`, `/hero-image`, `/promotional-images/:slideId`, `/category-images/:imageId`, `/homepage-ad-video/:videoId` | Public homepage configuration aur active public assets |
| Authentication | `/api/auth/csrf`, `register`, role-specific owner/rider registration, `verify-email`, `resend-otp`, `login`, `forgot-password`, `reset-password`, `me`, `rbac`, `link-clerk`, `logout` | Account lifecycle, cookie session, CSRF bootstrap, RBAC context; write actions rate-limited as configured |
| Customer addresses | `/api/customer/addresses` GET/POST; `/:addressId` PATCH/DELETE; `/:addressId/default` PATCH | Authenticated customer ki apni addresses |
| Customer cart | `/api/customer/cart` GET/DELETE; `/items` POST; `/items/:menuItemId` PATCH/DELETE | Authenticated customer cart, server-validated products and quantities |
| Customer orders | `/api/orders` GET/POST; `/summary`; `/:orderId`; `/:orderId/timeline`; `/:orderId/delivery`; `/:orderId/payment`; `/:orderId/reorder`; `/:orderId/cancel`; `/:orderId/cancellation` | Customer ke apne orders; ownership + allowed state checks |
| Restaurant owner | `/api/restaurant-owner/dashboard`, `/application`, `/profile`, `/documents/:documentId`, `/menu`, `/menu/categories`, `/orders`, `/sales`, order status/cancel/pickup-payment routes | Authenticated, approved owner ke restaurant/menu/orders; pending/rejected applications ke limited routes |
| Rider | `/api/rider/dashboard`, `/availability`, `/application`, `/documents/:documentId`, `/assignments/current`, assignment accept/reject, `/deliveries`, current delivery lifecycle, `/cash-ledger`, `/cash-returns` | Authenticated rider; profile status, eligibility, assignment and delivery state enforce hotay hain |
| Super Admin | `/api/admin/dashboard/summary`, customers, restaurants, restaurant management, riders, deliveries/assignment, orders, payments, cash-return management | Active, verified `SUPER_ADMIN` plus route-specific permission; state-changing actions CSRF protected |
| Notifications | `/api/notifications` GET, `/:notificationId/read` PATCH, `/read-all` POST | Authenticated recipient ki own notification history/read-state |
| Development email mailbox | `GET /api/dev/mailbox?email=...` | Sirf development mein jab SMTP configured na ho; loopback-only synthetic OTP inspection; production mein route mount nahi hota |

Admin route families additionally include homepage settings/carousel/category/ad-video mutation; customer search/detail/order and account status; restaurant approval/rejection plus selected-restaurant profile/menu/orders/sales management; rider review/suspension/reactivation and documents/history; delivery list/manual assignment initiation; order cancellation; payment reporting; COD return review. Is listing mein duplicate har action ko dobara lamba karne ke bajaye exact routes ki authority README aur route files ko di gayi hai.

## 18. MongoDB domain model aur relationships

Core records MongoDB mein Mongoose schemas se define hain. Foreign-key jaisa reference `ObjectId` se hota hai; database relation SQL cascade nahi hai. Existing records ko startup/seed code automatically rewrite ya delete nahi karta.

| Model | Purpose / relationship |
|---|---|
| `User` | Identity, email verification, role/status, password hash/token version aur optional Clerk link. Restaurant owner/rider/customer/Super Admin role is record se aata hai. |
| `Restaurant` | Owner reference, public profile, address/contact/cuisine/hours, approval/availability, commission aur image metadata. Owner ek se zyada restaurants own kar sakta hai. |
| `MenuItem` | Restaurant reference, dish name/details/category, integer-cent price, availability aur optional private image reference. Category alag collection nahi. |
| `CustomerAddress` | Customer-owned saved destination, label/recipient/contact, address components aur default flag. |
| `CustomerCart` | Customer ke liye unique persisted cart; restaurant-bound available menu items aur quantity. Guest cart nahi. |
| `Order` | Customer/restaurant references, order type/status, purchased item/pricing snapshot, immutable address snapshot, payment state, idempotency fingerprint aur status history. |
| `Delivery` | Delivery-type order se one active delivery; customer/restaurant/rider references, assignment/delivery statuses, times, failure, address snapshot/version. Pickup ka delivery record nahi. |
| `DeliveryHistory`, `AssignmentHistory` | Delivery lifecycle/assignment attempts ki audit history; assignment history guarded state transition se mutate hoti hai. |
| `RiderProfile` | Rider `User` se separate; application/status/availability, personal/vehicle data, document metadata and review history. |
| `PaymentHistory` | Append-only COD collection/return events, amount, actor, timestamps, status transitions and idempotency. |
| `OrderCancellationHistory` | Cancellation actor/reason, prior order/delivery/payment state, handoff attestation and return state. |
| `RiderCashReturn` | Rider se restaurant/platform ko COD remittance request aur review/confirmation workflow. |
| `Notification` | Recipient-owned persistent, deduplicated notification and read state. |
| `SiteSettings` | Homepage text, category/promotional image and ad video configuration/reference. |
| `AdminAuditLog` | Sensitive admin review/document actions ka metadata audit; passwords/OTP/document content nahi. |

**Money:** `MenuItem.price`, order unit prices, line totals, subtotal aur delivery fee integer USD cents hain. `$12.34` ka stored value `1234` hai. Money conversion ke liye `backend/src/utils/money.ts` use karein; floating point ko direct database money na banayein. Restaurant commission rate percentage hai, cents nahi.

**Important indexes:** Unique user email; unique customer cart; customer/restaurant order timelines; payment lookup; customer idempotency per order; unique payment ledger idempotency; aur active delivery uniqueness per order/per assigned rider. Index definitions schema files mein hain; production existing data par indexes create karne se pehle duplicates check karein. Schema details/migration notes [README.md](./README.md) ke database section mein hain.

## 19. Business flows aur invariants

### 19.1 Registration, verification aur approval

- Customer public registration sirf customer account banati hai. Request body se role/status inject karke privilege nahi milta.
- Restaurant owner onboarding owner account aur restaurant application ko pending state mein banata hai. Email OTP verification, Admin review aur restaurant approval separate gates hain.
- Rider onboarding `User` aur `RiderProfile` ko alag rakhta hai, required personal/vehicle data aur private verification documents collect karta hai. Review decision ke baad hi operational eligibility milti hai.
- Password bcrypt se hash hota hai; OTP cryptographically generated, HMAC-hashed at rest, expiring, attempt-limited aur rate-limited hai. Email delivery SMTP se; development SMTP absent ho to local in-memory mailbox. Production SMTP/config error ko fake successful delivery mein convert nahi karna.
- Super Admin creation public API se nahi hoti: manual `admin:provision` CLI, explicit operator verification aur local/production safeguards se hoti hai.

### 19.2 Authentication, authorization aur CSRF

- Primary session `HttpOnly` cookie mein short-lived signed JWT hai; JSON response se access token return nahi hota. Current MongoDB user role/status/email verification aur token version check hote hain, sirf client role/JWT role par bharosa nahi.
- Optional Clerk integration tabhi active hoti hai jab dono Clerk keys set hon. Cookie-based session maujood ho to legacy cookie auth use hoti hai; warna configured Clerk identity ko existing `User.clerkUserId` se map kiya jata hai. `link-clerk` authorized linking route hai, alag cart/order store nahi.
- `RESTAURANT_OWNER` aur `RESTAURANT` permissions mein canonical `RESTAURANT` role map hote hain. Customer, Restaurant, Rider, Super Admin permissions `backend/src/utils/permissions.ts` mein centralized hain.
- Protected mutations cookie/header double-submit CSRF token compare karte hain (`csrf` cookie + `x-csrf-token` header). Signup/login/reset par bhi route-specific CSRF/rate-limit policy apply hoti hai.
- Ownership checks database-derived IDs par hon; kisi client-submitted owner/customer/rider ID ko authority na dein. Admin route role gate ke baad permission-specific check bhi use karta hai.

### 19.3 Cart se order tak

1. Customer ki cart MongoDB mein persisted hoti hai, ek restaurant tak limited hoti hai; item availability/restaurant status server par verify hota hai.
2. Checkout request delivery/pickup type, delivery ke liye customer-owned `addressId`, `COD` ya `STRIPE` aur unique idempotency key bhejti hai. Client-supplied prices, totals, restaurant name, item description/options authoritative nahi hote; server cart aur current menu se amount rebuild karta hai.
3. Successful order purchase lines aur delivery address ka immutable snapshot rakhta hai. Order idempotency unique customer/key se retry duplicate order/delivery create nahi karti; same key/different request conflict hai.
4. COD order persistence ke baad cart clear hoti hai aur delivery order ka `PENDING_ASSIGNMENT` record banta hai. Stripe cart hosted payment session create hone tak rehti; signed paid webhook se pehle delivery/restaurant notification nahi banti. Pickup ke liye delivery record nahi hota.
5. Restaurant status transitions `PLACED → ACCEPTED → PREPARING → READY`; invalid/skipped transitions conflict/error return karte hain. Delivery status separate lifecycle hai, order status ka substitute nahi.
6. Customer order list/detail/timeline ownership-filtered hain. Reorder purane order ki price use nahi karta: currently available menu items/current prices cart mein add hotay hain; unavailable items report/skip hote hain.

### 19.4 Rider eligibility, assignment aur delivery

- Rider `ONLINE` tabhi ho sakta hai jab account active/verified, rider profile approved, required documents present aur driving license valid ho. Ineligible/rejected/suspended rider offline force hota hai; `BUSY` assignment workflow state hai.
- Restaurant owner delivery order ko `READY` kare tab automatic assignment engine ko kaam diya jata hai. Assignment engine eligible/available rider ko bounded offer deta hai; configured defaults offer timeout 60 sec aur maximum 3 automatic attempts hain. Expired/rejected offers history mein record hote hain, next offer process poller se hota hai.
- Restaurant coordinates maujood hon to assignment eligible `ONLINE` riders ko unki fresh (2 minute ke andar) aur explicitly consented location ke mutabiq straight-line distance se rank karta hai; yeh road distance nahi. Restaurant/rider coordinates usable na hon to workload, recent assignment count aur fairness-based fallback use hota hai. Coordinates manually verified honi chahiye.
- Rider location opt-in ke baad online/busy state mein bheji ja sakti hai; backend writes ko kam az kam 10 seconds tak throttle karta hai. Location customer aur assigned rider ke darmiyan sirf active accepted delivery par share hoti hai. Offline/terminal delivery par location clear hoti hai; customer delivery point ki expiry 24 ghantay hai.
- Accepted assignment rider ko delivery se associate karta hai; active delivery per rider unique hai. Rider API hi pickup, start/out-for-delivery, COD collection, complete ya fail transitions kar sakti hai, with assignment ownership and state checks.
- Delivery failure cash collect/paid mark nahi karti. Delivery completion ke liye required payment/collection and state rules apply. Timeline `DeliveryHistory`/`AssignmentHistory` ke actual events se banti hai; absent historical stages ko invent karke reconstruct nahi kiya jata.

### 19.5 COD, cancellation aur cash accounting

- COD orders initially unpaid aur Stripe orders payment-pending state se shuru hote hain. Stripe hosted Checkout + signed webhook amount/status verify karte hain; paid confirmation se pehle restaurant ko Stripe order nahi dikhta. Customer paid Stripe order ke terminal state par full/partial refund request kar sakta hai; Super Admin approve/reject karta hai. Successful refunds idempotent Stripe requests aur append-only ledger events use karte hain. Yeh flows code mein hain lekin is workspace mein Stripe sandbox se verify nahi huay. Zero-cent delivery-fee default retained hai; configured fee schedule exists nahi.
- Rider delivery cash sirf assigned active rider, eligible delivery state aur exact server-computed cents ke liye record kar sakta hai. Pickup COD restaurant owner exact amount receive karne ke baad `READY` par confirm karta hai.
- `PaymentHistory` ledger append-only hai. Duplicate/idempotent event handling aur exact amount/state validation is ledger ko payment truth banati hai; order payment status akela cash collection ka proof nahi.
- Customer cancellation sirf `PLACED` state mein; owner/admin cancellation ke apne allowed-state/ownership checks hain. Food handoff ke baad cancel nahi hota. Cancellation history immutable audit record hai; active offers invalidate aur rider capacity release hoti hai.
- Already collected COD automatic refund nahi hota. Full exact physical cash return ko authorized Super Admin confirm kare tab ledger event aur `REFUNDED` status update hota hai. Partial return aur unverified legacy cash unsupported hain. Stripe pending/paid cancellation normal workflow mein blocked hai; paid Stripe refunds ke liye upar diya gaya explicit request/approval flow use hota hai.

### 19.6 Notifications, homepage assets aur private files

- Notification service domain events se deduplicated MongoDB notification banata hai. Socket.IO connection authenticated cookie se user/role revalidates karke server-derived room join karta hai; client arbitrary room select nahi karta. REST history socket miss/disconnect ko cover karti hai.
- Push notification aur SMS provider integration abhi configured/implemented nahi; maujooda notifications in-app REST/Socket.IO tak mehdood hain.
- Private owner/rider identity documents generated IDs/filenames ke sath private storage mein hote hain; access owner/rider/Super Admin endpoint se authorized hota hai. Inhein `public/` ya static web route mein copy na karein. Public restaurant/menu/homepage images sirf explicitly approved public asset routes se serve hote hain.
- Local document provider default `backend/private/` use karta hai; production ko absolute `PRIVATE_DOCUMENT_STORAGE_ROOT`, persistent restricted volume aur infrastructure-provided encryption/backups chahiye. Existing references move/rename karne se files break ho sakti hain.
- Homepage content `SiteSettings` mein persist hota hai; media private `platform-assets` namespace mein store aur public settings endpoints se serve hoti hai. Video list order/visibility backend persistence ka hissa hai. Existing file cleanup/migration ko bina explicit storage workflow na invent karein.

## 20. Backend configuration, test suites aur operational constraints

### 20.1 Configuration

Existing local `backend/.env` ko overwrite na karein; fresh local setup ke liye README mein documented values manually configure karein. Main configuration:

| Variable | Use |
|---|---|
| `MONGODB_URI` | MongoDB connection; credentials safe secret manager/env se |
| `PORT` | API port; default 4000, 1–65535 integer |
| `CLIENT_ORIGIN` | Comma-separated exact HTTP(S) frontend origins; production mein HTTPS-only |
| `JWT_SECRET`, `OTP_HASH_SECRET` | Separate strong secrets, production mein required |
| `TRUST_PROXY_HOPS` | Trusted reverse-proxy count; production mein explicitly set, never blindly trust all |
| `PRIVATE_DOCUMENT_STORAGE_ROOT` | Production absolute persistent private-file root |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, `SMTP_USER`, `SMTP_PASSWORD` | OTP email. Auth user/password dono set ya dono absent |
| `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY` | Optional external identity middleware; dono together |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Stripe-hosted Checkout and signed webhook; dono together; backend only |
| `DELIVERY_ASSIGNMENT_TIMEOUT_SECONDS`, `DELIVERY_MAX_ASSIGNMENT_ATTEMPTS` | Assignment offer timeout and capped automatic retry attempts |
| `ALERT_THRESHOLD`, `ALERT_WINDOW_MS`, `ALERTS_ENABLED` | Process-local threshold alerts to structured logs |
| `BACKUP_DATABASE` | Backup CLI mein exact target DB name; database tooling CLI prerequisite |

`NODE_ENV=production` startup required HTTPS origins, auth secrets, explicit proxy hops and private storage setup ko validate karta hai. SMTP missing ho to production email-dependent auth success simulate nahi karta. Local env and backups mein real secret values kabhi documentation/chat/Git mein na likhein.

### 20.2 Backend test commands

`backend/package.json` ke scripts test targets hain; relevant suite se start karein. Domain coverage:

| Suite | Coverage |
|---|---|
| `npm run test:rbac` | Roles, permissions and protected route access |
| `npm run test:restaurant-owner` | Owner onboarding, OTP and application lifecycle |
| `npm run test:rider-onboarding`, `test:rider-availability` | Rider application/documents, approval and availability eligibility |
| `npm run test:admin-restaurants`, `test:admin-riders`, `test:admin-customers` | Super Admin management, review and account/customer operations |
| `npm run test:delivery-models`, `test:assignment-engine`, `test:delivery-execution` | Delivery data invariants, offer/retry engine and rider transitions |
| `npm run test:customer-addresses`, `test:ordering-workflow`, `test:customer-orders` | Address ownership/snapshots, cart/order creation, history/reorder |
| `npm run test:payment-lifecycle`, `test:pickup-payment`, `test:rider-cash-returns` | COD ledger, pickup collection and cash reconciliation |
| `npm run test:order-cancellation` | Allowed cancellation states, audit and return safety |
| `npm run test:notifications` | Persistent/socket notifications and read ownership |
| `npm run test:homepage-settings` | Admin homepage settings, carousel and video handling |
| `npm run test:private-document-storage`, `test:backup-recovery` | Private storage validation and backup/recovery primitives |
| `npm run test:server-lifecycle`, `test:operational-foundation` | Shutdown, readiness/logging/alert operational behavior |
| `npm run test:dev-mailbox` | Development-only mailbox and safety gates |

Run `npm run build` in `backend/` for TypeScript compilation. `npm run seed:dev` is a manual local-only idempotent development seed, not server startup or production fixture provisioning. `npm run admin:provision` is separate manual operator action. Backup command requires MongoDB Database Tools. Integration scripts intentionally refuse production/non-local database hosts where stated, and use unique disposable test DBs; inspect test output and never point tests at production.

### 20.3 Constraints another developer must preserve

- Single backend instance only: rate limits, notification sockets and assignment polling are process-local. Horizontal replicas require a shared limiter, Socket.IO adapter and coordinated single-leader poller first.
- GPS sharing, OSM/OSRM customer map/ETA, manually verified restaurant coordinates aur nearest-rider ranking implemented hain; road-distance ranking, automatic geocoding aur existing restaurants ke liye automatic coordinate population nahi.
- Paid promotion campaign billing/analytics, AI support, push/SMS providers, wallet, scheduled delivery, real-time restaurant-hours engine aur guest cart implemented nahi. Homepage banners/ads ko paid promotion ya discount samajhna ghalat hai.
- Stripe Checkout/refund code implemented hai, magar test credentials, sandbox checkout/webhook verification aur production configuration baqi hain.
- No automatic schema migration, dollar-to-cents conversion, destructive seed, database reset, private-file move or public identity-document route.
- Production storage encryption, off-site backup scheduling, external paging/monitoring, full disaster recovery rehearsal, live SMTP and production deployment are operational responsibilities, not guaranteed by local code/tests.
- Existing indexes/legacy values may make migrations nontrivial. Review model/index changes against real-data counts and use a separately backed-up, approved migration; never “fix” collisions by deleting existing customer, restaurant, order or upload data.

### 20.4 Backend source map

- [API app and middleware mounting](./backend/src/app.ts), [startup/shutdown](./backend/src/server.ts), [environment validation](./backend/src/config/env.ts).
- [Auth routes](./backend/src/routes/authRoutes.ts), [customer order routes](./backend/src/routes/customerOrderRoutes.ts), [Super Admin route map](./backend/src/routes/adminRoutes.ts).
- [RBAC permission definitions](./backend/src/utils/permissions.ts), [authentication middleware](./backend/src/middleware/authenticate.ts), [CSRF middleware](./backend/src/middleware/requireCsrfToken.ts), [central error handler](./backend/src/middleware/errorHandler.ts).
- Domain routes, controllers, services and Mongoose models live in the matching `backend/src/{routes,controllers,services,models}/` folders. [Backend README](./README.md) has the long-form API request/response, storage, backup, security and workflow reference.

## 21. Implemented behavior aur pending requests mein farq

**Already implemented (current code ke mutabiq):**

- Shared customer navigation aur responsive animated mobile drawer.
- Homepage Admin-managed content, moving image carousel aur multiple-video playlist (30 MiB each).
- Homepage new-restaurant circular-logo rail.
- Product detail dialog ke baad Add to cart.
- Existing cart persistence/quantity/remove flow aur server-backed checkout/order creation.
- Hosted Stripe Checkout, signed webhook confirmation aur customer refund request/Super Admin approval flow; external Stripe sandbox abhi verify nahi.
- Optional customer/rider GPS consent, active-delivery live tracking, OSM/OSRM map/ETA on user action, admin-managed verified restaurant coordinates aur nearest eligible rider dispatch.
- Restaurant, rider, customer aur Super Admin ke role-based workflows.

**Abhi requested magar complete nahi / is guide mein complete feature na samjhein:**

- Paid promotion campaign lifecycle/billing, AI support, push/SMS delivery aur broader accounting/reconciliation exports.
- Stripe sandbox/live account verification, production deployment, full accessibility/device QA aur MongoDB-backed latest integration suites.
- Scheduled delivery, real promo-code discounts, configurable tax/fee rules aur automatic geocoding/road-distance rider dispatch.
- Homepage video ko sirf viewport mein aane par start karna; current page par explicit viewport observer nahi.
- Homepage carousel/video ki configured upload limits se zyada upload.

Yeh status implementation snapshot hai. Naya code merge hone par guide aur status dono update karein; past user request ko feature-completion ka saboot na samjhein.

## 22. Doosre AI/developer ke liye copy-paste brief

> Yeh existing BiteWay food-delivery repository hai; naya project ya duplicate navbar/cart/checkout/backend mat banao. Pehle `guide.md` aur `README.md` parho, phir relevant frontend page, backend route/controller/service/model, API types aur tests inspect karo. Existing auth, MongoDB data, API contracts, CSRF, role/ownership checks, cart/order amounts, idempotency, status transitions, payment ledger aur private storage preserve karo. Customer pages emerald `#087c5a` design system, shared header/footer use karti hain; homepage mein Admin-managed carousel/video playlist aur new-restaurant rail hain, product add karne se pehle detail dialog khulta hai. `/checkout` COD aur Stripe-hosted payment support karta hai; webhook signature aur server-confirmed status ke baghair payment paid mark na karein. Customer refunds, GPS consent/live tracking aur nearest-rider dispatch implemented hain; Stripe sandbox verification, paid promotions, AI support, push/SMS, scheduled delivery, discount rules aur browser autoplay bypass implemented claim mat karo. Surgical changes karo, related docs update karo aur focused tests/build chalao. Existing records, environment files, private documents ya indexes ko overwrite/delete mat karo.

## 23. Detailed references

- [Project README](./README.md) — feature-level behavior, APIs, test instructions, storage, backup, deployment, aur limitations.
- [Backend package scripts](./backend/package.json) — run/build/test command names.
- [Frontend package scripts](./frontend/package.json) — frontend run/build commands.
- [CI workflow](./.github/workflows/ci.yml) — automated checks; workflow khud deployment nahi karta.

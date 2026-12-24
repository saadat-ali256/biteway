import { test, expect, request as playwrightRequest } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { io } from "socket.io-client";

const API_BASE = process.env.E2E_API_URL || "http://localhost:4010";
const SEED_PATH =
  process.env.E2E_SEED_PATH ||
  path.resolve(
    process.cwd(),
    "../../../../../.gemini/antigravity/brain/af0bcab9-8384-45b3-9363-a756eb28625e/scratch/e2e-seed.json"
  );
const LOCATION_STORAGE_KEY = "biteway_confirmed_customer_location_v1";

function loadSeed() {
  if (!fs.existsSync(SEED_PATH)) {
    throw new Error(`Missing E2E seed metadata at ${SEED_PATH}`);
  }
  return JSON.parse(fs.readFileSync(SEED_PATH, "utf8"));
}

function buildStoredLocation(overrides) {
  return {
    latitude: 31.5204,
    longitude: 74.3587,
    displayAddress: "Gulberg III, Lahore",
    streetAddress: "Main Blvd Gulberg III",
    houseNumber: "",
    apartment: "",
    area: "Gulberg",
    city: "Lahore",
    country: "Pakistan",
    postalCode: "",
    deliveryInstructions: "",
    confirmedAt: new Date().toISOString(),
    source: "map_pin",
    ...overrides
  };
}

async function createAuthedApiSession(email, password = "Password123!") {
  const ctx = await playwrightRequest.newContext({
    baseURL: API_BASE
  });
  const csrfRes = await ctx.get("/api/auth/csrf");
  expect(csrfRes.ok(), `CSRF fetch failed: ${csrfRes.status()}`).toBeTruthy();
  const csrfJson = await csrfRes.json();
  const csrfToken = csrfJson.data?.csrfToken;
  expect(csrfToken).toBeTruthy();

  const loginRes = await ctx.post("/api/auth/login", {
    headers: { "x-csrf-token": csrfToken },
    data: { emailOrPhone: email, password }
  });
  expect(loginRes.ok(), `API login failed for ${email}: ${loginRes.status()} ${await loginRes.text()}`).toBeTruthy();
  const loginJson = await loginRes.json();
  const state = await ctx.storageState();
  const cookieHeader = (state.cookies || []).map((c) => `${c.name}=${c.value}`).join("; ");

  return {
    user: loginJson.data?.user,
    csrfToken,
    cookieHeader,
    ctx,
    get: (url) => ctx.get(url),
    post: (url, data) => ctx.post(url, { headers: { "x-csrf-token": csrfToken }, data }),
    patch: (url, data) => ctx.patch(url, { headers: { "x-csrf-token": csrfToken }, data }),
    put: (url, data) => ctx.put(url, { headers: { "x-csrf-token": csrfToken }, data }),
    dispose: () => ctx.dispose()
  };
}

async function uiLogin(page, email, password = "Password123!") {
  const navRes = await page.goto("/login", { waitUntil: "load" });
  if (navRes && navRes.status() >= 400) {
    await page.waitForTimeout(800);
    await page.goto("/login", { waitUntil: "load" });
  }
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await expect(page.locator('input[name="emailOrPhone"]')).toBeVisible({ timeout: 15000 });
  await page.locator('input[name="emailOrPhone"]').fill(email);
  await page.locator("#password").fill(password);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
    page.locator('button.auth-submit[type="submit"]').click()
  ]);
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15000 }).catch(() => undefined);
}

/**
 * Installs a controllable navigator.geolocation shim inside a browser context so
 * we can deterministically test PERMISSION_DENIED, POSITION_UNAVAILABLE,
 * TIMEOUT, low accuracy (>500m), high accuracy, and watchPosition movement.
 * NOTE: Tests browser Geolocation API handling under Chromium emulation, NOT physical GPS radio hardware.
 */
async function installControlledGeolocation(page, initialState) {
  await page.addInitScript((state) => {
    window.__bwGeoState = { ...state };
    const watchers = new Map();
    let nextWatchId = 1;

    function buildPos(coords) {
      return {
        coords: {
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy ?? 18,
          altitude: null,
          altitudeAccuracy: null,
          heading: coords.heading ?? null,
          speed: coords.speed ?? null
        },
        timestamp: coords.timestamp ?? Date.now()
      };
    }

    function buildErr(code, message) {
      const err = new Error(message || "Geolocation error");
      err.code = code;
      err.PERMISSION_DENIED = 1;
      err.POSITION_UNAVAILABLE = 2;
      err.TIMEOUT = 3;
      return err;
    }

    const geoMock = {
      getCurrentPosition(success, error) {
        const s = window.__bwGeoState;
        setTimeout(() => {
          if (s.mode === "error") {
            error?.(buildErr(s.code, s.message));
            return;
          }
          success(buildPos(s));
        }, s.delayMs ?? 30);
      },
      watchPosition(success, error) {
        const id = nextWatchId++;
        watchers.set(id, { success, error });
        window.__bwGeoWatchCount = (window.__bwGeoWatchCount || 0) + 1;
        window.__bwGeoActiveWatchers = watchers.size;
        const s = window.__bwGeoState;
        setTimeout(() => {
          if (!watchers.has(id)) return;
          if (s.mode === "error") {
            error?.(buildErr(s.code, s.message));
            return;
          }
          success(buildPos(s));
        }, s.delayMs ?? 30);
        return id;
      },
      clearWatch(id) {
        watchers.delete(id);
        window.__bwGeoClearedCount = (window.__bwGeoClearedCount || 0) + 1;
        window.__bwGeoActiveWatchers = watchers.size;
      }
    };

    window.__bwEmitWatchPosition = (coords) => {
      window.__bwGeoState = { mode: "ok", ...coords };
      for (const { success } of watchers.values()) {
        success(buildPos(coords));
      }
    };

    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      get: () => geoMock
    });
  }, initialState);
}

test.describe("BiteWay Real Browser GPS, Search, 5KM Filter, Owner/Branch & Live Tracking", () => {
  test("1. Customer browser GPS: grant, deny, unavailable, timeout, low accuracy & reload persistence", async ({
    browser
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 820 },
      permissions: ["geolocation"]
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await installControlledGeolocation(page, {
      mode: "ok",
      latitude: 31.5005,
      longitude: 74.3312,
      accuracy: 22
    });

    await page.goto("/", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    const locBtn = page.locator(".bw-header-loc-icon-btn");
    await expect(locBtn).toBeVisible();
    const modal = page.locator('[role="dialog"][aria-labelledby="bw-customer-location-modal-title"]');
    await locBtn.click();
    if (!(await modal.isVisible())) {
      await page.waitForTimeout(700);
      await locBtn.click();
    }
    await expect(modal).toBeVisible({ timeout: 12000 });
    await expect(modal.locator(".bw-map-canvas-el")).toBeVisible();

    // Permission granted -> Use GPS
    await modal.locator(".bw-map-gps-btn").click();
    await expect(modal.locator(".bw-map-pin-coords")).toContainText("31.50050, 74.33120");
    await expect(modal.locator(".bw-map-pin-coords")).toContainText("22 m");

    // Permission denied (code 1)
    await page.evaluate(() => {
      window.__bwGeoState = { mode: "error", code: 1, message: "User denied Geolocation" };
    });
    await modal.locator(".bw-map-gps-btn").click();
    await expect(modal.locator(".bw-map-alert.error")).toContainText(/permission|denied/i);
    await expect(modal.locator(".bw-map-pin-coords")).toContainText("31.50050, 74.33120");

    // Location services disabled (code 2 - POSITION_UNAVAILABLE)
    await page.evaluate(() => {
      window.__bwGeoState = { mode: "error", code: 2, message: "Location unavailable" };
    });
    await modal.locator(".bw-map-gps-btn").click();
    await expect(modal.locator(".bw-map-alert.error")).toContainText(/disabled|unavailable/i);

    // Timeout (code 3 - TIMEOUT)
    await page.evaluate(() => {
      window.__bwGeoState = { mode: "error", code: 3, message: "Timed out" };
    });
    await modal.locator(".bw-map-gps-btn").click();
    await expect(modal.locator(".bw-map-alert.error")).toContainText(/timed out/i);

    // Low accuracy GPS (>500m warning MUST NOT be overwritten by reverse geocode)
    await page.evaluate(() => {
      window.__bwGeoState = {
        mode: "ok",
        latitude: 31.515,
        longitude: 74.345,
        accuracy: 1650
      };
    });
    await modal.locator(".bw-map-gps-btn").click();
    await expect(modal.locator(".bw-map-pin-coords")).toContainText("31.51500, 74.34500");
    await expect(modal.locator(".bw-map-pin-coords")).toContainText("1650 m");
    await expect(modal.locator(".bw-map-gps-warning")).toContainText(/accuracy|1650/i);

    // Confirm location & verify reload persistence
    await modal.getByRole("button", { name: /confirm location/i }).click();
    await expect(modal).toBeHidden();
    const savedBeforeReload = await page.evaluate((k) => localStorage.getItem(k), LOCATION_STORAGE_KEY);
    expect(savedBeforeReload).toBeTruthy();
    expect(JSON.parse(savedBeforeReload).latitude).toBeCloseTo(31.515, 3);

    await page.reload({ waitUntil: "load" });
    await expect(page.getByRole("button", { name: /^Clear$/i })).toHaveCount(0);
    const savedAfterReload = await page.evaluate((k) => localStorage.getItem(k), LOCATION_STORAGE_KEY);
    expect(JSON.parse(savedAfterReload).latitude).toBeCloseTo(31.515, 3);
    expect(pageErrors).toEqual([]);
    await context.close();
  });

  test("2. Customer fuzzy/exact search ('muslim town yasir hostal'), map click & pin drag update coords + address", async ({
    browser
  }) => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
    const page = await context.newPage();

    await page.goto("/", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    const locBtn = page.locator(".bw-header-loc-icon-btn");
    await expect(locBtn).toBeVisible();
    const modal = page.locator('[role="dialog"][aria-labelledby="bw-customer-location-modal-title"]');
    await locBtn.click();
    if (!(await modal.isVisible())) {
      await page.waitForTimeout(700);
      await locBtn.click();
    }
    await expect(modal).toBeVisible({ timeout: 12000 });
    await expect(modal.locator(".bw-map-canvas-el")).toBeVisible();

    // Test fuzzy landmark query reported by user ('muslim town yasir hostal')
    const searchInput = modal.locator('input[aria-label="Search address"]');
    await searchInput.fill("muslim town yasir hostal");
    await modal.locator(".bw-map-search-btn").click();

    await expect(modal.locator(".bw-suggestion-item, .bw-map-suggestion-item").first()).toBeVisible({ timeout: 15000 });
    await modal.locator(".bw-map-suggestion-item").first().click();
    await page.waitForTimeout(350);

    const coordsAfterSearch = await modal.locator(".bw-map-pin-coords").textContent();
    expect(coordsAfterSearch).toMatch(/\d+\.\d{5},\s*\d+\.\d{5}/);
    await expect(modal.locator(".bw-draggable-pin")).toBeVisible();

    // Click another spot on map canvas -> coords change
    const canvasBox = await modal.locator(".bw-map-canvas-el").boundingBox();
    expect(canvasBox).toBeTruthy();
    await page.mouse.click(canvasBox.x + canvasBox.width * 0.35, canvasBox.y + canvasBox.height * 0.4);
    await page.waitForTimeout(350);
    const coordsAfterClick = await modal.locator(".bw-map-pin-coords").textContent();
    expect(coordsAfterClick).not.toEqual(coordsAfterSearch);

    // Mouse drag the map pin manually -> coords update to final dragged coordinates
    const pinBox = await modal.locator(".bw-draggable-pin").boundingBox();
    expect(pinBox).toBeTruthy();
    const startX = pinBox.x + pinBox.width / 2;
    const startY = pinBox.y + pinBox.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 60, startY + 40, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(450);

    const coordsAfterDrag = await modal.locator(".bw-map-pin-coords").textContent();
    expect(coordsAfterDrag).not.toEqual(coordsAfterClick);

    await modal.getByRole("button", { name: /confirm location/i }).click();
    await expect(modal).toBeHidden();
    await context.close();
  });

  test("3. Strict 5 km & configured radius filtering, cross-page sync, empty state & checkout lock", async ({
    browser
  }) => {
    const seed = loadSeed();
    const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
    const page = await context.newPage();

    const gulbergLoc = buildStoredLocation({
      latitude: 31.515,
      longitude: 74.345,
      displayAddress: "Gulberg III, Lahore",
      streetAddress: "Main Blvd Gulberg III",
      area: "Gulberg"
    });
    await page.addInitScript(
      ([k, val]) => {
        localStorage.setItem(k, JSON.stringify(val));
      },
      [LOCATION_STORAGE_KEY, gulbergLoc]
    );

    // Near Bistro (~2.8 km, 5km radius) visible; Tight Radius Cafe (~2.19 km, 2km radius) & Islamabad Grill (~270km) hidden
    await page.goto("/restaurants", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await expect(page.getByText(seed.restaurants.near.name)).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(seed.restaurants.tight.name)).toHaveCount(0);
    await expect(page.getByText(seed.restaurants.far.name)).toHaveCount(0);

    // Menu, Deals, and Search pages obey customer location
    await page.goto("/menu", { waitUntil: "load" });
    await expect(page.getByText("Near Smash Burger")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Far Seekh Platter")).toHaveCount(0);

    await page.goto("/deals", { waitUntil: "load" });
    await expect(page.getByText("Near Bistro Lunch Deal")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Far Islamabad BBQ Deal")).toHaveCount(0);

    await page.goto("/search?q=E2E", { waitUntil: "load" });
    await expect(page.getByText(seed.restaurants.near.name).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(seed.restaurants.far.name)).toHaveCount(0);

    // Switch customer location to Muslim Town branch coords (31.4975, 74.3096) -> Muslim Town Kitchen becomes visible
    await page.addInitScript(
      ([k, val]) => {
        localStorage.setItem(k, JSON.stringify(val));
      },
      [
        LOCATION_STORAGE_KEY,
        buildStoredLocation({
          latitude: 31.4975,
          longitude: 74.3096,
          displayAddress: "Muslim Town Branch Area",
          streetAddress: "Wahdat Road, Muslim Town"
        })
      ]
    );
    await page.goto("/restaurants", { waitUntil: "load" });
    await expect(page.getByText(seed.restaurants.branch.name)).toBeVisible({ timeout: 15000 });

    // Remote coordinates (Karachi) -> exact empty state string
    await page.addInitScript(
      ([k, val]) => {
        localStorage.setItem(k, JSON.stringify(val));
      },
      [
        LOCATION_STORAGE_KEY,
        buildStoredLocation({
          latitude: 24.8607,
          longitude: 67.0011,
          displayAddress: "Clifton Block 4, Karachi",
          city: "Karachi"
        })
      ]
    );
    await page.goto("/restaurants", { waitUntil: "load" });
    await expect(page.getByText("No restaurants deliver to this location yet.")).toBeVisible({ timeout: 15000 });

    // Customer login & checkout read-only lock verification
    const nearLoc = buildStoredLocation({
      latitude: 31.527,
      longitude: 74.37,
      displayAddress: "Near Bistro Doorstep, Lahore",
      streetAddress: "Street 10 Near Bistro"
    });
    await page.addInitScript(
      ([k, val]) => {
        localStorage.setItem(k, JSON.stringify(val));
      },
      [LOCATION_STORAGE_KEY, nearLoc]
    );
    await uiLogin(page, seed.users.customer.email);
    await page.goto(`/restaurants/${seed.restaurants.near.id}`, { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await page.getByRole("button", { name: /add near smash burger to cart/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: /add to cart/i }).click();
    await page.goto("/checkout", { waitUntil: "load" });

    await expect(page.getByText(/Near Bistro Doorstep|Street 10 Near Bistro/i).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator('a[href="/"]', { hasText: /change location/i })).toBeVisible();
    await expect(page.locator(".checkout-address-card")).toHaveCount(0);

    // Place real COD order directly from confirmed live location (no saved address selection needed)
    await page.getByRole("button", { name: /Place COD order/i }).click();
    await page.waitForURL(/\/orders\/[a-f0-9]+/, { timeout: 15000 });

    // Verify order totals breakdown values & "Total" label are dark, legible, and not white-on-white
    const subtotalStrong = page.locator(".customer-order-totals strong").first();
    await expect(subtotalStrong).toBeVisible({ timeout: 15000 });
    const totalsCheck = await page.evaluate(() => {
      const strong = document.querySelector(".customer-order-totals strong");
      const totalLabel = document.querySelector(".customer-order-grand-total span");
      const row = document.querySelector(".customer-order-totals > div");
      return {
        strongColor: strong ? getComputedStyle(strong).color : "",
        totalLabelColor: totalLabel ? getComputedStyle(totalLabel).color : "",
        rowFontSize: row ? parseFloat(getComputedStyle(row).fontSize) : 0
      };
    });
    expect(totalsCheck.strongColor).not.toBe("rgb(255, 255, 255)");
    expect(totalsCheck.totalLabelColor).not.toBe("rgb(255, 255, 255)");
    expect(totalsCheck.rowFontSize).toBeGreaterThanOrEqual(13);

    // Verify Delivery destination card on /orders/[orderId] displays the locked checkout location snapshot
    await expect(page.getByText("No delivery address snapshot is available.")).toHaveCount(0);
    await expect(page.getByText(/Near Bistro Doorstep|Street 10 Near Bistro/i).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Pinned coordinates:\s*31\.52700,\s*74\.37000/i)).toBeVisible();

    // Backend independently enforces delivery radius on /api/orders
    const custApi = await createAuthedApiSession(seed.users.customer.email);
    const outOfRangeRes = await custApi.post("/api/orders", {
      type: "DELIVERY",
      deliveryLocation: { latitude: 33.7215, longitude: 73.0561 },
      deliveryAddress: { recipientName: "E2E Customer", phone: "+15552000001", streetAddress: "Far Test" },
      paymentMethod: "COD",
      idempotencyKey: `e2e-far-${Date.now()}`
    });
    expect([400, 409]).toContain(outOfRangeRes.status());
    await custApi.dispose();
    await context.close();
  });

  test("4. Restaurant owner GPS, manual drag, independent branch location & cross-owner 403", async ({
    browser
  }) => {
    const seed = loadSeed();
    const context = await browser.newContext({
      viewport: { width: 1366, height: 850 },
      permissions: ["geolocation"]
    });
    const page = await context.newPage();

    await installControlledGeolocation(page, {
      mode: "ok",
      latitude: 31.4612,
      longitude: 74.2715,
      accuracy: 15
    });

    await uiLogin(page, seed.users.ownerBranch.email);
    await page.goto("/restaurant/dashboard", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await page.getByRole("button", { name: /^Account$/i }).click();

    const gpsBtn = page.getByRole("button", { name: /detect restaurant gps/i });
    await expect(gpsBtn).toBeVisible({ timeout: 15000 });
    await gpsBtn.click();
    await expect(page.locator(".bw-map-pin-coords").first()).toContainText("31.46120, 74.27150");

    // Permission denied check on Owner map
    await page.evaluate(() => {
      window.__bwGeoState = { mode: "error", code: 1, message: "Permission denied" };
    });
    await gpsBtn.click();
    await expect(page.locator(".bw-map-alert.error").first()).toContainText(/permission|denied/i);

    // Drag restaurant pin manually
    const ownerPin = page.locator(".bw-draggable-pin").first();
    const box = await ownerPin.boundingBox();
    expect(box).toBeTruthy();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 - 30, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(450);

    const updatedCoordsRaw = await page.locator(".bw-map-pin-coords").first().textContent();
    const updatedCoordPair = updatedCoordsRaw.match(/\d+\.\d{5},\s*\d+\.\d{5}/)?.[0];
    expect(updatedCoordPair).toBeTruthy();

    await page.getByRole("button", { name: /Location Confirmed|Confirm & Save Location/i }).click();
    await expect(page.getByText(/confirmed and saved/i)).toBeVisible({ timeout: 12000 });

    // Reload -> parent saved updated coordinates & Muslim Town Branch kept its own coordinates!
    await page.reload({ waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await page.getByRole("button", { name: /^Account$/i }).click();
    await expect(page.locator(".bw-map-pin-coords").first()).toContainText(updatedCoordPair, { timeout: 15000 });
    await expect(page.getByText(/Muslim Town Branch/i)).toBeVisible();
    await expect(page.getByText(/31\.4975/)).toBeVisible();

    // Cross-owner branch modification MUST return 403 / 404
    const nearOwnerApi = await createAuthedApiSession(seed.users.ownerNear.email);
    const forbiddenRes = await nearOwnerApi.patch(`/api/restaurant-owner/branches/${seed.restaurants.branch.branchId}`, {
      latitude: 31.5,
      longitude: 74.3
    });
    expect([403, 404]).toContain(forbiddenRes.status());
    await nearOwnerApi.dispose();
    await context.close();
  });

  test("5. Mobile viewports (320, 360, 375, 390, 430) & touch tap/drag + desktop 1366 layout integrity", async ({
    browser
  }) => {
    const widths = [320, 360, 375, 390, 430, 1366];
    for (const width of widths) {
      const isMobile = width < 768;
      const context = await browser.newContext({
        viewport: { width, height: isMobile ? 740 : 820 },
        hasTouch: isMobile,
        isMobile
      });
      const page = await context.newPage();
      await page.goto("/", { waitUntil: "load" });
      await page.waitForLoadState("networkidle").catch(() => undefined);

      await expect(page.locator(".bw-header-loc-icon-btn")).toBeVisible();
      const homeOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(homeOverflow, `Horizontal overflow on / at ${width}px`).toBe(false);

      if (isMobile) {
        await page.locator(".bw-header-loc-icon-btn").tap();
      } else {
        await page.locator(".bw-header-loc-icon-btn").click();
      }

      const modal = page.locator('[role="dialog"][aria-labelledby="bw-customer-location-modal-title"]');
      await expect(modal).toBeVisible();
      await expect(modal.locator(".bw-map-canvas-el")).toBeVisible();
      await expect(modal.locator(".bw-loc-close-btn")).toBeVisible();
      await expect(modal.getByRole("button", { name: /confirm location/i })).toBeVisible();

      const modalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(modalOverflow, `Horizontal overflow in modal at ${width}px`).toBe(false);

      // Actual touch tap to place pin + touch drag on 360px phone viewport
      if (width === 360) {
        const canvasBox = await modal.locator(".bw-map-canvas-el").boundingBox();
        await page.touchscreen.tap(canvasBox.x + canvasBox.width * 0.45, canvasBox.y + canvasBox.height * 0.45);
        await expect(modal.locator(".bw-draggable-pin")).toBeVisible({ timeout: 8000 });
        const firstCoords = await modal.locator(".bw-map-pin-coords").textContent();

        await page.touchscreen.tap(canvasBox.x + canvasBox.width * 0.25, canvasBox.y + canvasBox.height * 0.3);
        await page.waitForTimeout(400);
        const secondCoords = await modal.locator(".bw-map-pin-coords").textContent();
        expect(secondCoords).not.toEqual(firstCoords);

        const scrollTopBefore = await modal.locator(".bw-loc-modal-card").evaluate((el) => el.scrollTop);
        await modal.locator(".bw-loc-modal-card").evaluate((el) => el.scrollTo(0, 120));
        const scrollTopAfter = await modal.locator(".bw-loc-modal-card").evaluate((el) => el.scrollTop);
        expect(scrollTopAfter).toBeGreaterThan(scrollTopBefore);
      }

      if (isMobile) {
        await modal.locator(".bw-loc-close-btn").tap();
      } else {
        await modal.locator(".bw-loc-close-btn").click();
      }
      await expect(modal).toBeHidden();
      await context.close();
    }
  });

  test("6. Real Rider GPS watchPosition, Auto-Offer, Stage A -> B -> C Tracking & Socket.IO Auth", async ({
    browser
  }) => {
    const seed = loadSeed();
    const custApi = await createAuthedApiSession(seed.users.customer.email);
    const intruderApi = await createAuthedApiSession(seed.users.intruder.email);
    const ownerNearApi = await createAuthedApiSession(seed.users.ownerNear.email);
    const riderApi = await createAuthedApiSession(seed.users.rider.email);

    // Ensure rider is ONLINE with fresh location near Near Bistro so auto-assignment offers to them
    await riderApi.patch("/api/rider/availability", {
      availabilityStatus: "ONLINE",
      availabilityLocationSharingEnabled: true
    });
    await riderApi.post("/api/rider/availability/location", {
      latitude: 31.529,
      longitude: 74.37,
      accuracy: 12,
      speed: 4,
      heading: 180,
      recordedAt: new Date().toISOString()
    });

    // Clear and populate cart for Near Bistro then place order via authenticated API
    await custApi.post("/api/customer/cart/items", {
      menuItemId: seed.restaurants.near.itemId,
      quantity: 1
    });
    const orderRes = await custApi.post("/api/orders", {
      type: "DELIVERY",
      addressId: seed.savedAddressId,
      deliveryLocation: { latitude: 31.521, longitude: 74.362 },
      paymentMethod: "COD",
      idempotencyKey: `e2e-track-${Date.now()}`
    });
    expect(orderRes.ok(), `Order create failed: ${orderRes.status()} ${await orderRes.text()}`).toBeTruthy();
    const orderJson = await orderRes.json();
    const orderId = orderJson.data?.id ?? orderJson.data?.order?.id;
    expect(orderId).toBeTruthy();

    // Intruder CANNOT join customer's order Socket.IO room
    const intruderSocketResult = await new Promise((resolve) => {
      const s = io(API_BASE, {
        extraHeaders: { Cookie: intruderApi.cookieHeader },
        transports: ["websocket"]
      });
      s.on("connect", () => {
        s.emit("order:join", { orderId }, (ack) => {
          s.disconnect();
          resolve(ack);
        });
      });
      s.on("connect_error", (err) => {
        s.disconnect();
        resolve({ ok: false, error: err.message });
      });
      setTimeout(() => {
        s.disconnect();
        resolve({ ok: false, timeout: true });
      }, 6000);
    });
    expect(intruderSocketResult.ok).not.toBe(true);

    // Restaurant owner accepts order -> triggers automatic rider offer
    const acceptRes = await ownerNearApi.patch(`/api/restaurant-owner/orders/${orderId}/status`, {
      status: "ACCEPTED",
      prepTimeMinutes: 20
    });
    expect(acceptRes.ok(), `Owner accept failed: ${acceptRes.status()} ${await acceptRes.text()}`).toBeTruthy();

    // Customer context watching /orders/[orderId]/track
    const custContext = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const custPage = await custContext.newPage();
    await uiLogin(custPage, seed.users.customer.email);
    await custPage.goto(`/orders/${orderId}/track`, { waitUntil: "load" });

    // Rider context with controllable watchPosition
    const riderContext = await browser.newContext({
      viewport: { width: 1280, height: 820 },
      permissions: ["geolocation"]
    });
    const riderPage = await riderContext.newPage();
    await installControlledGeolocation(riderPage, {
      mode: "ok",
      latitude: 31.5295,
      longitude: 74.3705,
      accuracy: 10,
      speed: 5.5,
      heading: 185
    });
    await uiLogin(riderPage, seed.users.rider.email);
    await riderPage.goto("/rider/dashboard/requests", { waitUntil: "load" });
    await riderPage.waitForLoadState("networkidle").catch(() => undefined);

    // Accept automatic offer -> transition to /rider/dashboard/active-order for Stage A (Rider -> Restaurant)
    const acceptOfferBtn = riderPage.getByRole("button", { name: /^Accept offer$/i });
    await expect(acceptOfferBtn).toBeVisible({ timeout: 15000 });
    await acceptOfferBtn.click();
    await riderPage.waitForURL(/\/rider\/dashboard\/active-order/, { timeout: 15000 });

    await expect(riderPage.getByRole("button", { name: /^Confirm pickup$/i })).toBeVisible({ timeout: 15000 });
    await expect(riderPage.getByRole("button", { name: /Stop order location sharing/i })).toHaveCount(0);
    await expect.poll(async () => riderPage.evaluate(() => window.__bwGeoWatchCount || 0), { timeout: 8000 }).toBeGreaterThan(0);

    await riderPage.evaluate(() => {
      window.__bwEmitWatchPosition({
        latitude: 31.5284,
        longitude: 74.3709,
        accuracy: 9,
        speed: 6.2,
        heading: 190
      });
    });
    await expect(custPage.locator("body")).toContainText(/Rider heading to restaurant|Heading to restaurant|E2E Rider/i, {
      timeout: 12000
    });
    await expect(custPage.getByRole("button", { name: /Remove shared location|Stop sharing/i })).toHaveCount(0);
    await expect(custPage.locator('a[href^="tel:"], a.bw-rider-chat-btn.call')).toHaveCount(0);

    // Stage B: Pickup -> Start delivery -> Customer-bound tracking
    await riderPage.getByRole("button", { name: /^Confirm pickup$/i }).click();
    await expect(riderPage.getByRole("button", { name: /^Start delivery$/i })).toBeVisible({ timeout: 15000 });
    await riderPage.getByRole("button", { name: /^Start delivery$/i }).click();
    await expect(riderPage.getByRole("button", { name: /^Confirm delivered$/i })).toBeVisible({ timeout: 15000 });

    // Network interruption & recovery
    await riderContext.setOffline(true);
    await riderPage.waitForTimeout(1000);
    await riderContext.setOffline(false);
    await riderPage.waitForTimeout(1000);

    await riderPage.evaluate(() => {
      window.__bwEmitWatchPosition({
        latitude: 31.5225,
        longitude: 74.364,
        accuracy: 11,
        speed: 7.4,
        heading: 215
      });
    });

    await custPage.waitForTimeout(1000);
    await expect(custPage.locator("body")).toContainText(/out for delivery|picked up|delivery/i);

    // Stage C: Complete COD confirmation + complete delivery -> clearWatch cleanup
    await riderPage.getByRole("button", { name: /^Confirm delivered$/i }).click();
    const cashCheckbox = riderPage.locator('input[type="checkbox"]').first();
    if (await cashCheckbox.isVisible()) {
      await cashCheckbox.check();
      await riderPage.getByRole("button", { name: /Confirm cash & complete order/i }).click();
    }

    await expect(riderPage.getByText("DELIVERY COMPLETE")).toBeVisible({ timeout: 15000 });
    await riderPage.waitForTimeout(300);
    const clearedWatches = await riderPage.evaluate(() => window.__bwGeoClearedCount || 0);
    expect(clearedWatches).toBeGreaterThan(0);

    await custContext.close();
    await riderContext.close();
    await Promise.all([custApi.dispose(), intruderApi.dispose(), ownerNearApi.dispose(), riderApi.dispose()]);
  });

  test("7. Live Chat opens direct inbox without search/filter bar or loading flash", async ({
    browser
  }) => {
    const seed = loadSeed();
    const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
    const page = await context.newPage();

    await uiLogin(page, seed.users.customer.email);
    await page.goto("/", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);

    // Open Quick Actions -> Live Chat drawer
    await page.getByRole("button", { name: "Open quick actions menu" }).click();
    await page.getByRole("menuitem", { name: "Live Chat" }).click();

    const drawer = page.locator(".bw-livechat-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText("Messages", { exact: true })).toBeVisible();
    await expect(drawer.locator('input[placeholder*="Search chats"]')).toHaveCount(0);
    await expect(drawer.getByText("All channels")).toHaveCount(0);
    await expect(drawer.getByText("All statuses")).toHaveCount(0);
    await expect(drawer.getByText(/Loading chats/i)).toHaveCount(0);
    await expect(drawer.getByText(/Loading messages/i)).toHaveCount(0);

    // Direct /chat inbox route opens LiveChatWorkspace without redirect loader
    await page.goto("/chat", { waitUntil: "load" });
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.getByText("Messages", { exact: true })).toBeVisible();
    await expect(page.locator('input[placeholder*="Search chats"]')).toHaveCount(0);
    await expect(page.getByText("All channels")).toHaveCount(0);
    await expect(page.getByText("All statuses")).toHaveCount(0);
    await expect(page.getByText(/Loading chats/i)).toHaveCount(0);

    // Account dashboard no longer renders Saved addresses or Taste, Favorites & Discovery / Dietary, Budget & Privacy Preferences
    await page.goto("/account", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await expect(page.getByRole("heading", { name: "Your orders" })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("heading", { name: "Saved addresses" })).toHaveCount(0);
    await expect(page.getByText("Taste, Favorites & Discovery")).toHaveCount(0);
    await expect(page.getByText("Dietary, Budget & Privacy Preferences")).toHaveCount(0);

    await context.close();
  });

  test("8. Cart auto-empties when customer selects outside-radius location", async ({
    browser
  }) => {
    const seed = loadSeed();
    const context = await browser.newContext({
      viewport: { width: 1366, height: 820 },
      permissions: ["geolocation"]
    });
    const page = await context.newPage();

    await installControlledGeolocation(page, {
      mode: "ok",
      latitude: 24.8607,
      longitude: 67.0011,
      accuracy: 25
    });

    await uiLogin(page, seed.users.customer.email);

    // Start inside Near Bistro delivery radius and add item to cart
    await page.addInitScript(
      ([k, val]) => {
        localStorage.setItem(k, JSON.stringify(val));
      },
      [
        LOCATION_STORAGE_KEY,
        buildStoredLocation({
          latitude: 31.527,
          longitude: 74.37,
          displayAddress: "Near Bistro Doorstep, Lahore",
          streetAddress: "Street 10 Near Bistro"
        })
      ]
    );

    await page.goto(`/restaurants/${seed.restaurants.near.id}`, { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await page.getByRole("button", { name: /add near smash burger to cart/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: /add to cart/i }).click();
    const viewCartCta = page.getByRole("dialog").locator("a.bw-custom-add-btn.is-added");
    await expect(viewCartCta).toBeVisible({ timeout: 10000 });
    await expect(viewCartCta).toContainText(/View cart/i);
    const ctaBox = await viewCartCta.boundingBox();
    expect(ctaBox?.height ?? 999).toBeLessThanOrEqual(52);
    await expect(page.getByRole("link", { name: /Open cart \(1 items\)/i })).toBeVisible({ timeout: 12000 });

    // Customer navigates back to homepage and opens location selector to pick outside-radius location (Karachi)
    await page.goto("/", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await expect(page.getByRole("link", { name: /Open cart \(1 items\)/i })).toBeVisible({ timeout: 12000 });
    await page.locator(".bw-header-loc-icon-btn").click();
    const modal = page.locator('[role="dialog"][aria-labelledby="bw-customer-location-modal-title"]');
    await expect(modal).toBeVisible();
    await modal.locator(".bw-map-gps-btn").click();
    await expect(modal.locator(".bw-map-pin-coords")).toContainText("24.86070, 67.00110");

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/customer/cart/sync-location") && r.status() === 200),
      modal.getByRole("button", { name: /confirm location/i }).click()
    ]);
    await expect(modal).toBeHidden();

    // Foodpanda-style distance conflict dialog opens instead of silently deleting cart
    const conflictDialog = page.locator('[role="dialog"][aria-labelledby="bw-cart-conflict-title"]');
    await expect(conflictDialog).toBeVisible({ timeout: 10000 });
    await expect(conflictDialog).toContainText(/Near Bistro E2E is a little too far from you/i);
    await expect(conflictDialog).toContainText(/Browse other restaurants or change your location back\./i);

    // 1) Choosing "Back to previous location" keeps cart item intact
    await conflictDialog.getByRole("button", { name: /Back to previous location/i }).click();
    await expect(conflictDialog).toBeHidden();
    await expect(page.getByRole("link", { name: /Open cart \(1 items\)/i })).toBeVisible({ timeout: 10000 });

    // 2) Choosing "Browse other restaurants" confirms new location & auto-clears incompatible cart
    await page.locator(".bw-header-loc-icon-btn").click();
    await expect(modal).toBeVisible();
    await modal.locator(".bw-map-gps-btn").click();
    await expect(modal.locator(".bw-map-pin-coords")).toContainText("24.86070, 67.00110");
    await modal.getByRole("button", { name: /confirm location/i }).click();
    await expect(conflictDialog).toBeVisible({ timeout: 10000 });

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/customer/cart/sync-location") && r.status() === 200),
      conflictDialog.getByRole("button", { name: /Browse other restaurants/i }).click()
    ]);
    await expect(conflictDialog).toBeHidden();

    // Cart badge auto-empties immediately and /cart is empty
    await expect(page.getByRole("link", { name: /Open cart \(0 items\)/i })).toBeVisible({ timeout: 12000 });
    await page.goto("/cart", { waitUntil: "load" });
    await expect(page.getByText("Near Smash Burger")).toHaveCount(0);

    await context.close();
  });

  test("9. Hero, Promotions & Highlights, and Restaurant Detail strictly obey location & show unavailable notice", async ({
    browser
  }) => {
    const seed = loadSeed();
    const context = await browser.newContext({ viewport: { width: 1366, height: 820 } });
    const page = await context.newPage();

    // Confirmed location inside Near Bistro radius -> nearby product shown in hero
    await page.addInitScript(
      ([k, val]) => {
        if (!localStorage.getItem(k)) {
          localStorage.setItem(k, JSON.stringify(val));
        }
      },
      [
        LOCATION_STORAGE_KEY,
        buildStoredLocation({
          latitude: 31.527,
          longitude: 74.37,
          displayAddress: "Near Bistro Area, Lahore"
        })
      ]
    );
    await page.goto("/", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await expect(page.getByText("No promotions or highlights available for this location yet.")).toHaveCount(0);

    // Switch to remote out-of-radius Karachi coordinates -> hero + promotions + restaurant detail show unavailable notice
    await page.evaluate(
      ([k, val]) => {
        localStorage.setItem(k, JSON.stringify(val));
      },
      [
        LOCATION_STORAGE_KEY,
        buildStoredLocation({
          latitude: 24.8607,
          longitude: 67.0011,
          displayAddress: "Clifton Block 4, Karachi",
          city: "Karachi"
        })
      ]
    );
    await page.goto("/", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await expect(page.getByText("This product cannot be delivered to your selected location.")).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("No promotions or highlights available for this location yet.")).toBeVisible({ timeout: 15000 });

    // Direct restaurant URL while outside radius -> delivery unavailable banner & Add button disabled
    await page.goto(`/restaurants/${seed.restaurants.near.id}`, { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await expect(page.getByText("This product cannot be delivered to your selected location.")).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: /add near smash burger to cart/i })).toBeDisabled();

    await context.close();
  });

  test("10. Admin and Restaurant order price breakdowns display both % off and discount dollar amounts", async ({
    browser
  }) => {
    const seed = loadSeed();
    const custApi = await createAuthedApiSession(seed.users.customer.email);
    const adminApi = await createAuthedApiSession(seed.users.admin.email);

    const couponCode = `SAVE10E2E`;
    const couponRes = await adminApi.post("/api/admin/coupons", {
      code: couponCode,
      title: "E2E 10% Coupon",
      description: "10% off test coupon",
      discountType: "PERCENT",
      discountValue: 10,
      minOrderCents: 0
    });
    expect(couponRes.ok(), `Coupon create failed: ${couponRes.status()} ${await couponRes.text()}`).toBeTruthy();

    await custApi.post("/api/customer/cart/items", {
      menuItemId: seed.restaurants.near.itemId,
      quantity: 1
    });
    const orderRes = await custApi.post("/api/orders", {
      type: "DELIVERY",
      addressId: seed.savedAddressId,
      deliveryLocation: { latitude: 31.521, longitude: 74.362 },
      paymentMethod: "COD",
      couponCode,
      idempotencyKey: `e2e-breakdown-${Date.now()}`
    });
    expect(orderRes.ok(), `Order create failed: ${orderRes.status()} ${await orderRes.text()}`).toBeTruthy();
    const orderJson = await orderRes.json();
    const orderId = orderJson.data?.id ?? orderJson.data?.order?.id;
    expect(orderId).toBeTruthy();
    const orderRef = String(orderId).slice(-8).toUpperCase();

    // Restaurant owner orders view shows both 20% OFF and -$2.40 saved + original/discounted subtotal
    const ownerContext = await browser.newContext({ viewport: { width: 1366, height: 820 } });
    const ownerPage = await ownerContext.newPage();
    await uiLogin(ownerPage, seed.users.ownerNear.email);
    await ownerPage.goto("/restaurant/dashboard", { waitUntil: "load" });
    await ownerPage.waitForLoadState("networkidle").catch(() => undefined);
    const ordersTab = ownerPage.getByRole("navigation", { name: "Restaurant navigation" }).getByRole("button", { name: /^Orders/i });
    await expect(ordersTab).toBeVisible({ timeout: 15000 });
    await ordersTab.click();
    await expect(ownerPage.locator(".owner-order-list")).toContainText(`#${orderRef}`, { timeout: 15000 });
    await expect(ownerPage.locator(".owner-order-list")).toContainText("20% OFF · -$2.40 saved");
    await expect(ownerPage.locator(".owner-order-list")).toContainText("$12.00");
    await expect(ownerPage.locator(".owner-order-list")).toContainText("$9.60");
    await expect(ownerPage.locator(".owner-order-list")).toContainText(couponCode);
    await ownerContext.close();

    // Admin orders view shows applied coupon in list row, details summary, Price breakdown, and search
    const adminContext = await browser.newContext({ viewport: { width: 1366, height: 820 } });
    const adminPage = await adminContext.newPage();
    await uiLogin(adminPage, seed.users.admin.email);
    await adminPage.goto("/admin/orders", { waitUntil: "load" });
    await adminPage.waitForLoadState("networkidle").catch(() => undefined);
    const targetRow = adminPage.locator(".admin-order-row", { hasText: `#${orderRef}` }).first();
    await expect(targetRow).toBeVisible({ timeout: 15000 });
    await expect(targetRow).toContainText(`Coupon: ${couponCode}`);
    await targetRow.click();
    const detailsPanel = adminPage.locator(".admin-order-details");
    await expect(detailsPanel).toContainText("Price breakdown", { timeout: 15000 });
    await expect(detailsPanel).toContainText(couponCode);
    await expect(detailsPanel).toContainText("20% OFF · -$2.40 saved");
    await expect(detailsPanel).toContainText("$12.00");
    await expect(detailsPanel).toContainText("$9.60");
    await adminContext.close();

    await Promise.all([custApi.dispose(), adminApi.dispose()]);
  });
});

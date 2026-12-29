import { test, expect } from "@playwright/test";

const MOCK_USER = {
  id: "user-e2e-1",
  name: "Test Customer",
  email: "customer@example.test",
  role: "CUSTOMER",
  status: "ACTIVE",
  emailVerified: true
};

const MOCK_RESTAURANT = {
  _id: "rest-1",
  id: "rest-1",
  name: "BiteWay Kitchen",
  description: "Fresh grilled burgers and bowls",
  address: "12 Main Blvd, Gulberg",
  cuisineCategory: "Burgers",
  operatingHours: "09:00 - 23:00",
  status: "APPROVED",
  isAvailable: true,
  logoUrl: null,
  coverImageUrl: null,
  averageRating: 4.8,
  reviewCount: 42
};

const MOCK_MENU = {
  restaurant: {
    id: "rest-1",
    name: "BiteWay Kitchen",
    description: "Fresh grilled burgers and bowls",
    address: "12 Main Blvd, Gulberg",
    cuisineCategory: "Burgers",
    operatingHours: "09:00 - 23:00",
    status: "APPROVED",
    isAvailable: true,
    logoUrl: null,
    coverImageUrl: null,
    averageRating: 4.8,
    reviewCount: 42,
    catalogPreview: false
  },
  categories: ["Burgers"],
  items: [
    {
      id: "item-1",
      name: "Loaded Smash Burger",
      description: "Double beef patty, house sauce, crisp lettuce, and toasted brioche bun.",
      category: "Burgers",
      price: 1200,
      isAvailable: true,
      isCustomizable: true,
      isBestseller: true,
      rating: { averageRating: 4.9, reviewCount: 28 },
      imageUrl: "/api/restaurants/rest-1/menu-images/dish-1",
      selectedOptions: [],
      customizationGroups: [
        {
          id: "grp-size",
          name: "Choose Size",
          description: "Select patty size",
          categoryType: "SIZE_VARIANT",
          selectionType: "SINGLE",
          isRequired: true,
          minSelections: 1,
          maxSelections: 1,
          displayOrder: 1,
          options: [
            { id: "size-reg", name: "Regular", description: "Single patty", priceCents: 0, isDefault: true, isAvailable: true, displayOrder: 1 },
            { id: "size-lg", name: "Large", description: "Double patty", priceCents: 400, isDefault: false, isAvailable: true, displayOrder: 2 }
          ]
        },
        {
          id: "grp-extras",
          name: "Extra Toppings",
          description: "Optional add-ons",
          categoryType: "TOPPING",
          selectionType: "MULTI",
          isRequired: false,
          minSelections: 0,
          maxSelections: 3,
          displayOrder: 2,
          options: [
            { id: "extra-cheese", name: "Extra Cheddar", description: "Aged cheddar slice", priceCents: 200, isDefault: false, isAvailable: true, displayOrder: 1 },
            { id: "extra-jalapeno", name: "Jalapenos", description: "Pickled slices", priceCents: 100, isDefault: false, isAvailable: true, displayOrder: 2 },
            { id: "extra-onion", name: "Crispy Onions", description: "Golden fried", priceCents: 150, isDefault: false, isAvailable: true, displayOrder: 3 }
          ]
        },
        {
          id: "grp-sauce",
          name: "Dipping Sauces",
          description: "Pick up to 2 sauces",
          categoryType: "SAUCE",
          selectionType: "MULTI",
          isRequired: false,
          minSelections: 0,
          maxSelections: 2,
          displayOrder: 3,
          options: [
            { id: "sauce-garlic", name: "Roasted Garlic", description: "", priceCents: 75, isDefault: false, isAvailable: true, displayOrder: 1 },
            { id: "sauce-chipotle", name: "Smoky Chipotle", description: "", priceCents: 75, isDefault: false, isAvailable: true, displayOrder: 2 }
          ]
        }
      ]
    }
  ]
};

async function installApiMocks(page, state = {}) {
  let currentCart = state.initialCart ?? {
    id: "cart-1",
    restaurant: null,
    items: [],
    subtotal: 0,
    discountCents: 0,
    total: 0
  };
  const postedCartPayloads = [];

  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;

    if (path === "/api/auth/me") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: { user: MOCK_USER } }) });
    }
    if (path === "/api/auth/csrf") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: { csrfToken: "test-csrf-token" } }) });
    }
    if (path === "/api/restaurants") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          message: "Restaurants retrieved successfully.",
          data: [MOCK_RESTAURANT],
          pagination: { page: 1, limit: 12, total: 1, totalPages: 1, hasNextPage: false, hasPreviousPage: false }
        })
      });
    }
    if (path === "/api/restaurants/highlights") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            recommendedRestaurants: [MOCK_RESTAURANT],
            trendingDishes: [{ menu: MOCK_MENU, item: MOCK_MENU.items[0], orderedQty: 5 }],
            recentReviews: []
          }
        })
      });
    }
    if (path === "/api/restaurants/rest-1/menu") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: MOCK_MENU })
      });
    }
    if (path === "/api/restaurants/rest-1/menu-images/dish-1") {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="520" viewBox="0 0 400 520"><rect width="400" height="520" fill="#fef3c7"/><circle cx="200" cy="260" r="140" fill="#0d9488"/></svg>';
      return route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg });
    }
    if (path === "/api/restaurants/rest-1/reviews") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: { reviews: [], averageRating: 4.8, reviewCount: 42 } })
      });
    }
    if (path === "/api/customer/cart" && req.method() === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: currentCart })
      });
    }
    if (path === "/api/customer/cart/sync-location") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: { cleared: false, outOfRadius: false, reason: null, previousRestaurantName: null, cart: currentCart } })
      });
    }
    if (path === "/api/customer/cart/items" && req.method() === "POST") {
      const payload = JSON.parse(req.postData() || "{}");
      postedCartPayloads.push(payload);
      const qty = Number(payload.quantity || 1);
      const selIds = new Set((payload.selections || []).map((s) => s.optionId));
      const unitCents = 1200 + (selIds.has("size-lg") ? 400 : 0) + (selIds.has("extra-cheese") ? 200 : 0);
      currentCart = {
        id: "cart-1",
        restaurant: { id: "rest-1", name: "BiteWay Kitchen" },
        items: [
          {
            lineId: "line-1",
            menuItemId: "item-1",
            name: "Loaded Smash Burger",
            quantity: qty,
            basePriceCents: 1200,
            unitPrice: unitCents,
            lineTotal: unitCents * qty,
            customizations: (payload.selections || []).map((s) => ({
              groupId: s.groupId,
              groupName: s.groupId === "grp-size" ? "Choose Size" : "Extra Toppings",
              optionId: s.optionId,
              optionName: s.optionId === "size-lg" ? "Large" : "Extra Cheddar",
              priceCents: s.optionId === "size-lg" ? 400 : 200
            }))
          }
        ],
        subtotal: unitCents * qty,
        discountCents: 0,
        total: unitCents * qty
      };
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: currentCart })
      });
    }
    if (path === "/api/location/search" || path === "/api/locations/search") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            unavailable: false,
            results: [
              {
                latitude: 31.512,
                longitude: 74.345,
                displayName: "Main Boulevard Gulberg, Lahore, Pakistan",
                streetAddress: "Main Boulevard Gulberg",
                area: "Gulberg",
                city: "Lahore",
                country: "Pakistan",
                postalCode: "54660"
              }
            ]
          }
        })
      });
    }
    if (path === "/api/location/reverse" || path === "/api/locations/reverse") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            unavailable: false,
            location: {
              latitude: 31.512,
              longitude: 74.345,
              displayName: "Main Boulevard Gulberg, Lahore",
              streetAddress: "Main Boulevard Gulberg",
              area: "Gulberg",
              city: "Lahore",
              country: "Pakistan",
              postalCode: "54660"
            }
          }
        })
      });
    }
    if (path === "/api/location/delivery-eligibility" || path === "/api/locations/delivery-eligibility") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: { deliverable: true, distanceKm: 1.2, maxRadiusKm: 5, deliveryFeeCents: 299 } })
      });
    }
    if (path === "/api/site-settings/homepage") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          data: {
            content: {},
            promotions: [],
            categoryImages: [],
            heroSlides: [],
            adVideos: [],
            platformFeatures: { aiFoodAssistantEnabled: false }
          }
        })
      });
    }
    if (path === "/api/site-settings/platform-features") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: { features: { aiFoodAssistantEnabled: false } } })
      });
    }
    if (path === "/api/site-settings/deals" || path === "/api/site-settings/product-deals") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: [] }) });
    }
    if (path === "/api/site-settings/platform-config") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: { deliveryFeeCents: 299, platformFeePercent: 5, orderingEnabled: true, maintenanceMessage: "" } })
      });
    }
    if (path === "/api/community/posts") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: { posts: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1, hasNextPage: false, hasPreviousPage: false } } })
      });
    }
    if (path.startsWith("/api/notifications") || path.startsWith("/api/chat") || path.startsWith("/api/customer/dashboard") || path === "/api/orders" || path === "/api/customer/addresses") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, data: { unreadCount: 0, notifications: [], conversations: [], orders: [], addresses: [], favoriteRestaurantIds: [], favoriteMenuItemIds: [], recentlyViewed: [], recommendedDishes: [] } })
      });
    }

    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: {} }) });
  });

  // Avoid external OSM tile network flakiness in sandboxed tests
  await page.route("https://*.tile.openstreetmap.org/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64") })
  );

  return { postedCartPayloads };
}

test.describe("Mobile & Desktop Modal UX Verification", () => {
  for (const vp of [
    { name: "mobile-320", width: 320, height: 568, mobile: true },
    { name: "mobile-375", width: 375, height: 812, mobile: true },
    { name: "mobile-390", width: 390, height: 844, mobile: true },
    { name: "mobile-430", width: 430, height: 932, mobile: true },
    { name: "tablet-768", width: 768, height: 1024, mobile: false },
    { name: "desktop-1440", width: 1440, height: 900, mobile: false }
  ]) {
    test(`Location modal sticky header/footer, scroll lock & search (${vp.name})`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await installApiMocks(page);

      await page.goto("/", { waitUntil: "networkidle" });
      await page.waitForSelector(".bw-header-loc-icon-btn");

      // Scroll background page down before opening modal
      await page.evaluate(() => window.scrollTo(0, 420));
      await page.waitForTimeout(80);
      const initialScrollY = await page.evaluate(() => window.scrollY);
      expect(initialScrollY).toBeGreaterThan(200);

      // Verify homepage product card images use object-fit: contain (no cropping)
      const cardImg = page.locator(".menu-product-image img").first();
      if (await cardImg.count()) {
        const fit = await cardImg.evaluate((el) => window.getComputedStyle(el).objectFit);
        expect(fit).toBe("contain");
      }

      // Open location modal
      await page.locator(".bw-header-loc-icon-btn").click();
      const dialog = page.locator('[role="dialog"][aria-labelledby="bw-customer-location-modal-title"]');
      await expect(dialog).toBeVisible();

      const closeBtn = page.getByRole("button", { name: "Close location selector" });
      const confirmBtn = page.getByRole("button", { name: "Confirm Location" });
      const modalBody = page.locator(".bw-loc-modal-body");

      await expect(closeBtn).toBeVisible();
      await expect(confirmBtn).toBeVisible();

      const closeBoxBefore = await closeBtn.boundingBox();
      const confirmBoxBefore = await confirmBtn.boundingBox();
      const closeCssSize = await closeBtn.evaluate((el) => {
        const cs = window.getComputedStyle(el);
        return { w: parseFloat(cs.width), h: parseFloat(cs.height) };
      });
      expect(closeBoxBefore).not.toBeNull();
      expect(confirmBoxBefore).not.toBeNull();
      expect(closeCssSize.w).toBeGreaterThanOrEqual(44);
      expect(closeCssSize.h).toBeGreaterThanOrEqual(44);
      expect(closeBoxBefore.width).toBeGreaterThanOrEqual(43);
      expect(closeBoxBefore.height).toBeGreaterThanOrEqual(43);
      expect(closeBoxBefore.y).toBeGreaterThanOrEqual(0);
      expect(confirmBoxBefore.y + confirmBoxBefore.height).toBeLessThanOrEqual(vp.height + 1);

      // Verify background scroll is locked
      const lockState = await page.evaluate(() => ({
        bodyPos: document.body.style.position,
        bodyTop: document.body.style.top,
        htmlOverflow: document.documentElement.style.overflow
      }));
      expect(lockState.bodyPos).toBe("fixed");
      expect(lockState.htmlOverflow).toBe("hidden");

      // Scroll modal body down & back up repeatedly
      await modalBody.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await page.waitForTimeout(80);
      const closeBoxBottom = await closeBtn.boundingBox();
      const confirmBoxBottom = await confirmBtn.boundingBox();
      expect(closeBoxBottom.y).toBeGreaterThanOrEqual(0);
      expect(confirmBoxBottom.y + confirmBoxBottom.height).toBeLessThanOrEqual(vp.height + 1);

      await modalBody.evaluate((el) => { el.scrollTop = 0; });
      await page.waitForTimeout(80);
      const closeBoxTop = await closeBtn.boundingBox();
      const confirmBoxTop = await confirmBtn.boundingBox();
      expect(closeBoxTop.y).toBeGreaterThanOrEqual(0);
      expect(confirmBoxTop.y + confirmBoxTop.height).toBeLessThanOrEqual(vp.height + 1);

      // Close modal via X button and verify original scroll position is restored
      await closeBtn.click();
      await expect(dialog).toBeHidden();
      const restoredScrollY = await page.evaluate(() => window.scrollY);
      expect(Math.abs(restoredScrollY - initialScrollY)).toBeLessThanOrEqual(2);

      // Verify background scrolls again
      await page.evaluate((y) => window.scrollTo(0, y + 120), restoredScrollY);
      const afterScrollY = await page.evaluate(() => window.scrollY);
      expect(afterScrollY).toBeGreaterThan(restoredScrollY);

      // Reopen, search address, select suggestion, and confirm
      await page.locator(".bw-header-loc-icon-btn").click();
      await expect(dialog).toBeVisible();
      const searchInput = page.getByLabel("Search address");
      await searchInput.fill("Gulberg");
      await page.getByRole("button", { name: "Search", exact: true }).click();
      const suggestion = page.locator(".bw-map-suggestion-item").first();
      await expect(suggestion).toBeVisible();
      await suggestion.click();
      await expect(confirmBtn).toBeEnabled();
      await confirmBtn.click();
      await expect(dialog).toBeHidden();
    });
  }

  for (const vp of [
    { name: "mobile-320", width: 320, height: 568, mobile: true },
    { name: "mobile-375", width: 375, height: 812, mobile: true },
    { name: "mobile-390", width: 390, height: 844, mobile: true },
    { name: "mobile-430", width: 430, height: 932, mobile: true },
    { name: "desktop-1024", width: 1024, height: 768, mobile: false },
    { name: "desktop-1366", width: 1366, height: 768, mobile: false },
    { name: "desktop-1440", width: 1440, height: 900, mobile: false },
    { name: "desktop-1920", width: 1920, height: 1080, mobile: false }
  ]) {
    test(`Product View modal scroll, customization, price & Add to Cart (${vp.name})`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const { postedCartPayloads } = await installApiMocks(page);

      await page.goto("/restaurants/rest-1", { waitUntil: "networkidle" });
      const openItemBtn = page.getByRole("button", { name: /Add Loaded Smash Burger to cart/i });
      await expect(openItemBtn).toBeVisible();

      // Scroll down to item button first so Playwright click doesn't alter pre-open scrollY
      await openItemBtn.scrollIntoViewIfNeeded();
      await page.waitForTimeout(80);
      const beforeScrollY = await page.evaluate(() => window.scrollY);

      await openItemBtn.click();
      const dialog = page.locator("dialog.bw-custom-dialog");
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(260);

      const closeBtn = page.getByRole("button", { name: "Close customization modal" });
      const addBtn = page.locator(".bw-custom-footer .bw-custom-add-btn");
      await expect(closeBtn).toBeVisible();
      await expect(addBtn).toBeVisible();

      const heroImg = page.locator(".bw-custom-hero-img");
      const heroBox = await page.locator(".bw-custom-hero").boundingBox();
      const heroImgBox = await heroImg.boundingBox();
      expect(heroBox).not.toBeNull();
      expect(heroImgBox).not.toBeNull();
      expect(heroImgBox.y).toBeGreaterThanOrEqual(heroBox.y - 1);
      expect(heroImgBox.y + heroImgBox.height).toBeLessThanOrEqual(heroBox.y + heroBox.height + 1);
      expect(await heroImg.evaluate((el) => window.getComputedStyle(el).objectFit)).toBe("contain");

      const closeBoxInitial = await closeBtn.boundingBox();
      const addBoxInitial = await addBtn.boundingBox();
      expect(closeBoxInitial.y).toBeGreaterThanOrEqual(0);
      expect(addBoxInitial.y + addBoxInitial.height).toBeLessThanOrEqual(vp.height + 1);
      if (vp.mobile) {
        const closeCssSize = await closeBtn.evaluate((el) => {
          const cs = window.getComputedStyle(el);
          return { w: parseFloat(cs.width), h: parseFloat(cs.height) };
        });
        expect(closeCssSize.w).toBeGreaterThanOrEqual(44);
        expect(closeCssSize.h).toBeGreaterThanOrEqual(44);
        expect(closeBoxInitial.width).toBeGreaterThanOrEqual(43);
        expect(closeBoxInitial.height).toBeGreaterThanOrEqual(43);
      }

      // Background scroll lock active
      const lockedPos = await page.evaluate(() => document.body.style.position);
      expect(lockedPos).toBe("fixed");

      // Scroll inside product modal to bottom
      const scrollSelector = vp.width <= 767 ? ".bw-custom-split" : ".bw-custom-scroll";
      const scrollContainer = page.locator(scrollSelector);
      await scrollContainer.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await page.waitForTimeout(80);

      const closeBoxAfterScroll = await closeBtn.boundingBox();
      const addBoxAfterScroll = await addBtn.boundingBox();
      expect(closeBoxAfterScroll.y).toBeGreaterThanOrEqual(0);
      expect(addBoxAfterScroll.y + addBoxAfterScroll.height).toBeLessThanOrEqual(vp.height + 1);

      // Select Large (+$4.00) and Extra Cheddar (+$2.00), increase qty to 2 -> $36.00
      await scrollContainer.evaluate((el) => { el.scrollTop = 0; });
      await page.getByText("Large").first().click();
      await page.getByText("Extra Cheddar").first().click();
      await page.getByRole("button", { name: "Increase quantity" }).click();

      await expect(addBtn).toContainText("$36.00");

      // Submit Add to cart and verify payload + View cart state
      await addBtn.click();
      const viewCartLink = page.locator('.bw-custom-footer a.bw-custom-add-btn.is-added');
      await expect(viewCartLink).toBeVisible();
      await expect(viewCartLink).toContainText("$36.00");
      expect(postedCartPayloads.length).toBe(1);
      expect(postedCartPayloads[0].quantity).toBe(2);
      expect(postedCartPayloads[0].selections).toEqual(
        expect.arrayContaining([
          { groupId: "grp-size", optionId: "size-lg" },
          { groupId: "grp-extras", optionId: "extra-cheese" }
        ])
      );

      // Close modal and verify scroll restored
      await closeBtn.click();
      await expect(dialog).toBeHidden();
      const afterCloseScrollY = await page.evaluate(() => window.scrollY);
      expect(Math.abs(afterCloseScrollY - beforeScrollY)).toBeLessThanOrEqual(2);
      expect(await page.evaluate(() => document.body.style.position)).not.toBe("fixed");
    });
  }

  test("Regression check across /restaurants, /cart, /checkout, /login (375px & 1440px)", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await installApiMocks(page);
    for (const width of [375, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const route of ["/restaurants", "/cart", "/checkout", "/login"]) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(150);
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth
        }));
        expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
      }
    }
    const unexpectedErrors = errors.filter((msg) => !msg.includes("Failed to load Stripe.js"));
    expect(unexpectedErrors).toEqual([]);
  });
});

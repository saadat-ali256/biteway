import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import app from "../app";
import { User } from "../models/User";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Phase 6 tests require local MongoDB.");
  }

  const dbName = `food_delivery_phase6_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  await mongoose.connect(uri, { dbName });
  const server = app.listen(0);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind test server.");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const customer = await User.create({
      name: "Phase6 Customer",
      email: "phase6-cust@biteway.local",
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true
    });
    const owner = await User.create({
      name: "Phase6 Owner",
      email: "phase6-owner@biteway.local",
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true
    });
    const rider = await User.create({
      name: "Phase6 Rider",
      email: "phase6-rider@biteway.local",
      role: "RIDER",
      status: "ACTIVE",
      emailVerified: true
    });

    const approvedRest = await Restaurant.create({
      name: "Phase6 Grill",
      ownerId: owner._id,
      address: "123 Food St",
      contactPhone: "03001234567",
      cuisineCategory: "Pakistani",
      status: "APPROVED",
      isAvailable: true
    });
    const pendingRest = await Restaurant.create({
      name: "Phase6 Pending",
      ownerId: owner._id,
      address: "456 Wait St",
      contactPhone: "03007654321",
      cuisineCategory: "Burgers",
      status: "PENDING",
      isAvailable: true
    });

    const halalDish = await MenuItem.create({
      restaurantId: approvedRest._id,
      name: "Halal Chicken Tikka",
      category: "BBQ",
      price: 1200,
      isAvailable: true,
      dietaryTags: ["halal", "spicy"],
      cuisineTags: ["pakistani"]
    });
    const priceyDish = await MenuItem.create({
      restaurantId: approvedRest._id,
      name: "Wagyu Platter",
      category: "Mains",
      price: 5500,
      isAvailable: true,
      dietaryTags: ["halal"],
      cuisineTags: ["steak"]
    });

    const custToken = createAccessToken(customer._id.toString(), 0);
    const riderToken = createAccessToken(rider._id.toString(), 0);
    const csrf = randomBytes(16).toString("hex");
    const custHeaders = {
      "Content-Type": "application/json",
      Cookie: `${ACCESS_COOKIE}=${custToken}; ${CSRF_COOKIE}=${csrf}`,
      "x-csrf-token": csrf
    };

    // 1. Unauthenticated -> 401
    const unauthRes = await fetch(`${baseUrl}/api/customer/dashboard`);
    assert(unauthRes.status === 401, "Unauthenticated request must return 401.");

    // 2. Non-customer -> 403
    const riderRes = await fetch(`${baseUrl}/api/customer/dashboard`, {
      headers: { Cookie: `${ACCESS_COOKIE}=${riderToken}` }
    });
    assert(riderRes.status === 403, "Rider must receive 403 on customer dashboard.");

    // 3. CSRF required on mutations
    const noCsrfRes = await fetch(`${baseUrl}/api/customer/dashboard/favorites/restaurants/${approvedRest._id}`, {
      method: "POST",
      headers: { Cookie: `${ACCESS_COOKIE}=${custToken}` }
    });
    assert(noCsrfRes.status === 403, "Missing CSRF token must be rejected with 403.");

    // 4. Toggle favorite restaurant & dish
    const favRestRes = await fetch(`${baseUrl}/api/customer/dashboard/favorites/restaurants/${approvedRest._id}`, {
      method: "POST",
      headers: custHeaders
    });
    assert(favRestRes.status === 200, "Favorite restaurant toggle should return 200.");
    const favRestJson = await favRestRes.json();
    assert(favRestJson.data.isFavorite === true, "Restaurant should be favorited.");

    const pendingFavRes = await fetch(`${baseUrl}/api/customer/dashboard/favorites/restaurants/${pendingRest._id}`, {
      method: "POST",
      headers: custHeaders
    });
    assert(pendingFavRes.status === 404, "Pending restaurant must not be favoritable.");

    const favDishRes = await fetch(`${baseUrl}/api/customer/dashboard/favorites/menu-items/${halalDish._id}`, {
      method: "POST",
      headers: custHeaders
    });
    assert(favDishRes.status === 200, "Favorite dish toggle should return 200.");

    // 5. Record recently viewed & verify
    const viewRes = await fetch(`${baseUrl}/api/customer/dashboard/recently-viewed`, {
      method: "POST",
      headers: custHeaders,
      body: JSON.stringify({ itemType: "RESTAURANT", itemId: approvedRest._id.toString() })
    });
    assert(viewRes.status === 200, "Recently viewed recording should return 200.");

    // 6. Update dietary, budget, and privacy preferences
    const prefRes = await fetch(`${baseUrl}/api/customer/dashboard/preferences`, {
      method: "PATCH",
      headers: custHeaders,
      body: JSON.stringify({
        dietaryPreferences: ["halal", "spicy", "invalid-tag"],
        preferredCuisines: ["Pakistani"],
        preferredMaxBudgetCents: 1500,
        privacySettings: { trackRecentlyViewed: true, allowPersonalizedRecommendations: true }
      })
    });
    assert(prefRes.status === 200, "Preferences update should return 200.");
    const prefJson = await prefRes.json();
    assert(prefJson.data.dietaryPreferences.length === 2, "Invalid dietary tags should be filtered out.");
    assert(prefJson.data.favoriteRestaurants.length === 1, "Favorite restaurant should appear in dashboard.");
    assert(prefJson.data.favoriteMenuItems.length === 1, "Favorite dish should appear in dashboard.");
    assert(prefJson.data.recentlyViewed.length === 1, "Recently viewed restaurant should appear in dashboard.");
    assert(
      prefJson.data.recommendedDishes.some((d: { id: string }) => d.id === halalDish._id.toString()) &&
        !prefJson.data.recommendedDishes.some((d: { id: string }) => d.id === priceyDish._id.toString()),
      "Recommendations must respect max budget and dietary tags."
    );

    // 7. Disabling trackRecentlyViewed clears history
    const privacyOffRes = await fetch(`${baseUrl}/api/customer/dashboard/preferences`, {
      method: "PATCH",
      headers: custHeaders,
      body: JSON.stringify({ privacySettings: { trackRecentlyViewed: false } })
    });
    assert(privacyOffRes.status === 200, "Privacy toggle should return 200.");
    const privacyOffJson = await privacyOffRes.json();
    assert(privacyOffJson.data.recentlyViewed.length === 0, "Disabling recently viewed tracking must clear history.");

    console.log("PASS: Phase 6 customer favorites, recently viewed, preferences & privacy tests succeeded.");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect().catch(() => undefined);
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});

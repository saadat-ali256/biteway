import dotenv from "dotenv";
import mongoose from "mongoose";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import app from "../app";
import { CommunityHashtag } from "../models/CommunityHashtag";
import { CommunityPost } from "../models/CommunityPost";
import { CommunityProfile } from "../models/CommunityProfile";
import { CommunitySettings } from "../models/CommunitySettings";
import { MenuItem } from "../models/MenuItem";
import { PromotionalDeal } from "../models/PromotionalDeal";
import { Restaurant } from "../models/Restaurant";
import { Review } from "../models/Review";
import { SiteSettings } from "../models/SiteSettings";
import { User } from "../models/User";
import { clearAiResponseCache, setGeminiClientOverride } from "../services/geminiAiService";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Phase 2 search tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Phase 2 search tests require local MongoDB.");
  }

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_phase2_search_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    clearAiResponseCache();

    const suffix = randomBytes(4).toString("hex");
    const [customerA, customerB, owner, suspendedUser, pendingOwner] = await Promise.all([
      User.create({ name: "Search Cust A", email: `s-cust-a-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Search Cust B", email: `s-cust-b-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Search Owner", email: `s-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Suspended User", email: `s-susp-${suffix}@example.test`, role: "CUSTOMER", status: "SUSPENDED", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Pending Owner", email: `s-pend-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 })
    ]);

    const [spiceGrill, burgerLab, closedSushi, pendingKitchen] = await Promise.all([
      Restaurant.create({
        ownerId: owner._id,
        name: "Lahore Spice Grill",
        description: "Authentic desi biryani and karahi",
        address: "120 Food Street",
        cuisineCategory: "Pakistani",
        status: "APPROVED",
        isAvailable: true
      }),
      Restaurant.create({
        ownerId: owner._id,
        name: "Craft Burger Lab",
        description: "Gourmet smash burgers",
        address: "44 Grill Ave",
        cuisineCategory: "Fast Food",
        status: "APPROVED",
        isAvailable: true
      }),
      Restaurant.create({
        ownerId: owner._id,
        name: "Closed Sushi Bar",
        description: "Currently closed sushi",
        address: "8 Harbor Rd",
        cuisineCategory: "Japanese",
        status: "APPROVED",
        isAvailable: false
      }),
      Restaurant.create({
        ownerId: pendingOwner._id,
        name: "Hidden Pending Kitchen",
        description: "Must never appear in public search",
        address: "99 Private Rd",
        cuisineCategory: "Secret",
        status: "PENDING",
        isAvailable: true
      })
    ]);

    // Real visible and hidden reviews for genuine rating computation
    await Review.create([
      { orderId: new mongoose.Types.ObjectId(), customerId: customerA._id, restaurantId: spiceGrill._id, rating: 5, comment: "Amazing biryani!", status: "VISIBLE" },
      { orderId: new mongoose.Types.ObjectId(), customerId: customerA._id, restaurantId: burgerLab._id, rating: 4, comment: "Great truffle burger", status: "VISIBLE" },
      { orderId: new mongoose.Types.ObjectId(), customerId: customerB._id, restaurantId: burgerLab._id, rating: 1, comment: "Moderated hidden review", status: "HIDDEN" }
    ]);

    await MenuItem.create([
      {
        restaurantId: spiceGrill._id,
        name: "Chicken Biryani",
        description: "Fragrant basmati rice with chicken",
        category: "Rice",
        price: 800,
        isAvailable: true,
        stockQuantity: 10,
        ingredients: ["Basmati Rice", "Saffron", "Chicken"],
        cuisineTags: ["Pakistani", "Desi"],
        dietaryTags: ["Halal"],
        spiceLevel: "HOT"
      },
      {
        restaurantId: spiceGrill._id,
        name: "Mutton Karahi",
        description: "Slow-cooked mutton wok curry",
        category: "Curry",
        price: 1600,
        isAvailable: true,
        stockQuantity: 5,
        ingredients: ["Mutton", "Ginger", "Tomato"],
        cuisineTags: ["Pakistani"],
        dietaryTags: ["Halal", "Gluten-Free"],
        spiceLevel: "MEDIUM"
      },
      {
        restaurantId: burgerLab._id,
        name: "Truffle Smash Burger",
        description: "Double beef patty with truffle mayo",
        category: "Burgers",
        price: 1400,
        isAvailable: true,
        stockQuantity: 8,
        ingredients: ["Beef Patty", "Truffle Aioli"],
        cuisineTags: ["American"],
        dietaryTags: ["Halal"],
        spiceLevel: "MILD"
      },
      {
        restaurantId: burgerLab._id,
        name: "Sold Out Brownie",
        description: "Warm fudge dessert",
        category: "Desserts",
        price: 500,
        isAvailable: false,
        stockQuantity: 0,
        ingredients: ["Dark Chocolate"],
        cuisineTags: ["Bakery"],
        dietaryTags: ["Vegetarian"],
        spiceLevel: "MILD"
      },
      {
        restaurantId: pendingKitchen._id,
        name: "Secret Unapproved Dish",
        description: "Should never appear",
        category: "Hidden",
        price: 999,
        isAvailable: true,
        stockQuantity: 5
      }
    ]);

    await CommunitySettings.create({
      key: "default",
      publicFeedVisible: true,
      maintenanceMode: false,
      blockedHashtags: ["bannedtag"]
    });

    const [activeProfile, bannedProfile, suspendedUserProfile] = await Promise.all([
      CommunityProfile.create({
        userId: customerA._id,
        communityRole: "CUSTOMER",
        displayName: "Ali Foodie",
        username: `ali_foodie_${suffix}`,
        bio: "Biryani hunter and burger explorer",
        status: "ACTIVE",
        followersCount: 42,
        postsCount: 2
      }),
      CommunityProfile.create({
        userId: customerB._id,
        communityRole: "CUSTOMER",
        displayName: "Hidden Banned Profile",
        username: `banned_${suffix}`,
        bio: "Biryani lover banned",
        status: "SUSPENDED"
      }),
      CommunityProfile.create({
        userId: suspendedUser._id,
        communityRole: "CUSTOMER",
        displayName: "Suspended Account Bio Biryani",
        username: `susp_user_${suffix}`,
        bio: "Should stay hidden when user suspended",
        status: "ACTIVE"
      })
    ]);

    await CommunityPost.create([
      {
        authorId: customerA._id,
        authorProfileId: activeProfile._id,
        authorRole: "CUSTOMER",
        caption: "Just tried the spicy Chicken Biryani at Lahore Spice Grill! #biryani #lahorefood",
        hashtags: ["biryani", "lahorefood"],
        taggedRestaurantId: spiceGrill._id,
        status: "PUBLISHED",
        likesCount: 15
      },
      {
        authorId: customerA._id,
        authorProfileId: activeProfile._id,
        authorRole: "CUSTOMER",
        caption: "Hidden biryani post should not show",
        hashtags: ["biryani"],
        status: "HIDDEN"
      },
      {
        authorId: customerA._id,
        authorProfileId: activeProfile._id,
        authorRole: "CUSTOMER",
        caption: "Post with blocked tag biryani #bannedtag",
        hashtags: ["biryani", "bannedtag"],
        status: "PUBLISHED"
      },
      {
        authorId: suspendedUser._id,
        authorProfileId: suspendedUserProfile._id,
        authorRole: "CUSTOMER",
        caption: "Suspended user post biryani",
        hashtags: ["biryani"],
        status: "PUBLISHED"
      }
    ]);

    await CommunityHashtag.create([
      { tag: "biryani", postsCount: 10, status: "ACTIVE", isFeatured: true },
      { tag: "bannedtag", postsCount: 5, status: "ACTIVE" },
      { tag: "removedtag", postsCount: 3, status: "REMOVED" }
    ]);

    await PromotionalDeal.create([
      {
        restaurantId: spiceGrill._id,
        title: "25% Off Biryani Feast",
        description: "Weekend special biryani deal",
        badgeText: "25% OFF",
        discountPercent: 25,
        budgetCents: 2000,
        status: "ACTIVE",
        paymentStatus: "PAID"
      },
      {
        restaurantId: spiceGrill._id,
        title: "Paused Biryani Offer",
        description: "Should not appear",
        badgeText: "PAUSED",
        discountPercent: 50,
        budgetCents: 1000,
        status: "PAUSED",
        paymentStatus: "PAID"
      }
    ]);

    await SiteSettings.findOneAndUpdate(
      { key: "homepage" },
      { $set: { "featureFlags.globalSearchEnabled": true, "featureFlags.aiSearchEnabled": true } },
      { upsert: true }
    );

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const csrf = randomBytes(32).toString("base64url");
    const headersFor = (userId: string) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf
    });

    // 1. Unified English Search covering all 8 entities + strict zero fake inventory check
    let res = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent("biryani")}`, {
      headers: headersFor(customerA.id)
    });
    assert(res.status === 200, "English global search failed.");
    const biryaniJson = (await res.json()) as any;
    const d1 = biryaniJson.data;
    assert(d1.counts.restaurants >= 1 && d1.results.restaurants.some((r: any) => r.name === "Lahore Spice Grill"), "Restaurant missing in biryani search.");
    assert(d1.counts.dishes >= 1 && d1.results.dishes.some((x: any) => x.item.name === "Chicken Biryani"), "Dish missing in biryani search.");
    assert(d1.counts.posts === 1, `Expected exactly 1 published non-blocked post, got ${d1.counts.posts}.`);
    assert(d1.counts.profiles === 1 && d1.results.profiles[0].username === activeProfile.username, "Public profile filtering failed.");
    assert(d1.counts.hashtags === 1 && d1.results.hashtags[0].tag === "biryani", "Hashtag filtering failed.");
    assert(d1.counts.offers === 1 && d1.results.offers[0].title === "25% Off Biryani Feast", "Active offer missing.");
    assert(!JSON.stringify(d1).includes(customerA.email), "Customer email leaked in profile/search response!");
    assert(!JSON.stringify(d1).includes("Hidden Pending Kitchen") && !JSON.stringify(d1).includes("Secret Unapproved Dish"), "Pending restaurant leaked!");

    // Categories & Cuisines + Ingredients & Dietary Tags
    res = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent("Halal")}`);
    const halalJson = (await res.json()) as any;
    assert(halalJson.data.counts.ingredients >= 1 && halalJson.data.results.ingredients.some((i: any) => i.name === "Halal" && i.kind === "DIETARY"), "Dietary tag search failed.");
    res = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent("Pakistani")}`);
    const catJson = (await res.json()) as any;
    assert(catJson.data.counts.categories >= 1 && catJson.data.results.categories.some((c: any) => c.name === "Pakistani"), "Category/Cuisine search failed.");

    // 2. Roman Urdu Search + Price/Cheapest Intent
    res = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent("mere qareeb sasti biriyani")}&ai=false`);
    assert(res.status === 200, "Roman Urdu search failed.");
    const romanJson = (await res.json()) as any;
    assert(romanJson.data.detectedLanguage === "roman_urdu", "Roman Urdu language detection failed.");
    assert(romanJson.data.results.dishes.some((x: any) => x.item.name === "Chicken Biryani"), "Roman Urdu typo/biriyani search did not find Chicken Biryani.");

    // 3. Urdu Script Search
    res = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent("برگر")}&ai=false`);
    assert(res.status === 200, "Urdu script search failed.");
    const urduJson = (await res.json()) as any;
    assert(urduJson.data.detectedLanguage === "urdu", "Urdu language detection failed.");
    assert(urduJson.data.results.dishes.some((x: any) => x.item.name === "Truffle Smash Burger"), "Urdu synonym برگر -> burger failed.");

    // 4. Typo ("trufle") & Synonym ("gosht" -> Mutton)
    res = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent("trufle")}`);
    const typoJson = (await res.json()) as any;
    assert(typoJson.data.results.dishes.some((x: any) => x.item.name === "Truffle Smash Burger"), "Fuzzy typo search trufle -> Truffle failed.");
    assert(typoJson.data.didYouMean === "truffle", `Expected didYouMean truffle, got ${typoJson.data.didYouMean}`);

    res = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent("gosht")}&ai=false`);
    const synJson = (await res.json()) as any;
    assert(synJson.data.results.dishes.some((x: any) => x.item.name === "Mutton Karahi"), "Synonym gosht -> Mutton Karahi failed.");

    // 5. Gemini NL Intent Mock (never inventing fake dishes!) + Graceful Fallback on 503
    setGeminiClientOverride({
      async generateContent() {
        return {
          text: JSON.stringify({
            keywords: ["chicken", "biryani", "PhantomFakeDish999"],
            cuisineHints: ["pakistani"],
            dietaryHints: ["halal"],
            spicePreference: "HOT",
            maxPriceCents: 1000,
            correctedQuery: null
          }),
          promptTokens: 30,
          outputTokens: 20
        };
      }
    });

    res = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent("spicy halal dinner under 10")}`);
    assert(res.status === 200, "Gemini NL search failed.");
    const aiJson = (await res.json()) as any;
    assert(aiJson.data.appliedHints.aiEnhanced === true, "Expected aiEnhanced flag true.");
    assert(aiJson.data.results.dishes.some((x: any) => x.item.name === "Chicken Biryani"), "AI search failed to match Chicken Biryani.");
    assert(!JSON.stringify(aiJson.data).includes("PhantomFakeDish999"), "Must never invent fake dishes from AI output.");

    // Test AI failure fallback
    clearAiResponseCache();
    setGeminiClientOverride({
      async generateContent() {
        const err: any = new Error("Gemini temporarily down");
        err.status = 503;
        throw err;
      }
    });
    res = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent("spicy chicken biryani")}`);
    assert(res.status === 200, "Search should degrade gracefully when Gemini fails.");
    const fallbackJson = (await res.json()) as any;
    assert(fallbackJson.data.appliedHints.aiEnhanced === false && fallbackJson.data.results.dishes.length >= 1, "Fallback search did not return DB dishes.");
    setGeminiClientOverride(null);

    // 6. Filters (Price, Rating, Cuisine, Availability, Sort) & Pagination
    res = await fetch(`${baseUrl}/api/search?type=dishes&minPriceCents=1000&maxPriceCents=1500&availableOnly=true&minRating=4`);
    const filterJson = (await res.json()) as any;
    assert(filterJson.data.results.dishes.length === 1 && filterJson.data.results.dishes[0].item.name === "Truffle Smash Burger", "Price/rating/availability filter mismatch.");

    res = await fetch(`${baseUrl}/api/search?type=dishes&minRating=4.5`);
    const highRatingJson = (await res.json()) as any;
    assert(highRatingJson.data.results.dishes.every((d: any) => d.restaurant.averageRating >= 4.5), "minRating 4.5 filter leaked lower-rated restaurant.");

    res = await fetch(`${baseUrl}/api/search?type=dishes&sort=price-high&limit=2&page=1`);
    const page1Json = (await res.json()) as any;
    assert(page1Json.data.results.dishes.length === 2 && page1Json.data.pagination.hasNextPage === true, "Pagination page 1 failed.");
    assert(page1Json.data.results.dishes[0].item.price >= page1Json.data.results.dishes[1].item.price, "price-high sort order failed.");

    res = await fetch(`${baseUrl}/api/search?type=dishes&sort=price-high&limit=2&page=2`);
    const page2Json = (await res.json()) as any;
    assert(page2Json.data.results.dishes.length >= 1 && page2Json.data.results.dishes[0].item.id !== page1Json.data.results.dishes[0].item.id, "Pagination page 2 duplicate.");

    res = await fetch(`${baseUrl}/api/search?type=dishes&limit=999`);
    const cappedJson = (await res.json()) as any;
    assert(cappedJson.data.pagination.limit <= 36, "Pagination limit cap was not enforced.");

    // 7. Suggestions, Privacy of Recent Searches, Clear Recent, Community Visibility Toggle
    res = await fetch(`${baseUrl}/api/search/suggestions?q=trufle`, { headers: headersFor(customerA.id) });
    const sugJson = (await res.json()) as any;
    assert(sugJson.data.didYouMean === "truffle", "Suggestions didYouMean failed.");
    assert(sugJson.data.recent.some((r: any) => r.query === "biryani"), "Customer A recent search missing.");
    assert(sugJson.data.trending.length >= 1, "Trending searches missing.");

    // Customer B MUST NOT see Customer A's private recent searches
    res = await fetch(`${baseUrl}/api/search/suggestions?q=`, { headers: headersFor(customerB.id) });
    const sugBJson = (await res.json()) as any;
    assert(sugBJson.data.recent.length === 0, "Customer B saw Customer A's private recent searches!");

    // Clear recent searches for Customer A
    res = await fetch(`${baseUrl}/api/search/recent`, { method: "DELETE", headers: headersFor(customerA.id) });
    assert(res.status === 200, "Failed to clear recent searches.");
    res = await fetch(`${baseUrl}/api/search/suggestions?q=`, { headers: headersFor(customerA.id) });
    const sugAfterClear = (await res.json()) as any;
    assert(sugAfterClear.data.recent.length === 0, "Customer A recent searches were not cleared.");

    // Community privacy setting: publicFeedVisible = false hides posts/profiles/hashtags
    await CommunitySettings.updateOne({ key: "default" }, { $set: { publicFeedVisible: false } });
    res = await fetch(`${baseUrl}/api/search?q=biryani`);
    const privJson = (await res.json()) as any;
    assert(
      privJson.data.counts.posts === 0 && privJson.data.counts.profiles === 0 && privJson.data.counts.hashtags === 0,
      "Community content leaked when publicFeedVisible=false!"
    );
    assert(privJson.data.counts.dishes >= 1, "Marketplace dishes should remain searchable when community feed is hidden.");
    await CommunitySettings.updateOne({ key: "default" }, { $set: { publicFeedVisible: true } });

    // 8. NoSQL injection rejection
    res = await fetch(`${baseUrl}/api/search?q[$where]=1`);
    assert(res.status === 400, "NoSQL injection query parameter must return 400.");

    // 9. Public Search Rate Limiting check (limit = 60/min -> burst > 60 hits 429)
    let sawRateLimit = false;
    for (let i = 0; i < 65; i++) {
      const r = await fetch(`${baseUrl}/api/search/suggestions?q=a`);
      if (r.status === 429) {
        sawRateLimit = true;
        break;
      }
    }
    assert(sawRateLimit, "Expected 429 RATE_LIMITED from publicSearchLimiter during burst.");

    console.log("Phase 2 global search integration, privacy, multilingual, and rate-limit tests passed.");
  } finally {
    setGeminiClientOverride(null);
    clearAiResponseCache();
    await new Promise<void>((resolve) => {
      if (!server) return resolve();
      server.close(() => resolve());
    });
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

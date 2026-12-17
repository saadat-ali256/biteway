import dotenv from "dotenv";
import mongoose from "mongoose";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import app from "../app";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { PromotionalDeal } from "../models/PromotionalDeal";
import { Restaurant } from "../models/Restaurant";
import { Review } from "../models/Review";
import { SiteSettings } from "../models/SiteSettings";
import { User } from "../models/User";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Phase 11 tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Phase 11 tests require local MongoDB.");
  }

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_phase11_website_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let httpServer: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });

    const owner = await User.create({
      name: "Phase11 Owner",
      email: "phase11-owner@biteway.local",
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true
    });
    const customer = await User.create({
      name: "Ayesha Khan",
      email: "phase11-customer@biteway.local",
      phone: "+923001112233",
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true
    });

    const restLahore = await Restaurant.create({
      ownerId: owner._id,
      name: "Lahore Spice Kitchen",
      description: "Charcoal grills & biryani",
      address: "12 MM Alam Road, Gulberg",
      deliveryArea: "Gulberg Lahore",
      deliveryCoverageKm: 12,
      defaultPrepMinutes: 20,
      cuisineCategory: "Pakistani",
      status: "ACTIVE",
      isAvailable: true
    });
    const restKarachi = await Restaurant.create({
      ownerId: owner._id,
      name: "Karachi Coastal Bites",
      description: "Fresh seafood",
      address: "Block 4, Clifton",
      deliveryArea: "Clifton Karachi",
      deliveryCoverageKm: 8,
      defaultPrepMinutes: 30,
      cuisineCategory: "Seafood",
      status: "ACTIVE",
      isAvailable: true
    });

    const item1 = await MenuItem.create({
      restaurantId: restLahore._id,
      name: "Smoky Chicken Tikka",
      description: "Grilled over coals",
      category: "BBQ",
      price: 1450,
      discountPercent: 15,
      isAvailable: true
    });
    const item2 = await MenuItem.create({
      restaurantId: restKarachi._id,
      name: "Masala Prawns",
      description: "Spiced coastal prawns",
      category: "Seafood",
      price: 1950,
      discountPercent: 0,
      isAvailable: true
    });

    const deliveredOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restLahore._id,
      type: "DELIVERY",
      status: "DELIVERED",
      paymentMethod: "COD",
      paymentStatus: "PAID",
      items: [{ menuItemId: item1._id, itemName: item1.name, quantity: 3, unitPrice: item1.price, lineTotal: item1.price * 3 }],
      subtotal: item1.price * 3,
      deliveryFee: 200
    });

    await Review.create({
      orderId: deliveredOrder._id,
      customerId: customer._id,
      restaurantId: restLahore._id,
      rating: 5,
      comment: "Hot and fresh tikka delivered quickly!",
      status: "VISIBLE"
    });
    await Review.create({
      orderId: new mongoose.Types.ObjectId(),
      customerId: customer._id,
      restaurantId: restKarachi._id,
      rating: 1,
      comment: "Hidden review must never appear publicly",
      status: "HIDDEN"
    });

    const activeDeal = await PromotionalDeal.create({
      restaurantId: restLahore._id,
      title: "Weekend BBQ Feast",
      description: "15% off smoky platters",
      badgeText: "WEEKEND",
      discountPercent: 15,
      budgetCents: 2500,
      status: "ACTIVE",
      paymentStatus: "PAID"
    });

    await SiteSettings.create({
      key: "homepage",
      platformAnnouncement: {
        enabled: true,
        text: "Phase 11 live announcement active",
        linkUrl: "/restaurants",
        tone: "PROMO"
      }
    });

    httpServer = createServer(app);
    await new Promise<void>((resolve) => httpServer!.listen(0, "127.0.0.1", () => resolve()));
    const { port } = httpServer.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Location filtering
    const lahoreRes = await fetch(`${baseUrl}/api/restaurants?location=Gulberg`);
    assert(lahoreRes.status === 200, `Expected 200 on location query, got ${lahoreRes.status}`);
    const lahoreJson = await lahoreRes.json() as any;
    assert(lahoreJson.data.length === 1 && lahoreJson.data[0].name === "Lahore Spice Kitchen", "Location query should filter to Lahore Spice Kitchen");
    assert(lahoreJson.data[0].averageRating === 5, "Restaurant card should expose computed averageRating");

    const invalidLocRes = await fetch(`${baseUrl}/api/restaurants?location=`);
    assert(invalidLocRes.status === 400, "Empty location query param should reject with 400");

    // 2. Public highlights (recommended restaurants, trending dishes, recent visible reviews only)
    const hlRes = await fetch(`${baseUrl}/api/restaurants/highlights`);
    assert(hlRes.status === 200, `Expected 200 on /highlights, got ${hlRes.status}`);
    const hlJson = await hlRes.json() as any;
    const hl = hlJson.data;
    assert(Array.isArray(hl.recommendedRestaurants) && hl.recommendedRestaurants.length === 2, "Should return recommendedRestaurants");
    assert(hl.recommendedRestaurants[0].name === "Lahore Spice Kitchen", "Highest rated & ordered restaurant should rank first");
    assert(Array.isArray(hl.trendingDishes) && hl.trendingDishes.length >= 2, "Should return trendingDishes");
    assert(hl.trendingDishes[0].item.name === "Smoky Chicken Tikka", "Most ordered & discounted item should rank first");
    assert(Array.isArray(hl.recentReviews) && hl.recentReviews.length === 1, "Only VISIBLE reviews should be returned");
    assert(hl.recentReviews[0].customerName === "Ayesha", "Customer first name only should be exposed");
    const serializedHl = JSON.stringify(hl);
    assert(!serializedHl.includes("phase11-customer@biteway.local") && !serializedHl.includes("+923001112233"), "Must never leak customer email or phone");
    assert(!serializedHl.includes("Hidden review must never appear publicly"), "Must never leak hidden reviews");

    // 3. Public deals & announcement
    const dealsRes = await fetch(`${baseUrl}/api/site-settings/deals`);
    assert(dealsRes.status === 200, "Public deals endpoint failed");
    const dealsJson = await dealsRes.json() as any;
    assert(dealsJson.data.some((d: any) => d.id === activeDeal._id.toString()), "Active deal should appear publicly");

    const trackRes = await fetch(`${baseUrl}/api/site-settings/deals/${activeDeal._id.toString()}/track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "click" })
    });
    assert(trackRes.status === 200, "Deal click tracking should succeed");

    const annRes = await fetch(`${baseUrl}/api/site-settings/announcement`);
    assert(annRes.status === 200, "Announcement endpoint failed");
    const annJson = await annRes.json() as any;
    assert(annJson.data.enabled === true && annJson.data.text === "Phase 11 live announcement active", "Announcement should match saved settings");

    void item2;
    console.log("PASS: Phase 11 website & homepage discovery integration tests succeeded.");
  } finally {
    if (httpServer) {
      await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    }
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect().catch(() => undefined);
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});

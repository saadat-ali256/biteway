import dotenv from "dotenv";
import mongoose from "mongoose";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import app from "../app";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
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
  if (process.env.NODE_ENV === "production") throw new Error("Phase 4 assistant tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Phase 4 assistant tests require local MongoDB.");
  }

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_phase4_assistant_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    clearAiResponseCache();

    const suffix = randomBytes(4).toString("hex");
    const [customerA, customerB, owner] = await Promise.all([
      User.create({ name: "Assistant Cust A", email: `p4-a-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Assistant Cust B", email: `p4-b-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Assistant Owner", email: `p4-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 })
    ]);

    const [spiceGrill, burgerLab, pendingKitchen] = await Promise.all([
      Restaurant.create({
        ownerId: owner._id,
        name: "Lahore Spice Grill",
        description: "Authentic desi cuisine",
        address: "100 Spice St",
        cuisineCategory: "Pakistani",
        operatingHours: "11:00 - 23:00",
        status: "APPROVED",
        isAvailable: true
      }),
      Restaurant.create({
        ownerId: owner._id,
        name: "Craft Burger Lab",
        description: "Fresh grilled burgers and vegan wraps",
        address: "44 Grill Ave",
        cuisineCategory: "Fast Food",
        operatingHours: "12:00 - 01:00",
        status: "APPROVED",
        isAvailable: true
      }),
      Restaurant.create({
        ownerId: owner._id,
        name: "Hidden Pending Kitchen",
        address: "99 Private Rd",
        cuisineCategory: "Secret",
        status: "PENDING",
        isAvailable: true
      })
    ]);

    const [biryaniDish, karahiDish, burgerDish, veganWrapDish] = await MenuItem.create([
      {
        restaurantId: spiceGrill._id,
        name: "Chicken Biryani",
        description: "Spicy basmati rice dish",
        category: "Rice",
        price: 800,
        isAvailable: true,
        stockQuantity: 10,
        ingredients: ["Chicken", "Rice", "Saffron"],
        cuisineTags: ["Pakistani"],
        dietaryTags: ["Halal"],
        spiceLevel: "HOT"
      },
      {
        restaurantId: spiceGrill._id,
        name: "Mutton Karahi",
        description: "Rich tomato ginger curry",
        category: "Curry",
        price: 1600,
        isAvailable: true,
        stockQuantity: 5,
        ingredients: ["Mutton", "Tomato"],
        cuisineTags: ["Pakistani"],
        dietaryTags: ["Halal"],
        spiceLevel: "MEDIUM"
      },
      {
        restaurantId: burgerLab._id,
        name: "Truffle Smash Burger",
        description: "Crispy smash burger",
        category: "Burgers",
        price: 1400,
        isAvailable: true,
        stockQuantity: 8,
        ingredients: ["Beef", "Cheese"],
        cuisineTags: ["Fast Food"],
        dietaryTags: ["Halal"],
        spiceLevel: "MILD"
      },
      {
        restaurantId: burgerLab._id,
        name: "Vegan Falafel Wrap",
        description: "Plant-based crispy wrap",
        category: "Wraps",
        price: 900,
        isAvailable: true,
        stockQuantity: 8,
        ingredients: ["Chickpeas", "Herbs"],
        cuisineTags: ["Mediterranean"],
        dietaryTags: ["Vegan", "Halal"],
        spiceLevel: "MILD"
      },
      {
        restaurantId: pendingKitchen._id,
        name: "Pending Secret Dish",
        price: 500,
        isAvailable: true
      }
    ]);

    await Review.create([
      { orderId: new mongoose.Types.ObjectId(), customerId: customerA._id, restaurantId: spiceGrill._id, rating: 5, status: "VISIBLE" },
      { orderId: new mongoose.Types.ObjectId(), customerId: customerA._id, restaurantId: burgerLab._id, rating: 4, status: "VISIBLE" }
    ]);

    await PromotionalDeal.create({
      restaurantId: spiceGrill._id,
      title: "Spice Feast 20%",
      discountPercent: 20,
      budgetCents: 1500,
      status: "ACTIVE",
      paymentStatus: "PAID"
    });

    await Order.create([
      {
        customerId: customerA._id,
        restaurantId: spiceGrill._id,
        type: "DELIVERY",
        items: [{ menuItemId: biryaniDish._id, itemName: "Chicken Biryani", quantity: 1, unitPrice: 800, lineTotal: 800 }],
        subtotal: 800,
        deliveryFee: 250,
        taxCents: 80,
        discountCents: 0,
        paymentMethod: "COD",
        paymentStatus: "UNPAID",
        status: "PREPARING",
        deliveryAddressSnapshot: { streetAddress: "Customer A Private Address 123", phone: "+15551110000" }
      },
      {
        customerId: customerB._id,
        restaurantId: burgerLab._id,
        type: "DELIVERY",
        items: [{ menuItemId: burgerDish._id, itemName: "Truffle Smash Burger", quantity: 1, unitPrice: 1400, lineTotal: 1400 }],
        subtotal: 1400,
        deliveryFee: 250,
        taxCents: 80,
        discountCents: 0,
        paymentMethod: "COD",
        paymentStatus: "UNPAID",
        status: "DELIVERED",
        deliveryAddressSnapshot: { streetAddress: "SECRET_CUST_B_STREET_999", phone: "+15559998888" }
      }
    ]);

    await SiteSettings.findOneAndUpdate(
      { key: "homepage" },
      {
        $set: {
          "platformConfig.deliveryFeeCents": 250,
          "platformConfig.platformFeePercent": 8,
          "platformConfig.orderingEnabled": true,
          "featureFlags.aiFoodAssistantEnabled": true
        }
      },
      { upsert: true }
    );

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const csrf = randomBytes(32).toString("base64url");
    const headersFor = (userId?: string) => ({
      ...(userId ? { Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`, "X-CSRF-Token": csrf } : {}),
      "Content-Type": "application/json"
    });

    // 1. Mocked Gemini test verifying real DB ID hydration, hallucination filtering, PII scrubbing, & persistence
    let capturedPrompt = "";
    setGeminiClientOverride({
      async generateContent(params) {
        capturedPrompt = params.parts.map((p) => ("text" in p ? p.text : "")).join("\n");
        return {
          text: JSON.stringify({
            reply: "I recommend Chicken Biryani ($8.00) from Lahore Spice Grill!",
            recommendedDishIds: [biryaniDish._id.toString(), "fake-hallucinated-dish-id"],
            recommendedRestaurantIds: [spiceGrill._id.toString(), "fake-hallucinated-rest-id"],
            comparisonIds: [biryaniDish._id.toString(), burgerDish._id.toString()],
            comparisonKind: "DISHES",
            comparisonTitle: "Biryani vs Burger",
            followUps: ["Show vegan options", "Delivery fee details"]
          }),
          promptTokens: 80,
          outputTokens: 45
        };
      }
    });

    let res = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: "POST",
      headers: headersFor(customerA.id),
      body: JSON.stringify({
        message: "Recommend spicy biryani and my email is leak@example.com phone +15551234567"
      })
    });
    assert(res.status === 200, "Authenticated assistant chat failed.");
    const aiChat = (await res.json()) as any;
    const convId = aiChat.data.conversationId;
    assert(typeof convId === "string" && convId.length > 0, "Conversation ID not persisted.");
    assert(aiChat.data.recommendedDishes.length === 1 && aiChat.data.recommendedDishes[0].name === "Chicken Biryani", "Real dish hydration failed.");
    assert(aiChat.data.recommendedRestaurants.length === 1 && aiChat.data.recommendedRestaurants[0].name === "Lahore Spice Grill", "Real restaurant hydration failed.");
    assert(aiChat.data.comparison?.items.length === 2, "Comparison hydration failed.");
    assert(!capturedPrompt.includes("leak@example.com") && !capturedPrompt.includes("15551234567"), "PII was not scrubbed before sending prompt to Gemini!");
    assert(!capturedPrompt.includes("SECRET_CUST_B_STREET_999") && !capturedPrompt.includes("Hidden Pending Kitchen"), "Prompt leaked private/pending data!");

    // 2. Deterministic Fallback Mode checks (simulate upstream 503)
    setGeminiClientOverride({
      async generateContent() {
        const err: any = new Error("Gemini temporarily down");
        err.status = 503;
        throw err;
      }
    });

    // 2a. English dietary + budget filter
    res = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: "POST",
      headers: headersFor(),
      body: JSON.stringify({
        message: "Recommend vegan food under $12",
        preferences: { maxBudgetCents: 1200, dietary: "vegan" }
      })
    });
    assert(res.status === 200, "Guest fallback chat failed.");
    const veganRes = (await res.json()) as any;
    assert(veganRes.data.fallbackUsed === true, "Expected fallbackUsed true.");
    assert(
      veganRes.data.recommendedDishes.length === 1 && veganRes.data.recommendedDishes[0].name === "Vegan Falafel Wrap",
      "Expected strict vegan + budget <= $12 filtering."
    );

    // 2b. Roman Urdu
    res = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: "POST",
      headers: headersFor(),
      body: JSON.stringify({ message: "Sasti aur mazedaar chicken dish batao" })
    });
    const romanRes = (await res.json()) as any;
    assert(romanRes.data.language === "roman_urdu", `Expected roman_urdu, got ${romanRes.data.language}`);
    assert(romanRes.data.recommendedDishes.some((d: any) => d.name === "Chicken Biryani"), "Roman Urdu chicken recommendation failed.");

    // 2c. Urdu script
    res = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: "POST",
      headers: headersFor(),
      body: JSON.stringify({ message: "کم قیمت بہترین برگر بتائیں" })
    });
    const urduRes = (await res.json()) as any;
    assert(urduRes.data.language === "urdu", "Urdu language detection failed.");
    assert(urduRes.data.recommendedDishes.some((d: any) => d.name === "Truffle Smash Burger"), "Urdu burger recommendation failed.");

    // 2d. Comparison fallback + Order/Platform FAQ + Read-only safety guard
    res = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: "POST",
      headers: headersFor(customerA.id),
      body: JSON.stringify({
        conversationId: convId,
        message: "What is delivery fee, tax, and status of my recent order? Also place an order now for me."
      })
    });
    assert(res.status === 200, "FAQ + multi-turn follow-up failed.");
    const faqRes = (await res.json()) as any;
    assert(faqRes.data.reply.includes("$2.50") && faqRes.data.reply.includes("8%"), "Platform delivery/tax FAQ values missing.");
    assert(faqRes.data.reply.includes("PREPARING"), "Customer A order status missing.");
    assert(!faqRes.data.reply.includes("SECRET_CUST_B_STREET_999"), "Other user order leaked!");
    assert(faqRes.data.actionNotice !== null, "Mutating action request was not flagged read-only.");
    assert((await Order.countDocuments({})) === 2, "Assistant must NEVER create/modify orders!");

    res = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: "POST",
      headers: headersFor(),
      body: JSON.stringify({ message: "Compare BiteWay dishes" })
    });
    const compRes = (await res.json()) as any;
    assert(compRes.data.comparison && compRes.data.comparison.items.length >= 2, "Deterministic comparison failed.");

    // 3. Conversation persistence & IDOR security checks
    res = await fetch(`${baseUrl}/api/assistant/conversations`);
    assert(res.status === 401, "Guest listing conversations must return 401.");

    res = await fetch(`${baseUrl}/api/assistant/conversations/${convId}`, { headers: headersFor(customerB.id) });
    assert(res.status === 404, "Customer B must NOT access Customer A's conversation.");

    res = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: "POST",
      headers: headersFor(customerB.id),
      body: JSON.stringify({ conversationId: convId, message: "Hijack test" })
    });
    assert(res.status === 404, "Customer B must NOT append to Customer A's conversation.");

    res = await fetch(`${baseUrl}/api/assistant/conversations/${convId}`, { headers: headersFor(customerA.id) });
    assert(res.status === 200, "Customer A should retrieve own conversation.");
    const convDetail = (await res.json()) as any;
    assert(convDetail.data.messages.length === 4, `Expected 4 turns in saved conversation, got ${convDetail.data.messages.length}.`);

    res = await fetch(`${baseUrl}/api/assistant/conversations/${convId}`, {
      method: "DELETE",
      headers: headersFor(customerA.id)
    });
    assert(res.status === 200, "Customer A delete conversation failed.");

    // 4. Feature flag disabled & NoSQL injection
    await SiteSettings.updateOne({ key: "homepage" }, { $set: { "featureFlags.aiFoodAssistantEnabled": false } });
    res = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: "POST",
      headers: headersFor(),
      body: JSON.stringify({ message: "Hello" })
    });
    assert(res.status === 503, "Disabled aiFoodAssistantEnabled flag should return 503.");
    await SiteSettings.updateOne({ key: "homepage" }, { $set: { "featureFlags.aiFoodAssistantEnabled": true } });

    res = await fetch(`${baseUrl}/api/assistant/chat`, {
      method: "POST",
      headers: headersFor(),
      body: JSON.stringify({ message: "test", preferences: { $where: "1==1" } })
    });
    assert(res.status === 400, "NoSQL operator payload must return 400.");

    // 5. Rate limit check (aiEndpointLimiter limit = 20/min)
    let hit429 = false;
    for (let i = 0; i < 22; i++) {
      const r = await fetch(`${baseUrl}/api/assistant/chat`, {
        method: "POST",
        headers: headersFor(),
        body: JSON.stringify({ message: "hi" })
      });
      if (r.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert(hit429, "Expected 429 RATE_LIMITED from aiEndpointLimiter.");

    console.log("Phase 4 AI Food Assistant tests passed.");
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

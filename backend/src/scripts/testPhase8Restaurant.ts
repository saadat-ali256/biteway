import dotenv from "dotenv";
import mongoose from "mongoose";
import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import app from "../app";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { RefundRequest } from "../models/RefundRequest";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { validateCouponForOrder } from "../services/couponService";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";
import { resolveRestaurantDocumentPath } from "../utils/restaurantDocumentStorage";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const VALID_PNG_BYTES = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex"
);

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Phase 8 tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Phase 8 tests require local MongoDB.");
  }

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_phase8_restaurant_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let httpServer: Server | undefined;
  const docPathsToCleanup: string[] = [];

  try {
    await mongoose.connect(uri, { dbName });
    const suffix = randomBytes(4).toString("hex");
    const [owner1, owner2, customer] = await Promise.all([
      User.create({ name: "Owner One", email: `p8-o1-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Owner Two", email: `p8-o2-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Phase8 Customer", email: `p8-cust-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 })
    ]);

    const [rest1, rest2] = await Promise.all([
      Restaurant.create({
        ownerId: owner1._id,
        name: "=SUM(1,1) Bistro",
        address: "10 Owner Ave",
        cuisineCategory: "Fusion",
        status: "APPROVED",
        isAvailable: true,
        commissionRate: 5
      }),
      Restaurant.create({
        ownerId: owner2._id,
        name: "Second Kitchen",
        address: "20 Other St",
        cuisineCategory: "Grill",
        status: "APPROVED",
        isAvailable: true,
        commissionRate: 5
      })
    ]);

    httpServer = createServer(app);
    await new Promise<void>((resolve, reject) => {
      httpServer!.once("listening", resolve);
      httpServer!.once("error", reject);
      httpServer!.listen(0, "127.0.0.1");
    });
    const baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

    const csrf = randomBytes(32).toString("base64url");
    const headersFor = (userId: string, json = true) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      ...(json ? { "Content-Type": "application/json" } : {})
    });

    // 1. Owned profile deliveryCoverageKm, deliveryArea, defaultPrepMinutes
    const profilePatch = await fetch(`${baseUrl}/api/restaurant-owner/profile`, {
      method: "PATCH",
      headers: headersFor(owner1.id),
      body: JSON.stringify({
        deliveryCoverageKm: 12,
        deliveryArea: "Downtown, Midtown",
        defaultPrepMinutes: 25
      })
    });
    assert(profilePatch.status === 200, `Expected 200 on profile update, got ${profilePatch.status}`);
    const profileJson = (await profilePatch.json()) as any;
    assert(profileJson.data.restaurant.deliveryCoverageKm === 12, "deliveryCoverageKm must persist.");
    assert(profileJson.data.restaurant.deliveryArea === "Downtown, Midtown", "deliveryArea must persist.");
    assert(profileJson.data.restaurant.defaultPrepMinutes === 25, "defaultPrepMinutes must persist.");

    const invalidCoverage = await fetch(`${baseUrl}/api/restaurant-owner/profile`, {
      method: "PATCH",
      headers: headersFor(owner1.id),
      body: JSON.stringify({ deliveryCoverageKm: 999 })
    });
    assert(invalidCoverage.status === 400, "Out-of-range deliveryCoverageKm should return 400.");

    // 2. Gallery upload, public read, delete
    const galleryRes = await fetch(`${baseUrl}/api/restaurant-owner/gallery`, {
      method: "POST",
      headers: headersFor(owner1.id),
      body: JSON.stringify({
        image: {
          fileName: "patio.png",
          mimeType: "image/png",
          base64: VALID_PNG_BYTES.toString("base64")
        }
      })
    });
    assert(galleryRes.status === 201, `Expected 201 on gallery upload, got ${galleryRes.status}`);
    const galleryJson = (await galleryRes.json()) as any;
    const galleryImages = galleryJson.data.restaurant.galleryImages as Array<{ documentId: string; url: string }>;
    assert(galleryImages.length === 1, "Gallery should contain 1 uploaded image.");
    const galleryDocId = galleryImages[0].documentId;

    const restDoc = await Restaurant.findById(rest1._id).select("+galleryImages.storagePath").lean();
    for (const img of restDoc?.galleryImages ?? []) {
      if (img.storagePath) docPathsToCleanup.push(resolveRestaurantDocumentPath(img.storagePath));
    }

    const publicGalleryRes = await fetch(`${baseUrl}/api/restaurants/${rest1.id}/gallery/${galleryDocId}`);
    assert(publicGalleryRes.status === 200, `Public gallery fetch must return 200, got ${publicGalleryRes.status}`);
    assert(publicGalleryRes.headers.get("content-type")?.includes("image/png"), "Public gallery content-type should be image/png.");

    const galleryDeleteRes = await fetch(`${baseUrl}/api/restaurant-owner/gallery/${galleryDocId}`, {
      method: "DELETE",
      headers: headersFor(owner1.id, false)
    });
    assert(galleryDeleteRes.status === 200, "Gallery image delete should succeed.");
    const deletedPublicGallery = await fetch(`${baseUrl}/api/restaurants/${rest1.id}/gallery/${galleryDocId}`);
    assert(deletedPublicGallery.status === 404, "Deleted gallery image should return 404 publicly.");

    // 3. Menu categories, rich item metadata, bulk update, cross-owner isolation, permanent delete
    const catRes = await fetch(`${baseUrl}/api/restaurant-owner/menu/categories`, {
      method: "POST",
      headers: headersFor(owner1.id),
      body: JSON.stringify({ category: "Chef Specials" })
    });
    assert(catRes.status === 201, "Category creation should return 201.");

    const createItem = async (name: string) => {
      const res = await fetch(`${baseUrl}/api/restaurant-owner/menu`, {
        method: "POST",
        headers: headersFor(owner1.id),
        body: JSON.stringify({
          name,
          description: "Slow-simmered spicy specialty",
          category: "Chef Specials",
          price: 1600,
          discountPercent: 10,
          spiceLevel: "HOT",
          ingredients: ["Chili", "Garlic", "Basil"],
          allergens: ["Soy", "Sesame"],
          cuisineTags: ["Fusion"],
          dietaryTags: ["Gluten-Free"],
          addons: [{ name: "Extra Chili Oil", priceCents: 150 }],
          stockQuantity: 10,
          lowStockThreshold: 2
        })
      });
      assert(res.status === 201, `Menu item ${name} creation should return 201, got ${res.status}`);
      return (await res.json()) as any;
    };

    const item1Json = await createItem("Firecracker Bowl");
    const item2Json = await createItem("Garlic Noodles");
    const item1Id = item1Json.data.id as string;
    const item2Id = item2Json.data.id as string;
    assert(item1Json.data.allergens.includes("Soy") && item1Json.data.spiceLevel === "HOT", "Rich menu item metadata must persist.");
    assert(item1Json.data.discountPercent === 10 && item1Json.data.addons?.[0]?.priceCents === 150, "Discount and add-ons must persist.");

    const publicDetailsRes = await fetch(`${baseUrl}/api/restaurants/${rest1.id}`);
    assert(publicDetailsRes.status === 200, "Public restaurant detail should return 200.");
    const publicDetailsJson = (await publicDetailsRes.json()) as any;
    assert(publicDetailsJson.data.deliveryCoverageKm === 12 && publicDetailsJson.data.defaultPrepMinutes === 25, "Public restaurant must expose coverage & default prep minutes.");

    const publicMenuRes = await fetch(`${baseUrl}/api/restaurants/${rest1.id}/menu`);
    assert(publicMenuRes.status === 200, "Public restaurant menu should return 200.");
    const publicMenuJson = (await publicMenuRes.json()) as any;
    const pubItem = publicMenuJson.data.items.find((i: any) => i.id === item1Id);
    assert(pubItem?.allergens?.includes("Sesame") && pubItem?.addons?.length === 1, "Public menu must expose allergens and add-ons.");

    // Cross-owner bulk update isolation
    const crossBulk = await fetch(`${baseUrl}/api/restaurant-owner/menu/bulk`, {
      method: "POST",
      headers: headersFor(owner2.id),
      body: JSON.stringify({ itemIds: [item1Id, item2Id], isAvailable: false })
    });
    assert(crossBulk.status === 200, "Cross-owner bulk endpoint executes safely scoped.");
    const crossBulkJson = (await crossBulk.json()) as any;
    assert(crossBulkJson.data.matchedCount === 0, "Owner 2 must NOT match Owner 1 menu items.");

    // Cross-owner single item mutation blocked
    const crossPatch = await fetch(`${baseUrl}/api/restaurant-owner/menu/${item1Id}`, {
      method: "PATCH",
      headers: headersFor(owner2.id),
      body: JSON.stringify({ isAvailable: false })
    });
    assert(crossPatch.status === 404 || crossPatch.status === 403, "Owner 2 must be blocked from editing Owner 1 menu item.");

    // Owner 1 bulk update
    const bulkRes = await fetch(`${baseUrl}/api/restaurant-owner/menu/bulk`, {
      method: "POST",
      headers: headersFor(owner1.id),
      body: JSON.stringify({ itemIds: [item1Id, item2Id], isAvailable: false, discountPercent: 15 })
    });
    assert(bulkRes.status === 200, "Owner 1 bulk update should return 200.");
    const bulkJson = (await bulkRes.json()) as any;
    assert(bulkJson.data.modifiedCount === 2, "Bulk update must modify both owned items.");

    // Permanent delete item2
    const permDelRes = await fetch(`${baseUrl}/api/restaurant-owner/menu/${item2Id}?permanent=true`, {
      method: "DELETE",
      headers: headersFor(owner1.id, false)
    });
    assert(permDelRes.status === 200, "Permanent menu delete should return 200.");
    const deletedItemCheck = await MenuItem.findById(item2Id).lean();
    assert(!deletedItemCheck, "Permanent delete must remove menu item from MongoDB.");

    // 4. Orders (estimatedPrepMinutes, deliveryInstructions), sales refunds, CSV export (formula escape + isolation)
    const [order1, order2] = await Promise.all([
      Order.create({
        customerId: customer._id,
        restaurantId: rest1._id,
        type: "DELIVERY",
        items: [{ menuItemId: item1Id, itemName: "Firecracker Bowl", unitPrice: 1600, quantity: 1, lineTotal: 1600 }],
        subtotal: 1600,
        deliveryFee: 200,
        taxCents: 80,
        discountCents: 0,
        paymentMethod: "COD",
        paymentStatus: "UNPAID",
        status: "PLACED",
        deliveryAddressSnapshot: {
          recipientName: "Phase8 Customer",
          phone: "+15550001111",
          country: "USA",
          city: "Austin",
          area: "Downtown",
          streetAddress: "123 Maple St",
          formattedAddress: "123 Maple St, Downtown, Austin, USA",
          deliveryInstructions: "Ring bell twice"
        }
      }),
      Order.create({
        customerId: customer._id,
        restaurantId: rest2._id,
        type: "DELIVERY",
        items: [{ menuItemId: new mongoose.Types.ObjectId(), itemName: "Secret Burger", unitPrice: 2000, quantity: 1, lineTotal: 2000 }],
        subtotal: 2000,
        deliveryFee: 200,
        taxCents: 100,
        discountCents: 0,
        paymentMethod: "COD",
        paymentStatus: "UNPAID",
        status: "PLACED",
        deliveryAddressSnapshot: {
          recipientName: "Phase8 Customer",
          phone: "+15550002222",
          country: "USA",
          city: "Austin",
          area: "West",
          streetAddress: "999 Other Rd",
          formattedAddress: "999 Other Rd, West, Austin, USA",
          deliveryInstructions: "Private other order"
        }
      })
    ]);

    await RefundRequest.create({
      orderId: order1._id,
      customerId: customer._id,
      amount: 400,
      reason: "Partial spilled drink"
    });
    await RefundRequest.create({
      orderId: order2._id,
      customerId: customer._id,
      amount: 500,
      reason: "Other restaurant refund"
    });

    const ordersListRes = await fetch(`${baseUrl}/api/restaurant-owner/orders`, { headers: headersFor(owner1.id, false) });
    assert(ordersListRes.status === 200, "Orders list should return 200.");
    const ordersListJson = (await ordersListRes.json()) as any;
    assert(ordersListJson.data.length === 1 && ordersListJson.data[0].deliveryInstructions === "Ring bell twice", "Owner orders should include deliveryInstructions and isolate other restaurants.");

    const prepPatch = await fetch(`${baseUrl}/api/restaurant-owner/orders/${order1.id}/status`, {
      method: "PATCH",
      headers: headersFor(owner1.id),
      body: JSON.stringify({ status: "ACCEPTED", estimatedPrepMinutes: 22 })
    });
    assert(prepPatch.status === 200, `Accepting order with estimatedPrepMinutes failed: ${prepPatch.status}`);
    const prepJson = (await prepPatch.json()) as any;
    assert(prepJson.data.estimatedPrepMinutes === 22, "estimatedPrepMinutes must be saved on order status update.");

    const salesRes = await fetch(`${baseUrl}/api/restaurant-owner/sales`, { headers: headersFor(owner1.id, false) });
    assert(salesRes.status === 200, "Sales summary should return 200.");
    const salesJson = (await salesRes.json()) as any;
    assert(Array.isArray(salesJson.data.refunds) && salesJson.data.refunds.length === 1 && salesJson.data.refunds[0].amountCents === 400, "Sales summary must return scoped refund history.");

    const csvRes = await fetch(`${baseUrl}/api/restaurant-owner/exports/financial.csv`, { headers: headersFor(owner1.id, false) });
    assert(csvRes.status === 200, "Financial CSV export should return 200.");
    assert(csvRes.headers.get("content-type")?.includes("text/csv"), "Export must return text/csv.");
    const csvText = await csvRes.text();
    assert(csvText.includes("COMMISSION_SUMMARY") && csvText.includes("ORDER"), "CSV must include commission and order rows.");
    assert(csvText.includes("SubtotalUSD") && csvText.includes('"16.00"') && csvText.includes('"2.00"'), "CSV financial amounts must be exported in USD, not cents.");
    assert(csvText.includes("'=SUM(1,1) Bistro"), "CSV must neutralize leading '=' formula injection.");
    assert(!csvText.includes(order2.id.slice(-8).toUpperCase()), "CSV must NOT leak another restaurant's orders.");

    // 5. Restaurant-scoped coupons & isolation
    const couponCreate = await fetch(`${baseUrl}/api/restaurant-owner/coupons`, {
      method: "POST",
      headers: headersFor(owner1.id),
      body: JSON.stringify({
        code: "OWNER20",
        discountType: "PERCENT",
        discountValue: 20,
        minOrderCents: 1000,
        maxDiscountCents: 500,
        usageLimit: 10
      })
    });
    assert(couponCreate.status === 201, `Restaurant coupon creation failed: ${couponCreate.status}`);
    const createdCoupon = ((await couponCreate.json()) as any).data;
    assert(createdCoupon.code === "OWNER20", "Created coupon should return OWNER20.");

    const validCoupon = await validateCouponForOrder("OWNER20", rest1.id, 3000);
    assert(validCoupon.discountCents === 500, `Expected max capped 500 cents discount, got ${validCoupon.discountCents}`);

    let rejectedOtherRest = false;
    try {
      await validateCouponForOrder("OWNER20", rest2.id, 3000);
    } catch {
      rejectedOtherRest = true;
    }
    assert(rejectedOtherRest, "Restaurant-scoped coupon MUST be rejected for orders on other restaurants.");

    const owner2CouponsRes = await fetch(`${baseUrl}/api/restaurant-owner/coupons`, { headers: headersFor(owner2.id, false) });
    const owner2Coupons = ((await owner2CouponsRes.json()) as any).data;
    assert(owner2Coupons.length === 0, "Owner 2 must not see Owner 1's restaurant coupons.");

    const crossToggle = await fetch(`${baseUrl}/api/restaurant-owner/coupons/${createdCoupon.id}`, {
      method: "PATCH",
      headers: headersFor(owner2.id),
      body: JSON.stringify({ isActive: false })
    });
    assert(crossToggle.status === 403 || crossToggle.status === 404, "Owner 2 must not toggle Owner 1's coupon.");

    const toggleOff = await fetch(`${baseUrl}/api/restaurant-owner/coupons/${createdCoupon.id}`, {
      method: "PATCH",
      headers: headersFor(owner1.id),
      body: JSON.stringify({ isActive: false })
    });
    assert(toggleOff.status === 200 && ((await toggleOff.json()) as any).data.isActive === false, "Owner 1 coupon toggle should persist.");

    console.log("Phase 8 Restaurant Owner Dashboard verification passed.");
  } finally {
    await Promise.allSettled(docPathsToCleanup.map((p) => fs.unlink(p)));
    if (httpServer) await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    if (mongoose.connection.readyState === 1 && mongoose.connection.db?.databaseName === dbName) {
      await mongoose.connection.dropDatabase();
    }
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  }
}

run()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Phase 8 Restaurant Owner tests failed:", error);
    process.exit(1);
  });

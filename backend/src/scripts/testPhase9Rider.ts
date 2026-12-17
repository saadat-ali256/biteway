import dotenv from "dotenv";
import mongoose from "mongoose";
import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import app from "../app";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";
import { resolvePrivateDocumentPath } from "../utils/riderDocumentStorage";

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
  if (process.env.NODE_ENV === "production") throw new Error("Phase 9 tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Phase 9 tests require local MongoDB.");
  }

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_phase9_rider_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let httpServer: Server | undefined;
  const filesToCleanup: string[] = [];

  try {
    await mongoose.connect(uri, { dbName });
    const suffix = randomBytes(4).toString("hex");
    const [cust1, cust2, owner1, riderUser1, riderUser2] = await Promise.all([
      User.create({ name: "P9 Cust1", email: `p9-c1-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "P9 Cust2", email: `p9-c2-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "P9 Owner", email: `p9-o1-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "=CMD() RiderOne", email: `p9-r1-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Rider Two", email: `p9-r2-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 })
    ]);

    const docStub = (kind: "PROFILE_PHOTO" | "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION") => ({
      documentId: randomBytes(16).toString("hex"),
      kind,
      storagePath: `private/${randomBytes(8).toString("hex")}.png`,
      originalName: "doc.png",
      mimeType: "image/png",
      size: 16,
      uploadedAt: new Date()
    });

    const [rest1, rider1, rider2] = await Promise.all([
      Restaurant.create({ ownerId: owner1._id, name: "Rider Test Kitchen", address: "55 Pickup Ln", status: "APPROVED", isAvailable: true }),
      RiderProfile.create({
        userId: riderUser1._id,
        name: "=CMD() RiderOne",
        email: riderUser1.email,
        phone: "+15551001001",
        address: "1 Rider Way",
        status: "APPROVED",
        availabilityStatus: "BUSY",
        profilePhoto: docStub("PROFILE_PHOTO"),
        cnicFront: docStub("CNIC_FRONT"),
        cnicBack: docStub("CNIC_BACK"),
        drivingLicenseImage: docStub("LICENSE"),
        vehicleRegistrationDocument: docStub("VEHICLE_REGISTRATION"),
        licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      }),
      RiderProfile.create({
        userId: riderUser2._id,
        name: "Rider Two",
        email: riderUser2.email,
        phone: "+15551002002",
        address: "2 Rider Way",
        status: "APPROVED",
        availabilityStatus: "ONLINE",
        profilePhoto: docStub("PROFILE_PHOTO"),
        cnicFront: docStub("CNIC_FRONT"),
        cnicBack: docStub("CNIC_BACK"),
        drivingLicenseImage: docStub("LICENSE"),
        vehicleRegistrationDocument: docStub("VEHICLE_REGISTRATION"),
        licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      })
    ]);

    const [order1, order2, orderOther] = await Promise.all([
      Order.create({
        customerId: cust1._id,
        restaurantId: rest1._id,
        type: "DELIVERY",
        items: [{ menuItemId: new mongoose.Types.ObjectId(), itemName: "Taco Box", unitPrice: 1200, quantity: 1, lineTotal: 1200 }],
        subtotal: 1200,
        deliveryFee: 350,
        taxCents: 60,
        discountCents: 0,
        paymentMethod: PAYMENT_METHOD.STRIPE,
        paymentStatus: PAYMENT_STATUS.PAID,
        status: "PREPARING",
        deliveryAddressSnapshot: { streetAddress: "100 Dropoff Rd", phone: "+15559990001" }
      }),
      Order.create({
        customerId: cust1._id,
        restaurantId: rest1._id,
        type: "DELIVERY",
        items: [{ menuItemId: new mongoose.Types.ObjectId(), itemName: "Wrap", unitPrice: 1000, quantity: 1, lineTotal: 1000 }],
        subtotal: 1000,
        deliveryFee: 200,
        taxCents: 50,
        discountCents: 0,
        paymentMethod: PAYMENT_METHOD.COD,
        paymentStatus: PAYMENT_STATUS.UNPAID,
        status: "PREPARING",
        deliveryAddressSnapshot: { streetAddress: "200 Dropoff Rd", phone: "+15559990002" }
      }),
      Order.create({
        customerId: cust2._id,
        restaurantId: rest1._id,
        type: "DELIVERY",
        items: [{ menuItemId: new mongoose.Types.ObjectId(), itemName: "Steak", unitPrice: 3000, quantity: 1, lineTotal: 3000 }],
        subtotal: 3000,
        deliveryFee: 999,
        taxCents: 150,
        discountCents: 0,
        paymentMethod: PAYMENT_METHOD.STRIPE,
        paymentStatus: PAYMENT_STATUS.PAID,
        status: "DELIVERED",
        deliveryAddressSnapshot: { streetAddress: "300 Other Rd", phone: "+15559990003" }
      })
    ]);

    const delivery1 = await Delivery.create({
      orderId: order1._id,
      restaurantId: rest1._id,
      customerId: cust1._id,
      assignedRiderId: rider1._id,
      deliveryStatus: DELIVERY_STATUS.OUT_FOR_DELIVERY,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      acceptedAt: new Date(Date.now() - 600_000),
      pickedUpAt: new Date(Date.now() - 300_000),
      startedAt: new Date(Date.now() - 120_000),
      riderLocationSharingEnabled: true,
      riderLocationConsentAt: new Date(),
      isActive: true
    });
    await AssignmentHistory.create({
      deliveryId: delivery1._id,
      orderId: order1._id,
      riderId: rider1._id,
      attemptNumber: 1,
      assignmentSource: "AUTO",
      status: ASSIGNMENT_STATUS.ACCEPTED,
      offeredAt: new Date(Date.now() - 700_000),
      expiresAt: new Date(Date.now() - 500_000),
      acceptedAt: new Date(Date.now() - 600_000)
    });

    const delivery2 = await Delivery.create({
      orderId: order2._id,
      restaurantId: rest1._id,
      customerId: cust1._id,
      assignedRiderId: rider1._id,
      deliveryStatus: DELIVERY_STATUS.FAILED,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      acceptedAt: new Date(Date.now() - 1_200_000),
      failureReason: "Customer unreachable at gate",
      isActive: false
    });
    await AssignmentHistory.create({
      deliveryId: delivery2._id,
      orderId: order2._id,
      riderId: rider1._id,
      attemptNumber: 1,
      assignmentSource: "AUTO",
      status: ASSIGNMENT_STATUS.ACCEPTED,
      offeredAt: new Date(Date.now() - 1_300_000),
      expiresAt: new Date(Date.now() - 1_100_000),
      acceptedAt: new Date(Date.now() - 1_200_000)
    });

    const deliveryOther = await Delivery.create({
      orderId: orderOther._id,
      restaurantId: rest1._id,
      customerId: cust2._id,
      assignedRiderId: rider2._id,
      deliveryStatus: DELIVERY_STATUS.DELIVERED,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      acceptedAt: new Date(Date.now() - 500_000),
      deliveredAt: new Date(Date.now() - 100_000),
      isActive: false
    });
    await AssignmentHistory.create({
      deliveryId: deliveryOther._id,
      orderId: orderOther._id,
      riderId: rider2._id,
      attemptNumber: 1,
      assignmentSource: "AUTO",
      status: ASSIGNMENT_STATUS.ACCEPTED,
      offeredAt: new Date(Date.now() - 600_000),
      expiresAt: new Date(Date.now() - 400_000),
      acceptedAt: new Date(Date.now() - 500_000)
    });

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

    // 1. PATCH /api/rider/profile (valid vehicle/contact update + protected field rejection)
    const profRes = await fetch(`${baseUrl}/api/rider/profile`, {
      method: "PATCH",
      headers: headersFor(riderUser1.id),
      body: JSON.stringify({
        phone: "+15552223333",
        address: "77 Updated Rider Blvd",
        vehicleType: "Scooter",
        vehicleMake: "Honda",
        vehicleModel: "Click 125",
        vehicleColor: "Teal"
      })
    });
    assert(profRes.status === 200, `Expected 200 on rider profile update, got ${profRes.status}`);
    const profJson = (await profRes.json()) as any;
    assert(profJson.data.profile.vehicleMakeModel === "Honda Click 125" && profJson.data.profile.vehicleColor === "Teal", "Vehicle fields must update.");

    const protectedRes = await fetch(`${baseUrl}/api/rider/profile`, {
      method: "PATCH",
      headers: headersFor(riderUser1.id),
      body: JSON.stringify({ status: "APPROVED", cnicNumber: "12345" })
    });
    assert(protectedRes.status === 400, "Protected fields must be rejected on PATCH /api/rider/profile.");

    // 2. Complete delivery with Proof of Delivery (note + PNG photo) & check auth boundaries
    const completeRes = await fetch(`${baseUrl}/api/rider/deliveries/${delivery1.id}/complete`, {
      method: "POST",
      headers: headersFor(riderUser1.id),
      body: JSON.stringify({
        note: "Left with reception desk",
        photo: {
          fileName: "pod.png",
          mimeType: "image/png",
          base64: VALID_PNG_BYTES.toString("base64")
        }
      })
    });
    assert(completeRes.status === 200, `Expected 200 completing delivery with POD, got ${completeRes.status}`);
    const completeJson = (await completeRes.json()) as any;
    assert(completeJson.data.deliveryStatus === "DELIVERED", "Delivery must transition to DELIVERED.");
    assert(completeJson.data.riderLocationSharingEnabled === false, "Location sharing must stop on delivery completion.");
    assert(completeJson.data.proofOfDelivery?.note === "Left with reception desk" && completeJson.data.proofOfDelivery?.hasPhoto === true, "POD must be returned.");

    const storedDel = await Delivery.findById(delivery1._id).select("+proofOfDelivery.photo.storagePath").lean() as any;
    if (storedDel?.proofOfDelivery?.photo?.storagePath) {
      filesToCleanup.push(resolvePrivateDocumentPath(storedDel.proofOfDelivery.photo.storagePath));
    }

    assert((await fetch(`${baseUrl}/api/rider/deliveries/${delivery1.id}/proof-photo`)).status === 401, "Guest must get 401 on POD photo.");
    assert((await fetch(`${baseUrl}/api/rider/deliveries/${delivery1.id}/proof-photo`, { headers: headersFor(riderUser2.id, false) })).status === 403, "Other rider must get 403 on POD photo.");
    const riderPodRes = await fetch(`${baseUrl}/api/rider/deliveries/${delivery1.id}/proof-photo`, { headers: headersFor(riderUser1.id, false) });
    assert(riderPodRes.status === 200 && riderPodRes.headers.get("content-type")?.includes("image/png"), "Assigned rider must view POD photo.");

    const custPodRes = await fetch(`${baseUrl}/api/orders/${order1.id}/proof-photo`, { headers: headersFor(cust1.id, false) });
    assert(custPodRes.status === 200, "Owning customer must view POD photo.");
    const otherCustPodRes = await fetch(`${baseUrl}/api/orders/${order1.id}/proof-photo`, { headers: headersFor(cust2.id, false) });
    assert(otherCustPodRes.status === 404 || otherCustPodRes.status === 403, "Unrelated customer must NOT view POD photo.");

    // 3. History, Earnings & CSV Export
    const histRes = await fetch(`${baseUrl}/api/rider/deliveries`, { headers: headersFor(riderUser1.id, false) });
    assert(histRes.status === 200, "History must return 200.");
    const histJson = (await histRes.json()) as any;
    assert(histJson.data.deliveries.length === 2, "Rider 1 should only see own 2 deliveries.");
    assert(histJson.data.deliveries.some((d: any) => d.deliveryStatus === "FAILED" && d.failureReason === "Customer unreachable at gate"), "History should expose failureReason.");

    const earnRes = await fetch(`${baseUrl}/api/rider/earnings?period=30d`, { headers: headersFor(riderUser1.id, false) });
    assert(earnRes.status === 200, "Earnings must return 200.");
    const earnJson = (await earnRes.json()) as any;
    assert(earnJson.data.summary.deliveredCount === 1 && earnJson.data.summary.failedCount === 1, "Earnings counts must match real deliveries.");
    assert(earnJson.data.summary.deliveryFeesCents === 350, `Expected 350 deliveryFeesCents, got ${earnJson.data.summary.deliveryFeesCents}`);

    const csvRes = await fetch(`${baseUrl}/api/rider/exports/financial.csv`, { headers: headersFor(riderUser1.id, false) });
    assert(csvRes.status === 200 && csvRes.headers.get("content-type")?.includes("text/csv"), "Rider CSV export must succeed.");
    const csvText = await csvRes.text();
    assert(csvText.includes("'=CMD() RiderOne"), "Rider CSV export must neutralize formula injection.");
    assert(!csvText.includes("999"), "Rider CSV export must exclude other riders.");

    // 4. Rider Support & Grounded AI Isolation
    const ownSupport = await fetch(`${baseUrl}/api/support/tickets`, {
      method: "POST",
      headers: headersFor(riderUser1.id),
      body: JSON.stringify({ subject: "Dropoff check", category: "DELIVERY", orderId: order1.id, message: "Checking delivery status" })
    });
    assert(ownSupport.status === 201, `Rider support ticket failed: ${ownSupport.status}`);
    const ownSupportJson = (await ownSupport.json()) as any;
    assert(ownSupportJson.data.messages.some((m: any) => m.senderRole === "AI_ASSISTANT" && m.content.includes("DELIVERED")), "Rider support reply must include assigned delivery status.");

    const crossSupport = await fetch(`${baseUrl}/api/support/tickets`, {
      method: "POST",
      headers: headersFor(riderUser1.id),
      body: JSON.stringify({ subject: "Unrelated order", category: "DELIVERY", orderId: orderOther.id, message: "Tell me about this order" })
    });
    assert(crossSupport.status === 201, "Ticket submits without leaking unrelated order details.");
    const crossSupportJson = (await crossSupport.json()) as any;
    assert(!crossSupportJson.data.messages.some((m: any) => m.content.includes("DELIVERED")), "Unassigned delivery status MUST NOT leak in rider AI support reply.");

    console.log("Phase 9 Rider Dashboard verification passed.");
  } finally {
    await Promise.allSettled(filesToCleanup.map((p) => fs.unlink(p)));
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
    console.error("Phase 9 Rider tests failed:", error);
    process.exit(1);
  });

import dotenv from "dotenv";
import mongoose from "mongoose";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import app from "../app";
import { AiUsageLog } from "../models/AiUsageLog";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { Review } from "../models/Review";
import { User } from "../models/User";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Phase 10 tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Phase 10 tests require local MongoDB.");
  }

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_phase10_admin_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let httpServer: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    const suffix = randomBytes(4).toString("hex");
    const [superAdmin, unprivAdmin, owner, customer] = await Promise.all([
      User.create({ name: "P10 SuperAdmin", email: `p10-sa-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "P10 LimitedAdmin", email: `p10-la-${suffix}@example.test`, role: "ADMIN", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "P10 Owner", email: `p10-o-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "P10 Cust", email: `p10-c-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 })
    ]);

    const rest1 = await Restaurant.create({
      ownerId: owner._id,
      name: "Admin Managed Kitchen",
      address: "100 Capital Ave",
      status: "APPROVED",
      isAvailable: true,
      commissionRate: 5
    });

    const [delivOrder] = await Promise.all([
      Order.create({
        customerId: customer._id,
        restaurantId: rest1._id,
        type: "DELIVERY",
        items: [{ menuItemId: new mongoose.Types.ObjectId(), itemName: "Salmon", unitPrice: 2000, quantity: 1, lineTotal: 2000 }],
        subtotal: 2000,
        deliveryFee: 200,
        taxCents: 100,
        discountCents: 0,
        paymentMethod: "STRIPE",
        paymentStatus: "PAID",
        status: "DELIVERED",
        deliveryAddressSnapshot: { streetAddress: "1 Main St", phone: "+15550001000" }
      }),
      Order.create({
        customerId: customer._id,
        restaurantId: rest1._id,
        type: "PICKUP",
        items: [{ menuItemId: new mongoose.Types.ObjectId(), itemName: "Soup", unitPrice: 900, quantity: 1, lineTotal: 900 }],
        subtotal: 900,
        deliveryFee: 0,
        taxCents: 45,
        discountCents: 0,
        paymentMethod: "COD",
        paymentStatus: "UNPAID",
        status: "CANCELLED"
      })
    ]);

    await Review.create({
      orderId: delivOrder._id,
      customerId: customer._id,
      restaurantId: rest1._id,
      rating: 5,
      comment: "Great food",
      status: "VISIBLE"
    });

    await Promise.all([
      AiUsageLog.create({ feature: "FOOD_ASSISTANT", provider: "gemini", model: "gemini-3.5-flash-lite", status: "SUCCESS", latencyMs: 180, promptTokens: 120, outputTokens: 80 }),
      AiUsageLog.create({ feature: "SMART_SEARCH", provider: "gemini", model: "gemini-3.5-flash-lite", status: "RATE_LIMITED", latencyMs: 12, promptTokens: 0, outputTokens: 0, errorCode: "429" })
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

    // 1. Restaurant details performance + suspend / reactivate + RBAC guard
    const detailRes = await fetch(`${baseUrl}/api/admin/restaurants/${rest1.id}`, { headers: headersFor(superAdmin.id, false) });
    assert(detailRes.status === 200, "Admin restaurant detail must return 200.");
    const detailJson = (await detailRes.json()) as any;
    assert(detailJson.data.performance?.orderCount === 2 && detailJson.data.performance?.grossSubtotalCents === 2000 && detailJson.data.performance?.averageRating === 5, "Restaurant performance metrics must match real orders/reviews.");

    const unprivSuspend = await fetch(`${baseUrl}/api/admin/restaurants/${rest1.id}/suspend`, {
      method: "POST",
      headers: headersFor(unprivAdmin.id),
      body: JSON.stringify({ reason: "Unauthorized attempt" })
    });
    assert(unprivSuspend.status === 403, "Limited admin without accounts.suspend must get 403.");

    const suspRes = await fetch(`${baseUrl}/api/admin/restaurants/${rest1.id}/suspend`, {
      method: "POST",
      headers: headersFor(superAdmin.id),
      body: JSON.stringify({ reason: "Temporary kitchen compliance audit" })
    });
    assert(suspRes.status === 200, `Suspend restaurant failed: ${suspRes.status}`);
    const suspJson = (await suspRes.json()) as any;
    assert(suspJson.data.status === "SUSPENDED" && suspJson.data.isAvailable !== true, "Restaurant must become SUSPENDED.");

    const reactRes = await fetch(`${baseUrl}/api/admin/restaurants/${rest1.id}/reactivate`, {
      method: "POST",
      headers: headersFor(superAdmin.id),
      body: JSON.stringify({ reason: "Compliance passed" })
    });
    assert(reactRes.status === 200, `Reactivate restaurant failed: ${reactRes.status}`);
    assert(((await reactRes.json()) as any).data.status === "APPROVED", "Restaurant must become APPROVED on reactivate.");

    // 2. AI Infrastructure recentRequests & token usage
    const infraRes = await fetch(`${baseUrl}/api/admin/infrastructure`, { headers: headersFor(superAdmin.id, false) });
    assert(infraRes.status === 200, "Infrastructure overview must return 200.");
    const infraJson = (await infraRes.json()) as any;
    assert(infraJson.data.usage24h.promptTokens === 120 && infraJson.data.usage24h.rateLimited === 1, "24h AI token and rate-limit telemetry must match.");
    assert(Array.isArray(infraJson.data.recentRequests) && infraJson.data.recentRequests.length === 2, "Recent AI requests must be returned.");

    // 3. Platform announcement validation & public read
    const badAnn = await fetch(`${baseUrl}/api/admin/site/announcement`, {
      method: "PATCH",
      headers: headersFor(superAdmin.id),
      body: JSON.stringify({ enabled: true, text: "Phishing link", linkUrl: "https://evil.example.com", tone: "PROMO" })
    });
    assert(badAnn.status === 400, "External URL in announcement must be rejected with 400.");

    const goodAnn = await fetch(`${baseUrl}/api/admin/site/announcement`, {
      method: "PATCH",
      headers: headersFor(superAdmin.id),
      body: JSON.stringify({ enabled: true, text: "Weekend zero delivery fee on local spots!", linkUrl: "/restaurants", tone: "PROMO" })
    });
    assert(goodAnn.status === 200, "Valid announcement must save.");

    const pubAnn = await fetch(`${baseUrl}/api/site-settings/announcement`);
    const pubAnnJson = (await pubAnn.json()) as any;
    assert(pubAnnJson.data.enabled === true && pubAnnJson.data.linkUrl === "/restaurants", "Public announcement endpoint must return saved announcement.");

    // 4. Unified Audit Logs & Security Alerts + RBAC
    assert((await fetch(`${baseUrl}/api/admin/audit-logs`, { headers: headersFor(unprivAdmin.id, false) })).status === 403, "Admin without audit.view must get 403.");

    const auditRes = await fetch(`${baseUrl}/api/admin/audit-logs?entityType=RESTAURANT`, { headers: headersFor(superAdmin.id, false) });
    assert(auditRes.status === 200, "Audit logs endpoint must return 200.");
    const auditJson = (await auditRes.json()) as any;
    assert(auditJson.data.securityAlerts.counters.aiRateLimited24h === 1, "Security telemetry must report real rate-limited AI count.");
    assert(auditJson.data.auditLogs.some((l: any) => l.action === "RESTAURANT_SUSPEND") && auditJson.data.auditLogs.some((l: any) => l.action === "RESTAURANT_REACTIVATE"), "Audit logs must include suspend & reactivate events.");

    console.log("Phase 10 Super Admin Control Center verification passed.");
  } finally {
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
    console.error("Phase 10 Admin tests failed:", error);
    process.exit(1);
  });

import dotenv from "dotenv";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import type { Server } from "node:http";
import app from "../app";
import { Order } from "../models/Order";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

interface ApiPayload {
  success: boolean;
  message: string;
  data: unknown;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
  summary?: Record<string, number>;
  error?: { code: string };
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertStatus(actual: number, expected: number, context: string): void {
  assert(actual === expected, `${context}: expected HTTP ${expected}, received ${actual}.`);
}

async function responseJson(response: Response): Promise<ApiPayload> {
  return response.json() as Promise<ApiPayload>;
}

function records(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "object" || entry === null)) {
    throw new Error("Expected an array of API records.");
  }
  return value.map((entry) => record(entry));
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected an API record.");
  }
  return value as Record<string, unknown>;
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required to run this isolated integration test.");
  if (process.env.NODE_ENV === "production") throw new Error("The integration test refuses to run in production.");

  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("The integration test only connects to a local MongoDB host.");
  }

  const databaseName = `food_delivery_restaurant_test_${process.pid}_${randomBytes(5).toString("hex")}`;
  const suffix = randomBytes(5).toString("hex");
  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName: databaseName });

    // Test credentials and the fixture admin exist only in this disposable database.
    const owner = await User.create({
      name: "Restaurant Management Test Owner",
      email: `restaurant-owner-${suffix}@example.test`,
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const customer = await User.create({
      name: "Restaurant Management Test Customer",
      email: `restaurant-customer-${suffix}@example.test`,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const administrator = await User.create({
      name: "Restaurant Management Test Admin",
      email: `restaurant-admin-${suffix}@example.test`,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const restaurants = await Restaurant.create([
      { ownerId: owner._id, name: `Pending ${suffix}`, address: "100 Test Road", status: "PENDING" },
      { ownerId: owner._id, name: `Rejected ${suffix}`, address: "101 Test Road", status: "PENDING" },
      { ownerId: owner._id, name: `Legacy Active ${suffix}`, address: "102 Test Road", status: "ACTIVE" },
      { ownerId: owner._id, name: `Suspended ${suffix}`, address: "103 Test Road", status: "SUSPENDED" }
    ]);
    const ownerlessRestaurant = await Restaurant.create({
      name: `Ownerless Preview ${suffix}`,
      address: "104 Test Road",
      status: "PENDING",
      catalogPreviewEnabled: true
    });
    const unverifiedOwner = await User.create({
      name: "Unverified Restaurant Owner",
      email: `unverified-owner-${suffix}@example.test`,
      role: "RESTAURANT_OWNER",
      status: "PENDING",
      emailVerified: false,
      tokenVersion: 0
    });
    const unverifiedOwnerRestaurant = await Restaurant.create({
      ownerId: unverifiedOwner._id,
      name: `Unverified Owner Restaurant ${suffix}`,
      address: "105 Test Road",
      status: "PENDING"
    });

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const csrf = randomBytes(32).toString("base64url");
    const makeHeaders = (userId?: string): HeadersInit => ({
      Cookie: [
        ...(userId ? [`${ACCESS_COOKIE}=${createAccessToken(userId, 0)}`] : []),
        `${CSRF_COOKIE}=${csrf}`
      ].join("; "),
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    });
    const adminHeaders = makeHeaders(administrator.id);
    const ownerHeaders = makeHeaders(owner.id);
    const customerHeaders = makeHeaders(customer.id);

    let response = await fetch(`${baseUrl}/api/admin/restaurants`);
    assertStatus(response.status, 401, "Unauthenticated listing");

    response = await fetch(`${baseUrl}/api/admin/restaurants`, { headers: ownerHeaders });
    assertStatus(response.status, 403, "Restaurant owner listing");

    response = await fetch(`${baseUrl}/api/admin/restaurants`, { headers: customerHeaders });
    assertStatus(response.status, 403, "Customer listing");

    response = await fetch(`${baseUrl}/api/admin/restaurants?limit=1&page=1`, { headers: adminHeaders });
    assertStatus(response.status, 200, "Administrator listing");
    let payload = await responseJson(response);
    assert(payload.success && records(payload.data).length === 1, "Paginated listing did not return one record.");
    assert(payload.pagination?.total === 6 && payload.pagination.hasNextPage, "Pagination metadata is incorrect.");
    assert(payload.summary?.total === 6 && payload.summary.pending === 4, "Status summary is incorrect.");

    response = await fetch(`${baseUrl}/api/admin/restaurants?status=PENDING&search=${encodeURIComponent(owner.email)}`, {
      headers: adminHeaders
    });
    assertStatus(response.status, 200, "Owner-email search and status filter");
    payload = await responseJson(response);
    assert(records(payload.data).length === 2 && records(payload.data).every((item) => item.status === "PENDING"), "Email search or status filter failed.");
    assert(!JSON.stringify(payload).match(/passwordHash|OtpHash|tokenVersion|secret/i), "Listing exposed private authentication fields.");

    response = await fetch(`${baseUrl}/api/admin/restaurants?search=${encodeURIComponent(`Pending ${suffix}`)}`, { headers: adminHeaders });
    assertStatus(response.status, 200, "Restaurant-name search");
    payload = await responseJson(response);
    assert(records(payload.data).length === 1, "Restaurant-name search returned an unexpected result.");

    response = await fetch(`${baseUrl}/api/admin/restaurants?status=%24ne`, { headers: adminHeaders });
    assertStatus(response.status, 400, "Invalid status filter");

    response = await fetch(`${baseUrl}/api/admin/restaurants?search=%5B`, { headers: adminHeaders });
    assertStatus(response.status, 200, "Regex-special-character search");
    payload = await responseJson(response);
    assert(records(payload.data).length === 0, "Search input was interpreted as a MongoDB regular expression.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[0]._id.toString()}`, { headers: adminHeaders });
    assertStatus(response.status, 200, "Restaurant detail");
    payload = await responseJson(response);
    const detail = record(payload.data);
    assert(record(detail.owner).email === owner.email, "Restaurant details did not include its safe owner contact.");
    assert(!JSON.stringify(detail).match(/passwordHash|OtpHash|tokenVersion|secret/i), "Details exposed private authentication fields.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[0]._id.toString()}/location`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ latitude: 40.7128, longitude: -74.006 })
    });
    assertStatus(response.status, 200, "Admin restaurant coordinate update");
    payload = await responseJson(response);
    const updatedLocation = record(record(payload.data).location);
    assert(updatedLocation.latitude === 40.7128 && updatedLocation.longitude === -74.006, "Restaurant location update response was incorrect.");
    assert(await AdminAuditLog.countDocuments({ action: "RESTAURANT_LOCATION_UPDATE", entityId: restaurants[0]._id.toString() }) === 1, "Restaurant coordinate update was not audited.");
    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[0]._id.toString()}/location`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ latitude: 91, longitude: -74.006 })
    });
    assertStatus(response.status, 400, "Invalid restaurant coordinates");
    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[0]._id.toString()}/location`, {
      method: "PATCH",
      headers: customerHeaders,
      body: JSON.stringify({ latitude: 40.7128, longitude: -74.006 })
    });
    assertStatus(response.status, 403, "Customer restaurant coordinate update");

    response = await fetch(`${baseUrl}/api/admin/restaurants/not-an-object-id`, { headers: adminHeaders });
    assertStatus(response.status, 400, "Invalid restaurant ID");

    const managedRestaurantId = restaurants[0]._id.toString();
    response = await fetch(`${baseUrl}/api/admin/restaurants/${managedRestaurantId}/management`, { headers: adminHeaders });
    assertStatus(response.status, 200, "Super Admin selected-restaurant dashboard");
    payload = await responseJson(response);
    assert(record(record(payload.data).restaurant).id === managedRestaurantId, "Management dashboard returned a different restaurant owned by the same user.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${managedRestaurantId}/management`, { headers: ownerHeaders });
    assertStatus(response.status, 403, "Restaurant owner selected-restaurant dashboard access");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${managedRestaurantId}/management/profile`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ name: `Managed restaurant ${suffix}` })
    });
    assertStatus(response.status, 200, "Super Admin selected-restaurant profile update");
    payload = await responseJson(response);
    const managedProfile = record(record(payload.data).restaurant);
    assert(managedProfile.id === managedRestaurantId && managedProfile.name === `Managed restaurant ${suffix}`, "Profile update did not remain scoped to the selected restaurant.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${managedRestaurantId}/management/menu`, { headers: adminHeaders });
    assertStatus(response.status, 200, "Super Admin selected-restaurant menu");
    payload = await responseJson(response);
    assert(record(record(payload.data).restaurant).id === managedRestaurantId, "Menu API returned a different restaurant.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${managedRestaurantId}/management/menu/categories`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ category: "Admin specials" })
    });
    assertStatus(response.status, 201, "Super Admin menu category creation");
    payload = await responseJson(response);
    const savedCategories = record(payload.data).categories;
    assert(Array.isArray(savedCategories) && savedCategories.length === 1 && savedCategories[0] === "Admin specials", "Menu category response did not contain the saved category.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${managedRestaurantId}/management/menu/items`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Admin managed meal", category: "Admin specials", price: 1250, isAvailable: true })
    });
    assertStatus(response.status, 201, "Super Admin menu item creation");
    payload = await responseJson(response);
    const managedMenuItemId = record(payload.data).id;
    assert(typeof managedMenuItemId === "string", "Created menu item did not return its ID.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[1]._id.toString()}/management/menu/items/${managedMenuItemId}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ price: 2500 })
    });
    assertStatus(response.status, 404, "Super Admin cross-restaurant menu item update");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${managedRestaurantId}/management/menu/items/${managedMenuItemId}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ isAvailable: false })
    });
    assertStatus(response.status, 200, "Super Admin menu item availability update");
    payload = await responseJson(response);
    assert(record(payload.data).isAvailable === false, "Menu item availability was not updated.");

    const managedOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurants[0]._id,
      type: "PICKUP",
      status: "PLACED",
      items: [{ itemName: "Admin managed meal", unitPrice: 1250, quantity: 1, lineTotal: 1250 }],
      subtotal: 1250,
      paymentMethod: "COD",
      paymentStatus: "UNPAID"
    });
    response = await fetch(`${baseUrl}/api/admin/restaurants/${managedRestaurantId}/management/orders`, { headers: adminHeaders });
    assertStatus(response.status, 200, "Super Admin selected-restaurant orders");
    payload = await responseJson(response);
    assert(Array.isArray(payload.data) && payload.data.length === 1, "Selected restaurant order list returned the wrong orders.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${managedRestaurantId}/management/orders/${managedOrder.id}/status`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ status: "ACCEPTED" })
    });
    assertStatus(response.status, 200, "Super Admin order status update");
    payload = await responseJson(response);
    assert(record(payload.data).status === "ACCEPTED", "Admin order status was not updated.");
    const managedOrderAfterUpdate = await Order.findById(managedOrder._id).lean();
    assert(managedOrderAfterUpdate?.statusHistory[0]?.actorRole === "SUPER_ADMIN", "Admin order status audit did not record the administrator role.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${managedRestaurantId}/management/sales?days=7`, { headers: adminHeaders });
    assertStatus(response.status, 200, "Super Admin selected-restaurant sales");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[1]._id.toString()}/reject`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({})
    });
    assertStatus(response.status, 400, "Missing rejection reason");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[0]._id.toString()}/approve`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({})
    });
    assertStatus(response.status, 403, "Non-admin approval attempt");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[0]._id.toString()}/approve`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ status: "APPROVED" })
    });
    assertStatus(response.status, 400, "Unsupported approval request fields");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${ownerlessRestaurant._id.toString()}/approve`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({})
    });
    assertStatus(response.status, 409, "Ownerless preview approval");
    payload = await responseJson(response);
    assert(
      payload.message.includes("no owner account linked") && payload.message.includes("actual restaurant owner"),
      "Ownerless preview approval did not explain the missing real restaurant owner."
    );
    assert((await Restaurant.findById(ownerlessRestaurant._id).lean())?.status === "PENDING", "Ownerless preview was approved.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${unverifiedOwnerRestaurant._id.toString()}/approve`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({})
    });
    assertStatus(response.status, 409, "Unverified owner approval");
    payload = await responseJson(response);
    assert(payload.message.includes("verified email"), "Unverified owner approval did not explain the required email verification.");
    assert((await User.findById(unverifiedOwner._id).lean())?.emailVerified === false, "Approval attempt verified an owner email automatically.");
    assert((await Restaurant.findById(unverifiedOwnerRestaurant._id).lean())?.status === "PENDING", "Restaurant with an unverified owner was approved.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[0]._id.toString()}/approve`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({})
    });
    assertStatus(response.status, 200, "Approval");
    payload = await responseJson(response);
    const approved = record(payload.data);
    assert(approved.status === "APPROVED", "Approved status was not saved.");
    assert(approved.approvedBy === administrator.id && approved.approvedAt, "Approval metadata was not saved.");
    assert(records(approved.reviewHistory)[0]?.action === "APPROVED", "Approval audit entry was not written.");
    const activatedOwner = await User.findById(owner._id).lean();
    assert(activatedOwner?.status === "ACTIVE" && activatedOwner.emailVerified === true, "Approval did not preserve the already-verified owner's email state.");

    response = await fetch(`${baseUrl}/api/restaurant-owner/profile`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ description: "Owner profile compatibility check." })
    });
    assertStatus(response.status, 200, "Existing restaurant owner profile update after admin changes");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[0]._id.toString()}/approve`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({})
    });
    assertStatus(response.status, 409, "Conflicting repeated approval");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[2]._id.toString()}/reject`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ reason: "Reject legacy active record" })
    });
    assertStatus(response.status, 409, "Invalid legacy-active transition");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[1]._id.toString()}/reject`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ reason: "Incomplete verification details." })
    });
    assertStatus(response.status, 200, "Rejection");
    payload = await responseJson(response);
    const rejected = record(payload.data);
    assert(rejected.status === "REJECTED" && rejected.rejectionReason === "Incomplete verification details.", "Rejection status or reason was not saved.");
    assert(rejected.rejectedBy === administrator.id && records(rejected.reviewHistory)[0]?.action === "REJECTED", "Rejection audit entry was not written.");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[1]._id.toString()}/approve`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({})
    });
    assertStatus(response.status, 409, "Approval of rejected restaurant");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[3]._id.toString()}/approve`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({})
    });
    assertStatus(response.status, 409, "Approval of suspended restaurant");

    response = await fetch(`${baseUrl}/api/admin/restaurants/${restaurants[1]._id.toString()}/reject`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ reason: "Repeated action" })
    });
    assertStatus(response.status, 409, "Repeated rejection");

    response = await fetch(`${baseUrl}/api/admin/restaurants?status=APPROVED`, { headers: adminHeaders });
    assertStatus(response.status, 200, "Approved listing including legacy ACTIVE");
    payload = await responseJson(response);
    assert(records(payload.data).some((item) => item._id === restaurants[0]._id.toString()), "Newly approved restaurant was not listed.");
    assert(records(payload.data).some((item) => item._id === restaurants[2]._id.toString()), "Legacy ACTIVE restaurant disappeared.");

    response = await fetch(`${baseUrl}/api/restaurants`);
    assertStatus(response.status, 200, "Public restaurant discovery");
    payload = await responseJson(response);
    assert(records(payload.data).some((item) => item._id === restaurants[0]._id.toString()), "Approved restaurant was not publicly discoverable.");
    assert(records(payload.data).some((item) => item._id === restaurants[2]._id.toString()), "Legacy ACTIVE restaurant was not publicly discoverable.");

    console.log("Admin restaurant integration checks passed: directory authorization, selected-restaurant profile/menu/orders/sales management, cross-restaurant item isolation, approval/rejection audit, and public visibility.");
  } finally {
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    }
    if (mongoose.connection.readyState !== 0) {
      try {
        await mongoose.connection.dropDatabase();
      } finally {
        await mongoose.disconnect();
      }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Admin restaurant integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

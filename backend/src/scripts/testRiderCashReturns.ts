import dotenv from "dotenv";
import mongoose from "mongoose";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import app from "../app";
import { DELIVERY_STATUS, ASSIGNMENT_STATUS } from "../constants/deliveryStatus";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderCashReturn } from "../models/RiderCashReturn";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { completeDelivery } from "../services/deliveryExecutionService";
import { confirmCodCollection } from "../services/paymentService";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function responseJson<T>(response: Response): Promise<T> {
  return response.json() as Promise<T>;
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Rider cash return tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_rider_cash_return_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([Order.init(), Delivery.init(), PaymentHistory.init(), RiderCashReturn.init()]);
    const suffix = randomBytes(5).toString("hex");
    const createUser = (role: "SUPER_ADMIN" | "CUSTOMER" | "RESTAURANT_OWNER" | "RIDER", name: string) => User.create({
      name,
      email: `${role.toLowerCase()}-${randomBytes(5).toString("hex")}-${suffix}@example.test`,
      phone: "+15550001234",
      role,
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const admin = await createUser("SUPER_ADMIN", "Cash Return Admin");
    const customer = await createUser("CUSTOMER", "Cash Return Customer");
    const owner = await createUser("RESTAURANT_OWNER", "Cash Return Owner");
    const { user: riderUser, profile: rider } = await createRider(suffix);
    const { user: otherRiderUser, profile: otherRider } = await createRider(`${suffix}-other`);
    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: "Cash Return Test Kitchen",
      address: "88 Ledger Street",
      status: "ACTIVE"
    });

    await makeCollectedDelivery(customer._id, restaurant._id, rider._id, riderUser.id, "First COD delivery", 4700, 300);
    await makeCollectedDelivery(customer._id, restaurant._id, rider._id, riderUser.id, "Second COD delivery", 2800, 200);

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const csrf = randomBytes(32).toString("base64url");
    const headers = (userId: string) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    });
    const request = (path: string, userId?: string, method = "GET", body?: unknown) => fetch(`${baseUrl}${path}`, {
      method,
      ...(userId ? { headers: headers(userId) } : {}),
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });

    let response = await request("/api/rider/cash-ledger");
    assert(response.status === 401, "Unauthenticated rider cash ledger access was not rejected.");
    response = await request("/api/admin/cash-returns");
    assert(response.status === 401, "Unauthenticated admin cash return access was not rejected.");

    for (const user of [customer, owner, admin]) {
      response = await request("/api/rider/cash-ledger", user.id);
      assert(response.status === 403, `${user.role} accessed a rider cash ledger.`);
    }
    for (const user of [customer, owner, riderUser, otherRiderUser]) {
      response = await request("/api/admin/cash-returns", user.id);
      assert(response.status === 403, `${user.role} accessed admin rider cash returns.`);
    }

    response = await request("/api/rider/cash-ledger", riderUser.id);
    assert(response.status === 200, "Rider could not view their own cash ledger.");
    const initial = await responseJson<{ data: { summary: { totalCollected: number; available: number }; collections: Array<{ orderId: string }> } }>(response);
    assert(initial.data.summary.totalCollected === 8000 && initial.data.summary.available === 8000, "Initial rider cash balance did not match collected COD.");
    assert(initial.data.collections.length === 2, "Rider cash ledger did not identify both collected deliveries.");
    assert(!JSON.stringify(initial).includes(customer.email), "Rider cash ledger exposed unrelated customer information.");
    response = await request("/api/rider/cash-ledger", otherRiderUser.id);
    assert(response.status === 200 && (await responseJson<{ data: { summary: { available: number } } }>(response)).data.summary.available === 0, "A rider could see another rider's collected cash.");

    const invalidKey = randomUUID();
    response = await request("/api/rider/cash-returns", riderUser.id, "POST", { amount: 0, requestId: invalidKey });
    assert(response.status === 400, "Zero-value cash return was accepted.");
    response = await request("/api/rider/cash-returns", riderUser.id, "POST", { amount: 500, requestId: randomUUID(), balance: 8000 });
    assert(response.status === 400, "Client-supplied balance was accepted.");
    response = await request("/api/rider/cash-returns", riderUser.id, "POST", { amount: 8001, requestId: randomUUID() });
    assert(response.status === 400, "Rider submitted more than their collected cash.");
    response = await request("/api/rider/cash-returns", otherRiderUser.id, "POST", { amount: 1, requestId: randomUUID(), riderId: rider.id });
    assert(response.status === 400, "Rider ID input was accepted.");

    const firstRequestId = randomUUID();
    const firstResponse = await request("/api/rider/cash-returns", riderUser.id, "POST", {
      amount: 2500,
      requestId: firstRequestId,
      note: "First partial cash deposit"
    });
    assert(firstResponse.status === 200, "Rider could not submit a partial cash return.");
    const first = await responseJson<{ data: { submission: { id: string; status: string; allocations: Array<{ amount: number }> }; ledger: { summary: { pendingReturns: number; available: number } } } }>(firstResponse);
    assert(first.data.submission.status === "PENDING" && first.data.submission.allocations.reduce((sum, item) => sum + item.amount, 0) === 2500, "Partial cash return was not allocated to the collection ledger.");
    assert(first.data.ledger.summary.pendingReturns === 2500 && first.data.ledger.summary.available === 5500, "Pending submission did not reserve rider cash.");
    const releasedLock = await RiderProfile.findById(rider.id).select("+cashLedgerLockId +cashLedgerLockUntil").lean();
    assert(!releasedLock?.cashLedgerLockId && !releasedLock?.cashLedgerLockUntil, "Cash ledger reservation lock was not released after submission.");

    response = await request("/api/rider/cash-returns", riderUser.id, "POST", {
      amount: 2500,
      requestId: firstRequestId,
      note: "First partial cash deposit"
    });
    const duplicate = await responseJson<{ data: { submission: { id: string } } }>(response);
    assert(response.status === 200 && duplicate.data.submission.id === first.data.submission.id, "Repeated request ID was not idempotent.");
    assert(await RiderCashReturn.countDocuments({ riderId: rider._id }) === 1, "Duplicate request created another cash return.");

    response = await request("/api/rider/cash-returns", riderUser.id, "POST", {
      amount: 2400,
      requestId: firstRequestId,
      note: "First partial cash deposit"
    });
    assert(response.status === 409, "Reusing a request ID with a different amount was accepted.");

    const secondResponse = await request("/api/rider/cash-returns", riderUser.id, "POST", { amount: 1000, requestId: randomUUID() });
    assert(secondResponse.status === 200, "Rider could not make a subsequent partial submission.");
    const second = await responseJson<{ data: { submission: { id: string }; ledger: { summary: { available: number; pendingReturns: number } } } }>(secondResponse);
    assert(second.data.ledger.summary.pendingReturns === 3500 && second.data.ledger.summary.available === 4500, "Repeated partial submissions were reconciled incorrectly.");

    const concurrentResults = await Promise.all([
      request("/api/rider/cash-returns", riderUser.id, "POST", { amount: 2600, requestId: randomUUID() }),
      request("/api/rider/cash-returns", riderUser.id, "POST", { amount: 2600, requestId: randomUUID() })
    ]);
    const acceptedConcurrent = concurrentResults.filter((item) => item.status === 200);
    const rejectedConcurrent = concurrentResults.filter((item) => item.status === 400 || item.status === 409);
    assert(acceptedConcurrent.length === 1 && rejectedConcurrent.length === 1, "Concurrent submissions both passed or both failed unexpectedly.");
    const acceptedConcurrentBody = await responseJson<{ data: { submission: { id: string } } }>(acceptedConcurrent[0]);
    assert(await RiderCashReturn.countDocuments({ riderId: rider._id }) === 3, "Concurrent requests created an unexpected number of records.");

    response = await request("/api/admin/cash-returns?status=PENDING&search=Cash%20Return%20Rider&page=1&limit=2", admin.id);
    assert(response.status === 200, "Admin could not filter and paginate rider cash returns.");
    const adminList = await responseJson<{
      data: Array<{
        id: string;
        riderName: string;
        rider: { accountStatus: string; profileStatus: string; availabilityStatus: string };
        allocations: Array<{ orderStatus: string; deliveryStatus: string; restaurantName: string; restaurantStatus: string }>;
      }>;
      pagination: { total: number; page: number };
      summary: Record<string, { count: number }>;
    }>(response);
    assert(adminList.data.length === 2 && adminList.pagination.total === 3 && adminList.pagination.page === 1, "Admin cash-return search or pagination returned incorrect records.");
    assert(
      adminList.data.every((record) =>
        record.rider.accountStatus === "ACTIVE" &&
        record.rider.profileStatus === "APPROVED" &&
        record.rider.availabilityStatus === "ONLINE" &&
        record.allocations.every((allocation) =>
          allocation.orderStatus === "DELIVERED" &&
          allocation.deliveryStatus === DELIVERY_STATUS.DELIVERED &&
          allocation.restaurantName === "Cash Return Test Kitchen" &&
          allocation.restaurantStatus === "ACTIVE"
        )
      ),
      "Admin cash-return sheet omitted rider, restaurant, order, or delivery statuses."
    );

    const confirmFirstResponse = await request(`/api/admin/cash-returns/${first.data.submission.id}/confirm`, admin.id, "POST", { confirmReceived: true });
    assert(confirmFirstResponse.status === 200, "Admin could not confirm received cash.");
    const confirmedFirst = await responseJson<{ data: { status: string; history: Array<{ status: string; actorRole: string }> } }>(confirmFirstResponse);
    assert(confirmedFirst.data.status === "CONFIRMED" && confirmedFirst.data.history.length === 2, "Admin confirmation was not recorded in audit history.");
    response = await request(`/api/admin/cash-returns/${first.data.submission.id}/confirm`, admin.id, "POST", { confirmReceived: true });
    assert(response.status === 409, "A confirmed cash return was confirmed a second time.");
    response = await request(`/api/admin/cash-returns/${first.data.submission.id}`, customer.id);
    assert(response.status === 403, "Customer accessed a cash return detail.");
    response = await request(`/api/admin/cash-returns/${first.data.submission.id}/confirm`, riderUser.id, "POST", { confirmReceived: true });
    assert(response.status === 403, "Rider confirmed their own cash submission as admin.");
    response = await request(`/api/admin/cash-returns/${first.data.submission.id}/confirm`, admin.id, "POST", { confirmReceived: false });
    assert(response.status === 400, "Admin confirmation succeeded without explicit receipt attestation.");

    const beforeReject = await request("/api/rider/cash-ledger", riderUser.id);
    const beforeRejectLedger = await responseJson<{ data: { summary: { totalCollected: number; confirmedReturns: number; pendingReturns: number; available: number } } }>(beforeReject);
    assert(beforeRejectLedger.data.summary.totalCollected === 8000 &&
      beforeRejectLedger.data.summary.confirmedReturns === 2500 &&
      beforeRejectLedger.data.summary.pendingReturns === 3600 &&
      beforeRejectLedger.data.summary.available === 1900,
    "Confirmation did not preserve the reserved balance and reconciliation.");

    const rejectedResponse = await request(`/api/admin/cash-returns/${second.data.submission.id}/reject`, admin.id, "POST", { reason: "Deposit amount could not be verified." });
    assert(rejectedResponse.status === 200, "Admin could not reject a pending cash submission.");
    const rejected = await responseJson<{ data: { status: string; rejectionReason: string; history: Array<{ status: string }> } }>(rejectedResponse);
    assert(rejected.data.status === "REJECTED" && rejected.data.history.at(-1)?.status === "REJECTED", "Rejection was not audited.");
    response = await request(`/api/admin/cash-returns/${second.data.submission.id}/reject`, admin.id, "POST", { reason: "Duplicate rejection." });
    assert(response.status === 409, "A rejected return was transitioned a second time.");

    const afterReject = await request("/api/rider/cash-ledger", riderUser.id);
    const afterRejectLedger = await responseJson<{ data: { summary: { totalCollected: number; confirmedReturns: number; pendingReturns: number; available: number }; returns: Array<{ id: string; status: string }> } }>(afterReject);
    assert(afterRejectLedger.data.summary.totalCollected === 8000 &&
      afterRejectLedger.data.summary.confirmedReturns === 2500 &&
      afterRejectLedger.data.summary.pendingReturns === 2600 &&
      afterRejectLedger.data.summary.available === 2900,
    "Rejected submission did not release its reserved balance.");
    assert(afterRejectLedger.data.returns.find((item) => item.id === second.data.submission.id)?.status === "REJECTED", "Rider history did not display the admin rejection.");

    response = await request(`/api/admin/cash-returns/${acceptedConcurrentBody.data.submission.id}`, admin.id);
    assert(response.status === 200, "Admin could not open cash return details.");
    const details = await responseJson<{ data: { allocations: Array<{ orderReference: string; collectedAmount: number; amount: number }>; rider: { id: string }; ledger: { available: number } } }>(response);
    assert(details.data.rider.id === rider.id && details.data.allocations.length > 0, "Admin detail omitted rider identity or underlying order allocations.");
    assert(details.data.allocations.every((item) => item.collectedAmount >= item.amount), "Return allocation exceeded its source COD collection.");
    assert(details.data.ledger.available === 2900, "Admin details showed an incorrect outstanding rider balance.");

    const paymentCollections = await PaymentHistory.find({
      actorId: riderUser._id,
      eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED
    }).lean();
    assert(paymentCollections.length === 2 && paymentCollections.reduce((sum, event) => sum + event.amount, 0) === 8000, "Cash return actions changed or duplicated COD collection records.");
    assert(await RiderCashReturn.countDocuments({ riderId: otherRider._id }) === 0, "Cash return submission was attributed to another rider.");
    console.log("Rider cash return integration checks passed: COD collection, strict balance reservation, partial submissions, idempotency, concurrent limits, admin confirmation/rejection, audit, RBAC, search, pagination, and reconciliation.");
  } finally {
    if (server?.listening) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

async function createRider(suffix: string) {
  const user = await User.create({
    name: "Cash Return Rider",
    email: `cash-return-rider-${randomBytes(5).toString("hex")}-${suffix}@example.test`,
    phone: "+15550002222",
    role: "RIDER",
    status: "ACTIVE",
    emailVerified: true,
    tokenVersion: 0
  });
  const document = (kind: string) => ({
    documentId: randomBytes(16).toString("hex"),
    kind,
    storagePath: `private/${randomBytes(8).toString("hex")}`,
    originalName: "verified.png",
    mimeType: "image/png",
    size: 12,
    uploadedAt: new Date()
  });
  const profile = await RiderProfile.create({
    userId: user._id,
    name: user.name,
    email: user.email,
    phone: user.phone ?? "+15550002222",
    status: "APPROVED",
    availabilityStatus: "BUSY",
    profilePhoto: document("PROFILE_PHOTO") as any,
    cnicFront: document("CNIC_FRONT") as any,
    cnicBack: document("CNIC_BACK") as any,
    drivingLicenseImage: document("LICENSE") as any,
    vehicleRegistrationDocument: document("VEHICLE_REGISTRATION") as any,
    licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
  });
  return { user, profile };
}

async function makeCollectedDelivery(
  customerId: mongoose.Types.ObjectId,
  restaurantId: mongoose.Types.ObjectId,
  riderId: mongoose.Types.ObjectId,
  riderUserId: string,
  name: string,
  subtotal: number,
  deliveryFee: number
) {
  const order = await Order.create({
    customerId,
    restaurantId,
    type: "DELIVERY",
    status: "READY",
    items: [{ itemName: name, unitPrice: subtotal, quantity: 1 }],
    subtotal,
    deliveryFee,
    paymentMethod: PAYMENT_METHOD.COD,
    paymentStatus: PAYMENT_STATUS.UNPAID
  });
  const delivery = await Delivery.create({
    orderId: order._id,
    restaurantId,
    customerId,
    assignedRiderId: riderId,
    deliveryStatus: DELIVERY_STATUS.OUT_FOR_DELIVERY,
    assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
    isActive: true,
    acceptedAt: new Date(),
    startedAt: new Date(),
    pickedUpAt: new Date()
  });
  await confirmCodCollection(riderUserId, delivery.id, { collectedAmount: subtotal + deliveryFee });
  await completeDelivery(riderUserId, delivery.id);
  return { order, delivery };
}

run().catch((error: unknown) => {
  console.error("Rider cash return integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

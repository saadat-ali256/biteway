import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes, randomUUID } from "node:crypto";
import { DELIVERY_STATUS, ASSIGNMENT_STATUS } from "../constants/deliveryStatus";
import { Delivery } from "../models/Delivery";
import { FinancialLedgerEntry } from "../models/FinancialLedgerEntry";
import { Order } from "../models/Order";
import { PayoutAccount } from "../models/PayoutAccount";
import { Restaurant } from "../models/Restaurant";
import { RiderPayoutRequest } from "../models/RiderPayoutRequest";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { listAdminAllPayouts, updateAdminPayoutLifecycle } from "../services/adminPayoutService";
import { createPayoutAccount } from "../services/payoutAccountService";
import { getRiderPayoutWallet, submitRiderPayoutRequest } from "../services/riderPayoutService";
import { RiderError } from "../utils/riderErrors";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectRiderError(operation: Promise<unknown>, status: number, message: string): Promise<void> {
  try {
    await operation;
  } catch (error) {
    if (error instanceof RiderError && error.status === status) return;
    throw error;
  }
  throw new Error(message);
}

async function createRider(suffix: string) {
  const user = await User.create({
    name: "Payout Test Rider",
    email: `rider-payout-${suffix}@example.test`,
    role: "RIDER",
    status: "ACTIVE",
    emailVerified: true
  });
  const document = (kind: "PROFILE_PHOTO" | "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION") => ({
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
    phone: "+15550002222",
    status: "APPROVED",
    availabilityStatus: "BUSY",
    profilePhoto: document("PROFILE_PHOTO"),
    cnicFront: document("CNIC_FRONT"),
    cnicBack: document("CNIC_BACK"),
    drivingLicenseImage: document("LICENSE"),
    vehicleRegistrationDocument: document("VEHICLE_REGISTRATION"),
    licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
  });
  return { user, profile };
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Rider payout tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Rider payout tests require local MongoDB.");
  }

  process.env.PAYOUT_ENCRYPTION_KEY = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_rider_payout_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  await mongoose.connect(uri, { dbName });
  try {
    await Promise.all([
      Delivery.init(),
      FinancialLedgerEntry.init(),
      Order.init(),
      PayoutAccount.init(),
      Restaurant.init(),
      RiderPayoutRequest.init(),
      RiderProfile.init(),
      User.init()
    ]);

    const suffix = randomBytes(5).toString("hex");
    const [admin, customer, owner] = await Promise.all([
      User.create({
        name: "Payout Test Admin",
        email: `admin-payout-${suffix}@example.test`,
        role: "SUPER_ADMIN",
        status: "ACTIVE",
        emailVerified: true
      }),
      User.create({
        name: "Payout Test Customer",
        email: `customer-payout-${suffix}@example.test`,
        role: "CUSTOMER",
        status: "ACTIVE",
        emailVerified: true
      }),
      User.create({
        name: "Payout Test Restaurant Owner",
        email: `owner-payout-${suffix}@example.test`,
        role: "RESTAURANT_OWNER",
        status: "ACTIVE",
        emailVerified: true
      })
    ]);
    const [{ user: riderUser, profile: rider }, { user: otherRiderUser }] = await Promise.all([
      createRider(suffix),
      createRider(`${suffix}-other`)
    ]);
    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: "Rider Payout Test Kitchen",
      address: "1 Payout Test Lane",
      status: "ACTIVE"
    });
    const order = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "DELIVERY",
      status: "DELIVERED",
      items: [{ itemName: "Payout test meal", unitPrice: 5000, quantity: 1 }],
      subtotal: 5000,
      deliveryFee: 2500,
      paymentMethod: "STRIPE"
    });
    await Delivery.create({
      orderId: order._id,
      restaurantId: restaurant._id,
      customerId: customer._id,
      assignedRiderId: rider._id,
      deliveryStatus: DELIVERY_STATUS.DELIVERED,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      deliveredAt: new Date(),
      isActive: true
    });

    const before = await getRiderPayoutWallet(riderUser.id);
    assert(before.wallet.totalEarningsCents === 2500, "Rider wallet did not include the delivered order's delivery fee.");
    assert(before.wallet.availableBalanceCents === 2500, "Rider's available earnings balance was incorrect.");

    const account = await createPayoutAccount(riderUser.id, "RIDER", {
      methodType: "BANK_IBAN",
      accountType: "CURRENT",
      accountHolderName: rider.name,
      bankName: "Test Bank",
      accountNumber: "PK00TEST12345678"
    });
    const requestId = randomUUID();
    const payout = await submitRiderPayoutRequest(riderUser.id, {
      amountCents: 1000,
      payoutAccountId: account.id,
      requestId
    });
    assert(payout.status === "PENDING", "Rider cashout request did not enter PENDING.");
    assert(payout.payoutAccountId === account.id, "Cashout request was not linked to the rider's selected payout account.");
    assert(
      payout.payoutAccountSnapshot?.accountHolderName === rider.name &&
        payout.payoutAccountSnapshot.maskedAccountNumber === account.maskedAccountNumber,
      "Cashout request did not preserve the selected rider account snapshot."
    );
    assert(payout.transferMode === "MANUAL", "Cashout request was incorrectly marked as an automatic transfer.");
    await expectRiderError(
      submitRiderPayoutRequest(otherRiderUser.id, {
        amountCents: 1000,
        payoutAccountId: account.id,
        requestId: randomUUID()
      }),
      404,
      "A different rider used this rider's payout account."
    );

    const reserved = await getRiderPayoutWallet(riderUser.id);
    assert(reserved.wallet.pendingBalanceCents === 1000, "Cashout request did not reserve the requested amount.");
    assert(reserved.wallet.availableBalanceCents === 1500, "Cashout request reserved an incorrect amount.");

    await updateAdminPayoutLifecycle(admin.id, "RIDER", payout.id, "APPROVE", { reason: "Test approval" });
    await updateAdminPayoutLifecycle(admin.id, "RIDER", payout.id, "PROCESS", { reason: "Test manual transfer" });
    await expectRiderError(
      updateAdminPayoutLifecycle(admin.id, "RIDER", payout.id, "MARK_PAID", {}),
      400,
      "Payout was marked paid without an actual transfer reference."
    );
    const paid = await updateAdminPayoutLifecycle(admin.id, "RIDER", payout.id, "MARK_PAID", {
      transactionReference: `test-ref-${suffix}`,
      reason: "Test transfer confirmation"
    });
    assert(paid.status === "PAID", "Payout did not become PAID after manual transfer confirmation.");

    const after = await getRiderPayoutWallet(riderUser.id);
    assert(after.wallet.totalPaidCents === 1000, "Paid amount was not reflected in the rider's wallet.");
    assert(after.wallet.availableBalanceCents === 1500, "Paid cashout incorrectly changed the rider's remaining earnings.");
    assert(after.requests.some((request) =>
      request.id === payout.id &&
      request.status === "PAID" &&
      request.payoutAccountSnapshot?.maskedAccountNumber === account.maskedAccountNumber
    ), "Rider payout history did not show the paid cashout and its destination account.");
    assert(after.ledgerEntries.some((entry) =>
      entry.entryType === "PAYOUT_PAID" &&
      entry.amountCents === -1000 &&
      entry.referenceId === `test-ref-${suffix}`
    ), "Rider wallet ledger did not record the payout amount and transfer reference.");
    const paidLedger = await FinancialLedgerEntry.findOne({ payoutRequestId: payout.id, entryType: "PAYOUT_PAID" }).lean();
    assert(
      paidLedger?.recipientUserId?.toString() === riderUser.id &&
        paidLedger.riderId?.toString() === rider.id &&
        paidLedger.amountCents === -1000,
      "Paid payout ledger entry was not attributed to the earning rider."
    );

    const paginationRequests = Array.from({ length: 201 }, (_, index) => ({
      riderId: rider._id,
      riderUserId: riderUser._id,
      amountCents: 1,
      currency: "USD" as const,
      status: "FAILED" as const,
      idempotencyKey: `pagination-test-${suffix}-${index}`,
      note: "Pagination boundary test",
      requestedAt: new Date(Date.now() - (201 - index) * 1000)
    }));
    const insertedRequests = await RiderPayoutRequest.insertMany(paginationRequests);
    const finalPayoutPage = await listAdminAllPayouts(admin.id, { status: "ALL", page: 3, limit: 100 });
    assert(finalPayoutPage.pagination.total === 202, "Admin payout pagination did not count requests beyond the old 200-record cap.");
    assert(
      finalPayoutPage.requests.some((request) => request.id === insertedRequests[0]._id.toString()),
      "Admin payout pagination omitted the oldest payout beyond the previous source cap."
    );

    const { user: concurrentUser, profile: concurrentRider } = await createRider(`${suffix}-concurrent`);
    const concurrentOrder = await Order.create({
      customerId: customer._id,
      restaurantId: (await Restaurant.findOne().lean())!._id,
      type: "DELIVERY",
      status: "DELIVERED",
      items: [{ itemName: "Concurrent Ride Order", unitPrice: 1200, quantity: 1 }],
      subtotal: 1200,
      deliveryFee: 1500,
      paymentMethod: "STRIPE",
      paymentStatus: "PAID"
    });
    await Delivery.create({
      orderId: concurrentOrder._id,
      restaurantId: concurrentOrder.restaurantId,
      customerId: customer._id,
      assignedRiderId: concurrentRider._id,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      deliveryStatus: DELIVERY_STATUS.DELIVERED,
      deliveredAt: new Date()
    });
    const concurrentAccount = await createPayoutAccount(concurrentUser.id, "RIDER", {
      methodType: "BANK_IBAN",
      accountType: "CURRENT",
      accountHolderName: concurrentRider.name,
      bankName: "Test Bank",
      accountNumber: "PK00CONC12345678"
    });
    const concurrentResults = await Promise.allSettled([
      submitRiderPayoutRequest(concurrentUser.id, {
        amountCents: 1000,
        payoutAccountId: concurrentAccount.id,
        requestId: randomUUID()
      }),
      submitRiderPayoutRequest(concurrentUser.id, {
        amountCents: 1000,
        payoutAccountId: concurrentAccount.id,
        requestId: randomUUID()
      })
    ]);
    const fulfilledCount = concurrentResults.filter((r) => r.status === "fulfilled").length;
    assert(fulfilledCount === 1, `Concurrent cashouts overdrew balance (succeeded=${fulfilledCount}).`);

    console.log("Rider payout checks passed: delivery earnings, rider-owned account binding, balance reservation, concurrent cashout serialization, manual paid confirmation, rider wallet/ledger attribution, and cross-rider account isolation. External bank/wallet credit is not simulated.");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Rider payout checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

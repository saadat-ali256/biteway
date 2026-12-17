import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { CommissionLedger } from "../models/CommissionLedger";
import { Restaurant } from "../models/Restaurant";
import { RestaurantPayoutRequest } from "../models/RestaurantPayoutRequest";
import { RestaurantPayoutSettlement } from "../models/RestaurantPayoutSettlement";
import { User } from "../models/User";
import {
  approveRestaurantPayoutRequest,
  getRestaurantPayoutData,
  rejectRestaurantPayoutRequest,
  submitRestaurantPayoutRequest
} from "../services/restaurantPayoutService";
import { RiderError } from "../utils/riderErrors";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(operation: Promise<unknown>, message: string): Promise<void> {
  try {
    await operation;
  } catch {
    return;
  }
  throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Restaurant payout tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Restaurant payout tests require local MongoDB.");

  const dbName = `food_delivery_restaurant_payout_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  await mongoose.connect(uri, { dbName });
  try {
    await Promise.all([
      CommissionLedger.init(),
      RestaurantPayoutRequest.init(),
      RestaurantPayoutSettlement.init()
    ]);
    const suffix = randomBytes(5).toString("hex");
    const [owner, otherOwner, admin] = await Promise.all([
      User.create({ name: "Payout Owner", email: `payout-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Other Payout Owner", email: `payout-other-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Payout Admin", email: `payout-admin-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true })
    ]);
    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: "Payout Test Kitchen",
      address: "1 Payout Lane",
      status: "APPROVED",
      commissionRate: 5
    });
    await Restaurant.create({
      ownerId: otherOwner._id,
      name: "Other Payout Kitchen",
      address: "2 Payout Lane",
      status: "APPROVED",
      commissionRate: 5
    });

    await CommissionLedger.create({
      orderId: new mongoose.Types.ObjectId(),
      restaurantId: restaurant._id,
      orderReference: "ABCDEF12",
      eventType: "ACCRUAL",
      eligibleSubtotalCents: 10000,
      commissionRatePercent: 5,
      commissionCents: 500,
      refundAmountCents: 0,
      paymentMethod: "STRIPE",
      occurredAt: new Date(),
      actorId: owner._id,
      actorRole: "RESTAURANT_OWNER",
      idempotencyKey: `payout-test-accrual-${suffix}`,
      providerReference: `pi_test_${suffix}`
    });

    const balanceBefore = await getRestaurantPayoutData(owner.id);
    assert(balanceBefore.balance.grossPayableCents === 9500, "Gross restaurant payable balance was incorrect.");
    assert(balanceBefore.balance.availableCents === 9500, "Initial available payout balance was incorrect.");

    const first = await submitRestaurantPayoutRequest(owner.id, {
      amountCents: 4000,
      note: "Monthly bank payout",
      requestId: `payout-request-${suffix}-1`
    });
    assert(first.status === "PENDING", "Payout request did not become pending.");
    const duplicate = await submitRestaurantPayoutRequest(owner.id, {
      amountCents: 4000,
      note: "Monthly bank payout",
      requestId: `payout-request-${suffix}-1`
    });
    assert(duplicate.id === first.id, "Duplicate payout request did not return the existing request.");
    const conflictingRetries = await Promise.allSettled([
      submitRestaurantPayoutRequest(owner.id, {
        amountCents: 1000,
        note: "Concurrent idempotency retry",
        requestId: `payout-request-${suffix}-conflict`
      }),
      submitRestaurantPayoutRequest(owner.id, {
        amountCents: 2000,
        note: "Concurrent idempotency retry",
        requestId: `payout-request-${suffix}-conflict`
      })
    ]);
    assert(conflictingRetries.filter((result) => result.status === "fulfilled").length === 1,
      "Concurrent mismatched idempotency retries did not create exactly one payout request.");
    const conflict = conflictingRetries.find((result) => result.status === "rejected");
    assert(conflict?.status === "rejected" && conflict.reason instanceof RiderError &&
      conflict.reason.status === 409 && conflict.reason.code === "IDEMPOTENCY_CONFLICT",
    "Concurrent mismatched idempotency retry did not return an idempotency conflict.");
    const conflictingRequest = await RestaurantPayoutRequest.findOne({
      idempotencyKey: `restaurant-payout-${restaurant.id}-payout-request-${suffix}-conflict`
    }).lean();
    assert(conflictingRequest, "Concurrent idempotency retry did not persist its single request.");
    await rejectRestaurantPayoutRequest(admin.id, conflictingRequest._id.toString(), {
      reason: "Release concurrent idempotency test reservation."
    });

    await expectReject(
      submitRestaurantPayoutRequest(owner.id, {
        amountCents: 6000,
        note: "Exceeds available",
        requestId: `payout-request-${suffix}-2`
      }),
      "Payout request exceeding available balance was accepted."
    );

    const simultaneous = await Promise.allSettled([
      submitRestaurantPayoutRequest(owner.id, {
        amountCents: 3000,
        note: "Concurrent request one",
        requestId: `payout-request-${suffix}-concurrent-1`
      }),
      submitRestaurantPayoutRequest(owner.id, {
        amountCents: 3000,
        note: "Concurrent request two",
        requestId: `payout-request-${suffix}-concurrent-2`
      })
    ]);
    const concurrentSuccessCount = simultaneous.filter((result) => result.status === "fulfilled").length;
    assert(concurrentSuccessCount === 1, `Concurrent payout requests should reserve funds exactly once (successful=${concurrentSuccessCount}).`);

    const otherOwnerData = await getRestaurantPayoutData(otherOwner.id);
    assert(otherOwnerData.restaurant.id !== restaurant.id, "Different owner accessed the payout restaurant.");
    assert(otherOwnerData.balance.availableCents === 0, "Other restaurant unexpectedly inherited payout balance.");
    assert(otherOwnerData.requests.every((request) => request.restaurantId !== restaurant.id), "Different owner received another restaurant's payout history.");

    const balanceBeforeApproval = await getRestaurantPayoutData(owner.id);
    const approvalAttempts = await Promise.allSettled([
      approveRestaurantPayoutRequest(admin.id, first.id, {
        confirmed: true,
        payoutReference: `manual-ref-${suffix}-a`,
        payoutMethod: "BANK_TRANSFER",
        paidAt: new Date().toISOString(),
        reason: "Concurrent local approval attempt A; no transfer made."
      }),
      approveRestaurantPayoutRequest(admin.id, first.id, {
        confirmed: true,
        payoutReference: `manual-ref-${suffix}-b`,
        payoutMethod: "BANK_TRANSFER",
        paidAt: new Date().toISOString(),
        reason: "Concurrent local approval attempt B; no transfer made."
      })
    ]);
    assert(approvalAttempts.filter((result) => result.status === "fulfilled").length === 1,
      "Concurrent approvals did not produce exactly one successful settlement.");
    const approvalConflict = approvalAttempts.find((result) => result.status === "rejected");
    assert(approvalConflict?.status === "rejected" && approvalConflict.reason instanceof RiderError &&
      approvalConflict.reason.status === 409,
    "Concurrent duplicate approval was not rejected as a conflict.");
    const approval = approvalAttempts.find((result) => result.status === "fulfilled");
    assert(approval?.status === "fulfilled", "No payout approval succeeded.");
    const approved = approval.value;
    assert(approved.request.status === "APPROVED", "Payout request was not approved.");
    assert(await RestaurantPayoutSettlement.countDocuments({ payoutRequestId: first.id }) === 1, "Approval did not create exactly one settlement.");
    const settlement = await RestaurantPayoutSettlement.findOne({ payoutRequestId: first.id }).lean();
    assert(settlement !== null, "Approval settlement record was missing.");
    assert(settlement.amountCents === first.amountCents && settlement.payoutReference === approved.settlement.payoutReference,
      "Settlement amount or reference did not match the approved request.");

    await expectReject(
      approveRestaurantPayoutRequest(admin.id, first.id, {
        confirmed: true,
        payoutReference: `manual-ref-duplicate-${suffix}`,
        payoutMethod: "BANK_TRANSFER",
        paidAt: new Date().toISOString(),
        reason: "Duplicate approval attempt."
      }),
      "Duplicate payout approval was accepted."
    );

    const afterApproval = await getRestaurantPayoutData(owner.id);
    assert(afterApproval.balance.settledCents === 4000, "Approved payout did not deduct exactly 4000 cents.");
    assert(afterApproval.balance.pendingCents === balanceBeforeApproval.balance.pendingCents - first.amountCents,
      "Approval did not release its pending reservation exactly once.");
    assert(afterApproval.balance.availableCents === balanceBeforeApproval.balance.availableCents,
      "Approval changed available funds beyond converting the reservation into a settlement.");
    assert(afterApproval.requests.some((request) =>
      request.id === first.id && request.status === "APPROVED" && request.payoutReference === approved.settlement.payoutReference
    ), "Restaurant payout history did not expose the approved status and reference.");
    assert(await RestaurantPayoutSettlement.countDocuments({ payoutRequestId: first.id }) === 1,
      "Duplicate approval retry created an additional settlement.");

    const rejectable = await submitRestaurantPayoutRequest(owner.id, {
      amountCents: 1000,
      note: "Rejected payout test",
      requestId: `payout-request-${suffix}-3`
    });
    const rejected = await rejectRestaurantPayoutRequest(admin.id, rejectable.id, {
      reason: "Insufficient supporting bank documentation."
    });
    assert(rejected.status === "REJECTED", "Payout request was not rejected.");
    assert(await RestaurantPayoutSettlement.countDocuments({ payoutRequestId: rejectable.id }) === 0, "Rejected payout created a settlement.");
    const afterRejection = await getRestaurantPayoutData(owner.id);
    assert(afterRejection.balance.availableCents === 2500, "Rejected payout incorrectly changed the available balance.");

    await CommissionLedger.create({
      orderId: new mongoose.Types.ObjectId(),
      restaurantId: restaurant._id,
      orderReference: "1234ABCD",
      eventType: "REFUND_REVERSAL",
      eligibleSubtotalCents: 1000,
      commissionRatePercent: 5,
      commissionCents: 50,
      refundAmountCents: 1000,
      paymentMethod: "STRIPE",
      occurredAt: new Date(),
      actorId: admin._id,
      actorRole: "SUPER_ADMIN",
      idempotencyKey: `payout-test-refund-${suffix}`,
      providerReference: `re_test_${suffix}`
    });
    const afterRefund = await getRestaurantPayoutData(owner.id);
    assert(afterRefund.balance.availableCents === 1550, "Refund adjustment did not reduce the available payout balance.");

    await expectReject(
      approveRestaurantPayoutRequest(admin.id, rejectable.id, {
        confirmed: true,
        payoutReference: `manual-ref-rejected-${suffix}`,
        payoutMethod: "BANK_TRANSFER",
        paidAt: new Date().toISOString(),
        reason: "Attempting to approve a rejected request."
      }),
      "Rejected payout was approved."
    );

    const insufficientRequest = await RestaurantPayoutRequest.create({
      restaurantId: restaurant._id,
      ownerUserId: owner._id,
      amountCents: 5000,
      currency: "USD",
      status: "PENDING",
      idempotencyKey: `payout-test-insufficient-${suffix}`,
      note: "Insufficient balance approval test",
      requestedAt: new Date(),
      history: [{
        status: "PENDING",
        actorId: owner._id,
        actorRole: "RESTAURANT_OWNER",
        at: new Date(),
        reason: "Insufficient balance approval test"
      }]
    });
    await expectReject(
      approveRestaurantPayoutRequest(admin.id, insufficientRequest.id, {
        confirmed: true,
        payoutReference: `manual-ref-insufficient-${suffix}`,
        payoutMethod: "BANK_TRANSFER",
        paidAt: new Date().toISOString(),
        reason: "Approval should be blocked by insufficient available balance."
      }),
      "Payout approval with insufficient balance was accepted."
    );

    const adminData = await import("../services/restaurantPayoutService");
    await expectReject(
      adminData.getAdminRestaurantPayoutData(owner.id),
      "Restaurant owner accessed Super Admin payout listing."
    );
    const adminRequests = await adminData.getAdminRestaurantPayoutData(admin.id);
    assert(adminRequests.requests.some((entry) => entry.id === first.id && entry.status === "APPROVED"), "Super Admin could not inspect approved payout.");
    assert(adminRequests.requests.some((entry) => entry.id === rejectable.id && entry.status === "REJECTED"), "Super Admin could not inspect rejected payout.");
    const ownerPageOne = await getRestaurantPayoutData(owner.id, { page: "1", limit: "2" });
    const ownerPageTwo = await getRestaurantPayoutData(owner.id, { page: "2", limit: "2" });
    const ownerPageThree = await getRestaurantPayoutData(owner.id, { page: "3", limit: "2" });
    assert(ownerPageOne.requests.length === 2 && ownerPageTwo.requests.length === 2 &&
      ownerPageThree.requests.length > 0 && ownerPageThree.requests.length <= 2,
    "Restaurant payout history page sizes were incorrect.");
    assert(ownerPageOne.pagination.total >= 5 && ownerPageOne.pagination.hasNextPage &&
      !ownerPageOne.pagination.hasPreviousPage && ownerPageTwo.pagination.hasPreviousPage &&
      !ownerPageThree.pagination.hasNextPage,
    "Restaurant payout history pagination metadata was incorrect.");
    const ownerPageIds = [...ownerPageOne.requests, ...ownerPageTwo.requests, ...ownerPageThree.requests].map((request) => request.id);
    assert(new Set(ownerPageIds).size === ownerPageOne.pagination.total,
      "Restaurant payout history pages contained duplicate or missing requests.");
    const ownerPageRows = [...ownerPageOne.requests, ...ownerPageTwo.requests, ...ownerPageThree.requests];
    assert(ownerPageRows.every((request, index) => {
      if (index === 0) return true;
      const previous = ownerPageRows[index - 1];
      const previousTime = new Date(previous.requestedAt).getTime();
      const currentTime = new Date(request.requestedAt).getTime();
      return previousTime > currentTime || previousTime === currentTime && previous.id > request.id;
    }), "Restaurant payout pages did not preserve requestedAt and ID descending order.");
    await expectReject(
      getRestaurantPayoutData(owner.id, { page: "0" }),
      "Invalid payout history page was accepted."
    );
    await expectReject(
      getRestaurantPayoutData(owner.id, { limit: "101" }),
      "Payout history limit above the server maximum was accepted."
    );
    const adminPageOne = await adminData.getAdminRestaurantPayoutData(admin.id, { page: "1", limit: "2" });
    const adminPageTwo = await adminData.getAdminRestaurantPayoutData(admin.id, { page: "2", limit: "2" });
    assert(adminPageOne.requests.length === 2 && adminPageTwo.requests.length === 2 &&
      adminPageOne.pagination.total === adminPageTwo.pagination.total &&
      adminPageTwo.pagination.hasPreviousPage,
    "Super Admin payout pagination did not preserve page size and metadata.");
    assert(new Set([...adminPageOne.requests, ...adminPageTwo.requests].map((request) => request.id)).size === 4,
      "Super Admin payout pages contained duplicate requests.");
    await expectReject(
      adminData.getAdminRestaurantPayoutData(admin.id, { limit: "101" }),
      "Super Admin payout list accepted a limit above the server maximum."
    );

    console.log("Restaurant payout checks passed: payable/available balance, pending reservation, duplicate protection, overspend prevention, approval/rejection, settlement idempotency, refund adjustment, owner isolation, and Super Admin audit.");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Restaurant payout checks failed.");
  process.exitCode = 1;
});

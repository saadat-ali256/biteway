import mongoose from "mongoose";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { FinancialLedgerEntry } from "../models/FinancialLedgerEntry";
import { Restaurant } from "../models/Restaurant";
import { RestaurantPayoutRequest } from "../models/RestaurantPayoutRequest";
import { RestaurantPayoutSettlement } from "../models/RestaurantPayoutSettlement";
import { RiderPayoutRequest } from "../models/RiderPayoutRequest";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import { getPayoutProviderCapabilities } from "./payoutProviderService";
import { getPayoutSummaryForRestaurant } from "./restaurantPayoutService";
import { computeRiderWalletSummary } from "./riderPayoutService";

async function requireSuperAdmin(adminId: string) {
  if (!mongoose.Types.ObjectId.isValid(adminId)) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  const user = await User.findById(adminId).select("role status emailVerified").lean();
  if (!user || user.role !== "SUPER_ADMIN" || user.status !== "ACTIVE" || !user.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified Super Admin account is required.");
  }
  return user;
}

function parseReason(value: unknown, field = "reason"): string {
  if (typeof value !== "string" || value.trim().length < 5 || value.trim().length > 1000) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must contain 5–1000 characters.`, [field]);
  }
  return value.trim();
}

export async function listAdminAllPayouts(adminId: string, query: Record<string, unknown> = {}) {
  await requireSuperAdmin(adminId);
  const recipientFilter = typeof query.recipientType === "string" ? query.recipientType.toUpperCase() : "ALL";
  const statusFilter = typeof query.status === "string" && query.status.trim()
    ? query.status.trim().toUpperCase()
    : "ALL";
  const requestedPage = Number(query.page ?? 1);
  if (!Number.isInteger(requestedPage) || requestedPage < 1 || requestedPage > 10000) {
    throw new RiderError(400, "VALIDATION_ERROR", "page must be an integer between 1 and 10000.", ["page"]);
  }
  const page = requestedPage;
  const limit = Math.min(100, Math.max(1, Number(query.limit ?? 30) || 30));

  const allowedStatuses = ["PENDING", "APPROVED", "PROCESSING", "PAID", "REJECTED", "FAILED"] as const;
  type AllowedStatus = (typeof allowedStatuses)[number];
  const validStatus = allowedStatuses.includes(statusFilter as AllowedStatus) ? (statusFilter as AllowedStatus) : undefined;
  const statusQuery = validStatus ? { status: validStatus } : {};

  const [restaurantTotal, riderTotal] = await Promise.all([
    recipientFilter === "RIDER" ? Promise.resolve(0) : RestaurantPayoutRequest.countDocuments(statusQuery),
    recipientFilter === "RESTAURANT" ? Promise.resolve(0) : RiderPayoutRequest.countDocuments(statusQuery)
  ]);

  const total = restaurantTotal + riderTotal;
  const start = (page - 1) * limit;
  const end = page * limit;
  const [restaurantReqs, riderReqs] = start >= total
    ? [[], []]
    : await Promise.all([
      recipientFilter === "RIDER"
        ? Promise.resolve([])
        : RestaurantPayoutRequest.find(statusQuery).sort({ requestedAt: -1, _id: -1 }).limit(end).lean(),
      recipientFilter === "RESTAURANT"
        ? Promise.resolve([])
        : RiderPayoutRequest.find(statusQuery).sort({ requestedAt: -1, _id: -1 }).limit(end).lean()
    ]);

  const combined = [
    ...restaurantReqs.map((request: any) => ({ recipientType: "RESTAURANT" as const, request })),
    ...riderReqs.map((request: any) => ({ recipientType: "RIDER" as const, request }))
  ].sort((a, b) => {
    const timeDifference = new Date(b.request.requestedAt).getTime() - new Date(a.request.requestedAt).getTime();
    return timeDifference || b.request._id.toString().localeCompare(a.request._id.toString());
  });
  const paged = combined.slice(start, end);

  const restaurantIds = [...new Set(paged
    .filter((item) => item.recipientType === "RESTAURANT")
    .map((item) => item.request.restaurantId.toString()))];
  const riderIds = [...new Set(paged
    .filter((item) => item.recipientType === "RIDER")
    .map((item) => item.request.riderId.toString()))];

  const ownerUserIds = [...new Set(paged
    .filter((item) => item.recipientType === "RESTAURANT")
    .map((item) => item.request.ownerUserId.toString()))];
  const riderUserIds = [...new Set(paged
    .filter((item) => item.recipientType === "RIDER")
    .map((item) => item.request.riderUserId.toString()))];

  const [restaurants, riders, recipientUsers] = await Promise.all([
    restaurantIds.length ? Restaurant.find({ _id: { $in: restaurantIds } }).select("_id name ownerId status").lean() : [],
    riderIds.length ? RiderProfile.find({ _id: { $in: riderIds } }).select("_id name email phone userId status availabilityStatus").lean() : [],
    ownerUserIds.length + riderUserIds.length
      ? User.find({ _id: { $in: [...ownerUserIds, ...riderUserIds] } }).select("_id name email status").lean()
      : []
  ]);

  const restaurantById = new Map(restaurants.map((r) => [r._id.toString(), r]));
  const riderById = new Map(riders.map((r) => [r._id.toString(), r]));
  const recipientUserById = new Map(recipientUsers.map((recipient) => [recipient._id.toString(), recipient]));

  const restaurantBalances = new Map<string, Awaited<ReturnType<typeof getPayoutSummaryForRestaurant>>>();
  for (const r of restaurants) {
    restaurantBalances.set(r._id.toString(), await getPayoutSummaryForRestaurant(r._id));
  }

  const riderBalances = new Map<string, Awaited<ReturnType<typeof computeRiderWalletSummary>>>();
  for (const r of riders) {
    riderBalances.set(r._id.toString(), await computeRiderWalletSummary(r.userId.toString(), r._id));
  }

  const normalized = paged.map(({ recipientType, request: req }) => {
    if (recipientType === "RESTAURANT") {
      const rest = restaurantById.get(req.restaurantId.toString());
      const owner = recipientUserById.get(req.ownerUserId.toString());
      const bal = restaurantBalances.get(req.restaurantId.toString());
      return {
        id: req._id.toString(),
        recipientType: "RESTAURANT" as const,
        recipientId: req.restaurantId.toString(),
        recipientName: rest?.name ?? "Restaurant",
        recipientEmail: owner?.email ?? "",
        recipientPhone: null,
        recipientAccountStatus: owner?.status ?? "UNAVAILABLE",
        recipientProfileStatus: rest?.status ?? "UNAVAILABLE",
        recipientAvailabilityStatus: null,
        amountCents: req.amountCents,
        currency: req.currency ?? "USD",
        status: req.status,
        note: req.note ?? "",
        payoutAccountSnapshot: req.payoutAccountSnapshot ?? null,
        transferMode: req.transferMode ?? "MANUAL",
        payoutMethod: req.payoutMethod ?? req.payoutAccountSnapshot?.methodType ?? null,
        payoutReference: req.payoutReference ?? null,
        reviewReason: req.reviewReason ?? null,
        failureReason: req.failureReason ?? null,
        requestedAt: req.requestedAt,
        approvedAt: req.approvedAt ?? null,
        processingAt: req.processingAt ?? null,
        paidAt: req.paidAt ?? null,
        reviewedAt: req.reviewedAt ?? null,
        availableBalanceCents: bal?.availableCents ?? 0,
        history: (req.history ?? []).map((h: any) => ({
          status: h.status,
          actorRole: h.actorRole,
          at: h.at,
          reason: h.reason ?? null
        }))
      };
    }

      const rider = riderById.get(req.riderId.toString());
      const riderUser = recipientUserById.get(req.riderUserId.toString());
      const bal = riderBalances.get(req.riderId.toString());
      return {
        id: req._id.toString(),
        recipientType: "RIDER" as const,
        recipientId: req.riderId.toString(),
        recipientName: rider?.name ?? "Rider",
        recipientEmail: rider?.email ?? riderUser?.email ?? "",
        recipientPhone: rider?.phone ?? null,
        recipientAccountStatus: riderUser?.status ?? "UNAVAILABLE",
        recipientProfileStatus: rider?.status ?? "UNAVAILABLE",
        recipientAvailabilityStatus: rider?.availabilityStatus ?? "UNAVAILABLE",
        amountCents: req.amountCents,
        currency: req.currency ?? "USD",
        status: req.status,
        note: req.note ?? "",
        payoutAccountSnapshot: req.payoutAccountSnapshot ?? null,
        transferMode: req.transferMode ?? "MANUAL",
        payoutMethod: req.payoutMethod ?? req.payoutAccountSnapshot?.methodType ?? null,
        payoutReference: req.payoutReference ?? null,
        reviewReason: req.reviewReason ?? null,
        failureReason: req.failureReason ?? null,
        requestedAt: req.requestedAt,
        approvedAt: req.approvedAt ?? null,
        processingAt: req.processingAt ?? null,
        paidAt: req.paidAt ?? null,
        reviewedAt: req.reviewedAt ?? null,
        availableBalanceCents: bal?.availableBalanceCents ?? 0,
        history: (req.history ?? []).map((h: any) => ({
          status: h.status,
          actorRole: h.actorRole,
          at: h.at,
          reason: h.reason ?? null
        }))
      };
  });

  return {
    providerCapabilities: getPayoutProviderCapabilities(),
    requests: normalized,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1
    }
  };
}

export async function updateAdminPayoutLifecycle(
  adminId: string,
  recipientType: "RESTAURANT" | "RIDER",
  payoutId: string,
  action: "APPROVE" | "PROCESS" | "MARK_PAID" | "REJECT" | "MARK_FAILED",
  input: unknown
) {
  await requireSuperAdmin(adminId);
  if (!mongoose.Types.ObjectId.isValid(payoutId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Payout request ID is invalid.", ["payoutId"]);
  }
  const body = (typeof input === "object" && input !== null && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const now = new Date();
  const adminObjectId = new mongoose.Types.ObjectId(adminId);

  const Model = recipientType === "RESTAURANT" ? RestaurantPayoutRequest : RiderPayoutRequest;
  const reqDoc: any = await (Model as any).findById(payoutId).lean();
  if (!reqDoc) throw new RiderError(404, "NOT_FOUND", "Payout request was not found.");

  if (action === "APPROVE") {
    if (reqDoc.status !== "PENDING") {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only PENDING payout requests can be approved.");
    }
    const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : "Approved for payout processing";
    const updated = await (Model as any).findOneAndUpdate(
      { _id: payoutId, status: "PENDING" },
      {
        $set: { status: "APPROVED", approvedBy: adminObjectId, approvedAt: now, reviewedBy: adminObjectId, reviewedAt: now, reviewReason: reason },
        $push: { history: { status: "APPROVED", actorId: adminObjectId, actorRole: "SUPER_ADMIN", at: now, reason } }
      },
      { new: true }
    ).lean();
    if (!updated) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Payout request status changed before approval.");
    }

    await AdminAuditLog.create({
      administratorId: adminObjectId,
      action: `${recipientType}_PAYOUT_APPROVED`,
      entityType: `${recipientType}_PAYOUT_REQUEST`,
      entityId: reqDoc._id.toString(),
      at: now,
      reason,
      metadata: { status: "APPROVED", amountCents: reqDoc.amountCents }
    }).catch(() => undefined);

    return updated;
  }

  if (action === "PROCESS") {
    if (!["PENDING", "APPROVED"].includes(reqDoc.status) || reqDoc.paidAt) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only unpaid PENDING or APPROVED payout requests can move to PROCESSING.");
    }
    const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : "Manual transfer initiated";
    const updated = await (Model as any).findOneAndUpdate(
      { _id: payoutId, status: { $in: ["PENDING", "APPROVED"] }, paidAt: null },
      {
        $set: {
          status: "PROCESSING",
          processingBy: adminObjectId,
          processingAt: now,
          ...(reqDoc.approvedAt ? {} : { approvedBy: adminObjectId, approvedAt: now }),
          transferMode: "MANUAL"
        },
        $push: { history: { status: "PROCESSING", actorId: adminObjectId, actorRole: "SUPER_ADMIN", at: now, reason } }
      },
      { new: true }
    ).lean();
    if (!updated) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Payout request status changed before processing could begin.");
    }

    await AdminAuditLog.create({
      administratorId: adminObjectId,
      action: `${recipientType}_PAYOUT_PROCESSING`,
      entityType: `${recipientType}_PAYOUT_REQUEST`,
      entityId: reqDoc._id.toString(),
      at: now,
      reason,
      metadata: { status: "PROCESSING", transferMode: "MANUAL", amountCents: reqDoc.amountCents }
    }).catch(() => undefined);

    return updated;
  }

  if (action === "MARK_PAID") {
    if (!["APPROVED", "PROCESSING"].includes(reqDoc.status) || reqDoc.paidAt) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Unpaid payout must be APPROVED or PROCESSING before confirming payment completion.");
    }
    const txRef = typeof body.transactionReference === "string" ? body.transactionReference.trim() : "";
    if (txRef.length < 3 || txRef.length > 200) {
      throw new RiderError(400, "VALIDATION_ERROR", "Actual bank/wallet transaction reference (3–200 chars) is required before marking PAID.", ["transactionReference"]);
    }
    const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : "Manual transfer confirmed paid";
    const payoutMethod = reqDoc.payoutAccountSnapshot?.methodType ?? reqDoc.payoutMethod ?? "BANK_TRANSFER";

    const updated = await (Model as any).findOneAndUpdate(
      { _id: payoutId, status: { $in: ["APPROVED", "PROCESSING"] }, paidAt: null },
      {
        $set: {
          status: "PAID",
          payoutReference: txRef,
          payoutMethod,
          transferMode: "MANUAL",
          paidAt: now,
          reviewedBy: adminObjectId,
          reviewedAt: now,
          reviewReason: reason
        },
        $push: { history: { status: "PAID", actorId: adminObjectId, actorRole: "SUPER_ADMIN", at: now, reason: `${reason} (Ref: ${txRef})` } }
      },
      { new: true }
    ).lean();
    if (!updated) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Payout request status changed before payment could be confirmed.");
    }

    if (recipientType === "RESTAURANT") {
      try {
        const existingSettlement = await RestaurantPayoutSettlement.findOne({ payoutRequestId: reqDoc._id }).lean();
        if (!existingSettlement) {
          await RestaurantPayoutSettlement.create({
            payoutRequestId: reqDoc._id,
            restaurantId: reqDoc.restaurantId,
            ownerUserId: reqDoc.ownerUserId,
            amountCents: reqDoc.amountCents,
            currency: "USD",
            payoutReference: txRef,
            payoutMethod,
            paidAt: now,
            approvedBy: adminObjectId,
            reviewReason: reason,
            idempotencyKey: `restaurant-payout-settlement-${reqDoc._id.toString()}`
          });
        }
      } catch (settlementErr) {
        const dupKey = typeof settlementErr === "object" && settlementErr !== null && "code" in settlementErr && settlementErr.code === 11000;
        if (!dupKey) {
          await (Model as any).updateOne(
            { _id: payoutId, status: "PAID" },
            {
              $set: {
                status: reqDoc.status,
                paidAt: null,
                payoutReference: reqDoc.payoutReference ?? null
              }
            }
          ).catch(() => undefined);
          throw settlementErr;
        }
      }
    }

    await FinancialLedgerEntry.create({
      recipientType,
      recipientUserId: recipientType === "RESTAURANT" ? reqDoc.ownerUserId : reqDoc.riderUserId,
      restaurantId: recipientType === "RESTAURANT" ? reqDoc.restaurantId : null,
      riderId: recipientType === "RIDER" ? reqDoc.riderId : null,
      payoutRequestId: reqDoc._id,
      entryType: "PAYOUT_PAID",
      paymentChannel: "PAYOUT",
      amountCents: -reqDoc.amountCents,
      currency: "USD",
      description: `Manual payout completed (${payoutMethod}) Ref: ${txRef}`,
      referenceId: txRef,
      idempotencyKey: `ledger-${recipientType.toLowerCase()}-paid-${reqDoc._id.toString()}`,
      actorId: adminObjectId,
      actorRole: "SUPER_ADMIN",
      occurredAt: now
    }).catch(() => undefined);

    await AdminAuditLog.create({
      administratorId: adminObjectId,
      action: `${recipientType}_PAYOUT_PAID`,
      entityType: `${recipientType}_PAYOUT_REQUEST`,
      entityId: reqDoc._id.toString(),
      at: now,
      reason,
      metadata: { status: "PAID", payoutReference: txRef, transferMode: "MANUAL", amountCents: reqDoc.amountCents }
    }).catch(() => undefined);

    return updated;
  }

  if (action === "REJECT" || action === "MARK_FAILED") {
    if (!["PENDING", "APPROVED", "PROCESSING"].includes(reqDoc.status) || reqDoc.paidAt) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only unpaid PENDING, APPROVED, or PROCESSING payouts can be rejected or marked failed.");
    }
    const reason = parseReason(body.reason, "reason");
    const nextStatus = action === "REJECT" ? "REJECTED" : "FAILED";
    const updated = await (Model as any).findOneAndUpdate(
      { _id: payoutId, status: { $in: ["PENDING", "APPROVED", "PROCESSING"] }, paidAt: null },
      {
        $set: {
          status: nextStatus,
          reviewedBy: adminObjectId,
          reviewedAt: now,
          reviewReason: reason,
          ...(nextStatus === "FAILED" ? { failureReason: reason } : {})
        },
        $push: { history: { status: nextStatus, actorId: adminObjectId, actorRole: "SUPER_ADMIN", at: now, reason } }
      },
      { new: true }
    ).lean();
    if (!updated) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Payout request status changed before update could complete.");
    }

    await FinancialLedgerEntry.create({
      recipientType,
      recipientUserId: recipientType === "RESTAURANT" ? reqDoc.ownerUserId : reqDoc.riderUserId,
      restaurantId: recipientType === "RESTAURANT" ? reqDoc.restaurantId : null,
      riderId: recipientType === "RIDER" ? reqDoc.riderId : null,
      payoutRequestId: reqDoc._id,
      entryType: "PAYOUT_RELEASED",
      paymentChannel: "PAYOUT",
      amountCents: reqDoc.amountCents,
      currency: "USD",
      description: `Payout ${nextStatus.toLowerCase()}: ${reason}`,
      idempotencyKey: `ledger-${recipientType.toLowerCase()}-release-${reqDoc._id.toString()}`,
      actorId: adminObjectId,
      actorRole: "SUPER_ADMIN",
      occurredAt: now
    }).catch(() => undefined);

    await AdminAuditLog.create({
      administratorId: adminObjectId,
      action: `${recipientType}_PAYOUT_${nextStatus}`,
      entityType: `${recipientType}_PAYOUT_REQUEST`,
      entityId: reqDoc._id.toString(),
      at: now,
      reason,
      metadata: { status: nextStatus, amountCents: reqDoc.amountCents }
    }).catch(() => undefined);

    return updated;
  }

  throw new RiderError(400, "VALIDATION_ERROR", "Unsupported payout action.", ["action"]);
}

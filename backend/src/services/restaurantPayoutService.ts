import mongoose from "mongoose";
import { CommissionLedger } from "../models/CommissionLedger";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { FinancialLedgerEntry } from "../models/FinancialLedgerEntry";
import { Order } from "../models/Order";
import { PayoutAccount } from "../models/PayoutAccount";
import { Restaurant } from "../models/Restaurant";
import { RestaurantPayoutRequest } from "../models/RestaurantPayoutRequest";
import { RestaurantPayoutSettlement } from "../models/RestaurantPayoutSettlement";
import { RiderCashReturn } from "../models/RiderCashReturn";
import { User } from "../models/User";
import { RiderError } from "../utils/riderErrors";
import { isValidCents } from "../utils/money";
import { AuthError } from "../utils/authErrors";

export type PayoutStatus = "PENDING" | "APPROVED" | "PROCESSING" | "PAID" | "REJECTED" | "FAILED";
export type PayoutMethod = "BANK_IBAN" | "EASYPAISA" | "JAZZCASH" | "BANK_TRANSFER" | "CHECK" | "CASH" | "OTHER";

const MAX_PAYOUT_PAGE = 100_000;
const MAX_PAYOUT_PAGE_SIZE = 100;

function isStandaloneTransactionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("Transaction numbers are only allowed on a replica set member or mongos") ||
    message.includes("sessions are not supported")
  );
}

const standaloneMutexes = new Map<string, Promise<unknown>>();

async function runWithStandaloneMutex<T>(lockKey: string, work: () => Promise<T>): Promise<T> {
  const previous = standaloneMutexes.get(lockKey) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const tail = previous.then(() => current, () => current);
  standaloneMutexes.set(lockKey, tail);
  await previous.catch(() => undefined);
  try {
    return await work();
  } finally {
    release();
    if (standaloneMutexes.get(lockKey) === tail) {
      standaloneMutexes.delete(lockKey);
    }
  }
}

async function runWithOptionalTransaction<T>(lockKey: string, work: (session: mongoose.ClientSession | undefined) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (error) {
    if (isStandaloneTransactionError(error)) {
      return runWithStandaloneMutex(lockKey, () => work(undefined));
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

interface PayoutPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

function parsePayoutPagination(query: Record<string, unknown> = {}) {
  const unsupported = Object.keys(query).filter((key) => key !== "page" && key !== "limit");
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Query contains unsupported parameters.", unsupported);

  const parseValue = (value: unknown, fallback: number, field: string, maximum: number) => {
    if (value === undefined) return fallback;
    if (typeof value !== "string" || !/^\d+$/.test(value)) {
      throw new RiderError(400, "VALIDATION_ERROR", `${field} must be a positive whole number.`, [field]);
    }
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 1 || number > maximum) {
      throw new RiderError(400, "VALIDATION_ERROR", `${field} must be between 1 and ${maximum}.`, [field]);
    }
    return number;
  };
  const page = parseValue(query.page, 1, "page", MAX_PAYOUT_PAGE);
  const limit = parseValue(query.limit, 20, "limit", MAX_PAYOUT_PAGE_SIZE);
  return {
    page,
    limit,
    skip: (page - 1) * limit,
    result(total: number): PayoutPagination {
      const totalPages = Math.ceil(total / limit);
      return {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1
      };
    }
  };
}

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function parseReason(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length < 5 || value.trim().length > 1000) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must contain 5-1000 characters.`, [field]);
  }
  return value.trim();
}

function positiveCents(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || !isValidCents(value) || value < 1) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be a positive whole number of USD cents.`, [field]);
  }
  return value;
}

async function ownedRestaurant(ownerUserId: string) {
  if (!mongoose.Types.ObjectId.isValid(ownerUserId)) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  const user = await User.findById(ownerUserId).select("role status emailVerified").lean();
  if (!user || !["RESTAURANT_OWNER", "RESTAURANT"].includes(user.role) || user.status !== "ACTIVE" || !user.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified restaurant owner account is required.");
  }
  const restaurant = await Restaurant.findOne({ ownerId: ownerUserId, status: { $in: ["APPROVED", "ACTIVE"] } }).lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  return { user, restaurant };
}

async function activeAdmin(administratorId: string) {
  if (!mongoose.Types.ObjectId.isValid(administratorId)) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  const user = await User.findById(administratorId).select("role status emailVerified").lean();
  if (!user || user.role !== "SUPER_ADMIN" || user.status !== "ACTIVE" || !user.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified Super Admin account is required.");
  }
  return user;
}

export async function getPayoutSummaryForRestaurant(
  restaurantId: mongoose.Types.ObjectId,
  session?: mongoose.ClientSession
) {
  const commissionEntriesQuery = CommissionLedger.find({ restaurantId });
  const settlementsQuery = RestaurantPayoutSettlement.find({ restaurantId });
  const activeRequestsQuery = RestaurantPayoutRequest.find({
    restaurantId,
    status: { $in: ["PENDING", "APPROVED", "PROCESSING"] }
  });
  if (session) {
    commissionEntriesQuery.session(session);
    settlementsQuery.session(session);
    activeRequestsQuery.session(session);
  }
  const [entries, settlements, activeRequests] = await Promise.all([
    commissionEntriesQuery.lean(),
    settlementsQuery.lean(),
    activeRequestsQuery.lean()
  ]);

  const codOrderIds = [...new Set(
    entries.filter((e) => e.paymentMethod === "COD").map((e) => e.orderId.toString())
  )].map((id) => new mongoose.Types.ObjectId(id));

  const [codOrders, confirmedCodReturns] = codOrderIds.length
    ? await Promise.all([
        Order.find({ _id: { $in: codOrderIds } }).select("_id type").session(session ?? null).lean(),
        RiderCashReturn.find({ status: "CONFIRMED", "allocations.orderId": { $in: codOrderIds } })
          .select("allocations.orderId")
          .session(session ?? null)
          .lean()
      ])
    : [[], []];

  const codOrderTypeMap = new Map(codOrders.map((o) => [o._id.toString(), o.type]));
  const confirmedCodOrderSet = new Set<string>();
  for (const ret of confirmedCodReturns) {
    for (const alloc of ret.allocations ?? []) {
      confirmedCodOrderSet.add(alloc.orderId.toString());
    }
  }

  let grossEligibleSubtotalCents = 0;
  let refundedEligibleSubtotalCents = 0;
  let earnedCommissionCents = 0;
  let reversedCommissionCents = 0;
  let onlinePayableCents = 0;
  let codReconciledPayableCents = 0;
  let codExcludedPickupCents = 0;
  let codUnreconciledDeliveryCents = 0;

  for (const entry of entries) {
    const netDelta = entry.eventType === "ACCRUAL"
      ? entry.eligibleSubtotalCents - entry.commissionCents
      : -(entry.eligibleSubtotalCents - entry.commissionCents);

    if (entry.eventType === "ACCRUAL") {
      grossEligibleSubtotalCents += entry.eligibleSubtotalCents;
      earnedCommissionCents += entry.commissionCents;
    } else {
      refundedEligibleSubtotalCents += entry.eligibleSubtotalCents;
      reversedCommissionCents += entry.commissionCents;
    }

    if (entry.paymentMethod === "STRIPE") {
      onlinePayableCents += netDelta;
    } else {
      const orderIdStr = entry.orderId.toString();
      const orderType = codOrderTypeMap.get(orderIdStr);
      if (orderType === "PICKUP") {
        // Restaurant collected cash directly at pickup; do not pay out again
        codExcludedPickupCents += Math.max(0, netDelta);
      } else if (confirmedCodOrderSet.has(orderIdStr)) {
        codReconciledPayableCents += netDelta;
      } else {
        codUnreconciledDeliveryCents += Math.max(0, netDelta);
      }
    }
  }

  const netEligibleSubtotalCents = grossEligibleSubtotalCents - refundedEligibleSubtotalCents;
  const netCommissionCents = earnedCommissionCents - reversedCommissionCents;
  const grossPayableCents = Math.max(0, onlinePayableCents + codReconciledPayableCents);
  const settledCents = settlements.reduce((sum, entry) => sum + entry.amountCents, 0);

  let pendingCents = 0;
  let processingCents = 0;
  for (const req of activeRequests) {
    // Legacy APPROVED requests that already have paidAt / settlement are excluded from pending reservation
    if (req.status === "APPROVED" && req.paidAt) continue;
    if (req.status === "PROCESSING") processingCents += req.amountCents;
    else pendingCents += req.amountCents;
  }

  const rawAvailableCents = grossPayableCents - settledCents - pendingCents - processingCents;
  const availableCents = Number.isSafeInteger(rawAvailableCents) ? Math.max(0, rawAvailableCents) : 0;
  return {
    currency: "USD" as const,
    grossEligibleSubtotalCents,
    refundedEligibleSubtotalCents,
    netEligibleSubtotalCents,
    earnedCommissionCents,
    reversedCommissionCents,
    netCommissionCents,
    grossPayableCents,
    onlinePayableCents: Math.max(0, onlinePayableCents),
    codReconciledPayableCents: Math.max(0, codReconciledPayableCents),
    codExcludedPickupCents,
    codUnreconciledDeliveryCents,
    settledCents,
    pendingCents,
    processingCents,
    availableCents
  };
}

function requestDto(request: any) {
  return {
    id: request._id.toString(),
    restaurantId: request.restaurantId.toString(),
    ownerUserId: request.ownerUserId.toString(),
    amountCents: request.amountCents,
    currency: request.currency,
    status: request.status,
    idempotencyKey: request.idempotencyKey,
    note: request.note ?? "",
    requestedAt: request.requestedAt,
    reviewedBy: request.reviewedBy?.toString() ?? null,
    reviewedAt: request.reviewedAt ?? null,
    reviewReason: request.reviewReason ?? null,
    payoutReference: request.payoutReference ?? null,
    payoutMethod: request.payoutMethod ?? null,
    payoutAccountId: request.payoutAccountId?.toString() ?? null,
    payoutAccountSnapshot: request.payoutAccountSnapshot ?? null,
    transferMode: request.transferMode ?? "MANUAL",
    failureReason: request.failureReason ?? null,
    approvedAt: request.approvedAt ?? null,
    processingAt: request.processingAt ?? null,
    paidAt: request.paidAt ?? null,
    history: (request.history ?? []).map((entry: any) => ({
      status: entry.status,
      actorId: entry.actorId.toString(),
      actorRole: entry.actorRole,
      at: entry.at,
      reason: entry.reason ?? null
    }))
  };
}

export async function getRestaurantPayoutData(ownerUserId: string, query: Record<string, unknown> = {}) {
  const { restaurant } = await ownedRestaurant(ownerUserId);
  const page = parsePayoutPagination(query);
  const filter = { restaurantId: restaurant._id };
  const [balance, requests, total, ledgerEntries] = await Promise.all([
    getPayoutSummaryForRestaurant(restaurant._id),
    RestaurantPayoutRequest.find(filter)
      .sort({ requestedAt: -1, _id: -1 })
      .skip(page.skip)
      .limit(page.limit)
      .lean(),
    RestaurantPayoutRequest.countDocuments(filter),
    FinancialLedgerEntry.find({ recipientType: "RESTAURANT", restaurantId: restaurant._id })
      .sort({ occurredAt: -1 })
      .limit(50)
      .lean()
  ]);
  return {
    restaurant: { id: restaurant._id.toString(), name: restaurant.name },
    balance,
    requests: requests.map(requestDto),
    ledgerEntries: ledgerEntries.map((entry) => ({
      id: entry._id.toString(),
      entryType: entry.entryType,
      paymentChannel: entry.paymentChannel,
      amountCents: entry.amountCents,
      description: entry.description ?? "",
      referenceId: entry.referenceId ?? null,
      occurredAt: entry.occurredAt
    })),
    pagination: page.result(total)
  };
}

export async function submitRestaurantPayoutRequest(ownerUserId: string, input: unknown) {
  const { restaurant, user } = await ownedRestaurant(ownerUserId);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const unsupported = Object.keys(body).filter((key) => !["amountCents", "note", "requestId", "payoutAccountId"].includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  const amountCents = positiveCents(body.amountCents, "amountCents");
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 500) throw new RiderError(400, "VALIDATION_ERROR", "Note must be 500 characters or fewer.", ["note"]);
  if (typeof body.requestId !== "string" || !/^[A-Za-z0-9._-]{8,120}$/.test(body.requestId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "requestId must contain 8-120 letters, numbers, dots, underscores or hyphens.", ["requestId"]);
  }
  let payoutAccount: any = null;
  if (body.payoutAccountId !== undefined) {
    if (typeof body.payoutAccountId !== "string" || !mongoose.Types.ObjectId.isValid(body.payoutAccountId)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Selected payment method is invalid.", ["payoutAccountId"]);
    }
    payoutAccount = await PayoutAccount.findOne({
      _id: body.payoutAccountId,
      ownerUserId: user._id,
      ownerRole: "RESTAURANT_OWNER",
      isActive: true
    }).lean();
    if (!payoutAccount) {
      throw new RiderError(404, "NOT_FOUND", "Selected payment method was not found.");
    }
  }
  const idempotencyKey = `restaurant-payout-${restaurant._id.toString()}-${body.requestId}`;

  try {
    const saved = await runWithOptionalTransaction(restaurant._id.toString(), async (session) => {
      const existing = await RestaurantPayoutRequest.findOne({ idempotencyKey }).session(session ?? null).lean();
      if (existing) {
        if (existing.restaurantId.toString() !== restaurant._id.toString() ||
            existing.amountCents !== amountCents ||
            (existing.note ?? "") !== note) {
          throw new RiderError(409, "IDEMPOTENCY_CONFLICT", "The existing payout request does not match this request.");
        }
        return existing;
      }
      const balance = await getPayoutSummaryForRestaurant(restaurant._id, session);
      if (amountCents > balance.availableCents) {
        throw new RiderError(400, "VALIDATION_ERROR", "Payout amount exceeds the currently available balance.", ["amountCents"]);
      }
      await Restaurant.findOneAndUpdate(
        { _id: restaurant._id },
        { $inc: { payoutLockVersion: 1 } },
        { new: true, ...(session ? { session } : {}) }
      ).lean();
      const now = new Date();
      const created = await RestaurantPayoutRequest.create([{
        restaurantId: restaurant._id,
        ownerUserId: user._id,
        amountCents,
        currency: "USD",
        status: "PENDING",
        idempotencyKey,
        note,
        ...(payoutAccount ? {
          payoutAccountId: payoutAccount._id,
          payoutMethod: payoutAccount.methodType,
          payoutAccountSnapshot: {
            methodType: payoutAccount.methodType,
            accountType: payoutAccount.accountType,
            accountHolderName: payoutAccount.accountHolderName,
            bankName: payoutAccount.bankName ?? "",
            maskedAccountNumber: payoutAccount.maskedAccountNumber
          }
        } : {}),
        transferMode: "MANUAL",
        requestedAt: now,
        history: [{
          status: "PENDING",
          actorId: user._id,
          actorRole: user.role,
          at: now,
          reason: note || null
        }]
      }], session ? { session } : undefined);
      return created[0].toObject();
    });
    return requestDto(saved);
  } catch (error) {
    if (isDuplicateKey(error)) {
      const existing = await RestaurantPayoutRequest.findOne({ idempotencyKey }).lean();
      if (existing) {
        if (existing.restaurantId.toString() !== restaurant._id.toString() ||
            existing.amountCents !== amountCents ||
            (existing.note ?? "") !== note) {
          throw new RiderError(409, "IDEMPOTENCY_CONFLICT", "The existing payout request does not match this request.");
        }
        return requestDto(existing);
      }
    }
    throw error;
  }
}

export async function getAdminRestaurantPayoutData(administratorId: string, query: Record<string, unknown> = {}) {
  await activeAdmin(administratorId);
  const page = parsePayoutPagination(query);
  const [requests, total] = await Promise.all([
    RestaurantPayoutRequest.find()
      .sort({ requestedAt: -1, _id: -1 })
      .skip(page.skip)
      .limit(page.limit)
      .lean(),
    RestaurantPayoutRequest.countDocuments()
  ]);
  const requestRestaurantIds = [...new Set(requests.map((request) => request.restaurantId.toString()))]
    .map((id) => new mongoose.Types.ObjectId(id));
  const restaurants = await Restaurant.find({ _id: { $in: requestRestaurantIds } }).lean();
  const balances = await Promise.all(restaurants.map(async (restaurant) => ({
    restaurantId: restaurant._id.toString(),
    balance: await getPayoutSummaryForRestaurant(restaurant._id)
  })));
  const balanceByRestaurant = new Map(balances.map((entry) => [entry.restaurantId, entry.balance]));
  const restaurantById = new Map(restaurants.map((restaurant) => [restaurant._id.toString(), restaurant]));
  return {
    requests: requests.map((request) => ({
      ...requestDto(request),
      restaurantName: restaurantById.get(request.restaurantId.toString())?.name ?? "Restaurant unavailable",
      balance: balanceByRestaurant.get(request.restaurantId.toString()) ?? null
    })),
    pagination: page.result(total)
  };
}

export async function approveRestaurantPayoutRequest(administratorId: string, requestId: string, input: unknown) {
  await activeAdmin(administratorId);
  if (!mongoose.Types.ObjectId.isValid(requestId)) throw new RiderError(400, "VALIDATION_ERROR", "Payout request ID is invalid.", ["requestId"]);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const unsupported = Object.keys(body).filter((key) => !["confirmed", "payoutReference", "payoutMethod", "paidAt", "reason"].includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  if (body.confirmed !== true) throw new RiderError(400, "VALIDATION_ERROR", "Explicit manual payout confirmation is required.", ["confirmed"]);
  const payoutReference = typeof body.payoutReference === "string" ? body.payoutReference.trim() : "";
  if (payoutReference.length < 3 || payoutReference.length > 200) {
    throw new RiderError(400, "VALIDATION_ERROR", "payoutReference must contain 3-200 characters.", ["payoutReference"]);
  }
  if (!["BANK_TRANSFER", "CHECK", "CASH", "OTHER"].includes(body.payoutMethod as string)) {
    throw new RiderError(400, "VALIDATION_ERROR", "payoutMethod is invalid.", ["payoutMethod"]);
  }
  if (typeof body.paidAt !== "string" || Number.isNaN(Date.parse(body.paidAt))) {
    throw new RiderError(400, "VALIDATION_ERROR", "paidAt must be a valid ISO date.", ["paidAt"]);
  }
  const reason = parseReason(body.reason, "reason");

  const result = await runWithOptionalTransaction(requestId, async (session) => {
    const request = await RestaurantPayoutRequest.findOne({ _id: requestId }).session(session ?? null).lean();
    if (!request) throw new RiderError(404, "NOT_FOUND", "Payout request was not found.");
    if (request.status !== "PENDING") throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This payout request is no longer pending.");

    const existingSettlement = await RestaurantPayoutSettlement.findOne({ payoutRequestId: request._id }).session(session ?? null).lean();
    if (existingSettlement) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This payout request is already settled.");

    await Restaurant.findOneAndUpdate(
      { _id: request.restaurantId },
      { $inc: { payoutLockVersion: 1 } },
      { new: true, ...(session ? { session } : {}) }
    ).lean();

    const balance = await getPayoutSummaryForRestaurant(request.restaurantId, session);
    const otherPending = await RestaurantPayoutRequest.aggregate([
      { $match: { restaurantId: request.restaurantId, status: "PENDING", _id: { $ne: request._id } } },
      { $group: { _id: null, total: { $sum: "$amountCents" } } }
    ]).session(session ?? null);
    const otherPendingCents = otherPending[0]?.total ?? 0;
    if (balance.grossPayableCents - balance.settledCents - otherPendingCents < request.amountCents) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Approval exceeds the restaurant's available balance.");
    }

    const paidAt = new Date(body.paidAt as string);
    const settlement = await RestaurantPayoutSettlement.create([{
      payoutRequestId: request._id,
      restaurantId: request.restaurantId,
      ownerUserId: request.ownerUserId,
      amountCents: request.amountCents,
      currency: "USD",
      payoutReference,
      payoutMethod: body.payoutMethod as "BANK_TRANSFER" | "CHECK" | "CASH" | "OTHER",
      paidAt,
      approvedBy: new mongoose.Types.ObjectId(administratorId),
      reviewReason: reason,
      idempotencyKey: `restaurant-payout-settlement-${request._id.toString()}`
    }], session ? { session } : {});

    const now = new Date();
    const approved = await RestaurantPayoutRequest.findOneAndUpdate(
      { _id: request._id, status: "PENDING" },
      {
        $set: {
          status: "APPROVED",
          reviewedBy: new mongoose.Types.ObjectId(administratorId),
          reviewedAt: now,
          reviewReason: reason,
          payoutReference,
          payoutMethod: body.payoutMethod,
          paidAt
        },
        $push: {
          history: {
            status: "APPROVED",
            actorId: new mongoose.Types.ObjectId(administratorId),
            actorRole: "SUPER_ADMIN",
            at: now,
            reason
          }
        }
      },
      { new: true, ...(session ? { session } : {}) }
    ).lean();
    if (!approved) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Payout request changed during approval.");

    await AdminAuditLog.create([{
      administratorId: new mongoose.Types.ObjectId(administratorId),
      action: "RESTAURANT_PAYOUT_APPROVE",
      entityType: "RESTAURANT_PAYOUT_REQUEST",
      entityId: request._id.toString(),
      at: now,
      reason,
      metadata: {
        restaurantId: request.restaurantId.toString(),
        amountCents: request.amountCents,
        payoutReference,
        payoutMethod: body.payoutMethod,
        paidAt: paidAt.toISOString()
      }
    }], session ? { session } : undefined);
    return { request: approved, settlement: settlement[0].toObject() };
  });
    return {
      request: requestDto(result.request),
      settlement: {
        id: result.settlement._id.toString(),
        payoutRequestId: result.settlement.payoutRequestId.toString(),
        amountCents: result.settlement.amountCents,
        currency: result.settlement.currency,
        payoutReference: result.settlement.payoutReference,
        payoutMethod: result.settlement.payoutMethod,
        paidAt: result.settlement.paidAt
      }
    };
}

export async function rejectRestaurantPayoutRequest(administratorId: string, requestId: string, input: unknown) {
  await activeAdmin(administratorId);
  if (!mongoose.Types.ObjectId.isValid(requestId)) throw new RiderError(400, "VALIDATION_ERROR", "Payout request ID is invalid.", ["requestId"]);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  if (Object.keys(body).some((key) => key !== "reason")) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.");
  }
  const reason = parseReason(body.reason, "reason");
  const rejected = await runWithOptionalTransaction(requestId, async (session) => {
    const pending = await RestaurantPayoutRequest.findOne({ _id: requestId, status: "PENDING" }).session(session ?? null).lean();
    if (!pending) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Payout request is not pending or no longer exists.");
    await Restaurant.findOneAndUpdate(
      { _id: pending.restaurantId },
      { $inc: { payoutLockVersion: 1 } },
      { new: true, ...(session ? { session } : {}) }
    ).lean();
    const now = new Date();
    const updated = await RestaurantPayoutRequest.findOneAndUpdate(
      { _id: requestId, status: "PENDING" },
      {
        $set: {
          status: "REJECTED",
          reviewedBy: new mongoose.Types.ObjectId(administratorId),
          reviewedAt: now,
          reviewReason: reason
        },
        $push: {
          history: {
            status: "REJECTED",
            actorId: new mongoose.Types.ObjectId(administratorId),
            actorRole: "SUPER_ADMIN",
            at: now,
            reason
          }
        }
      },
      { new: true, ...(session ? { session } : {}) }
    ).lean();
    if (!updated) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Payout request is not pending or no longer exists.");
    await AdminAuditLog.create([{
      administratorId: new mongoose.Types.ObjectId(administratorId),
      action: "RESTAURANT_PAYOUT_REJECT",
      entityType: "RESTAURANT_PAYOUT_REQUEST",
      entityId: updated._id.toString(),
      at: now,
      reason,
      metadata: { restaurantId: updated.restaurantId.toString(), amountCents: updated.amountCents }
    }], session ? { session } : undefined);
    return updated;
  });
  return requestDto(rejected);
}

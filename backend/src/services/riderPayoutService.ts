import mongoose from "mongoose";
import { DELIVERY_STATUS } from "../constants/deliveryStatus";
import { Delivery } from "../models/Delivery";
import { FinancialLedgerEntry } from "../models/FinancialLedgerEntry";
import { Order } from "../models/Order";
import { PayoutAccount } from "../models/PayoutAccount";
import { RiderPayoutRequest } from "../models/RiderPayoutRequest";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { AuthError } from "../utils/authErrors";
import { isValidCents } from "../utils/money";
import { RiderError } from "../utils/riderErrors";
import { getRiderCashLedger } from "./riderCashReturnService";

export const MIN_RIDER_CASHOUT_CENTS = 500; // $5.00
export const MAX_RIDER_CASHOUT_CENTS = 500_000; // $5,000.00

function isStandaloneTransactionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("Transaction numbers are only allowed on a replica set member or mongos") ||
    message.includes("sessions are not supported")
  );
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === 11000;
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

async function runWithRiderPayoutLock<T>(
  lockKey: string,
  work: (session: mongoose.ClientSession | undefined) => Promise<T>
): Promise<T> {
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

async function requireApprovedRider(userId: string) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  const user = await User.findById(userId).select("role status emailVerified name email").lean();
  if (!user || user.role !== "RIDER" || user.status !== "ACTIVE" || !user.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified rider account is required.");
  }
  const profile = await RiderProfile.findOne({ userId: user._id }).select("_id name email status").lean();
  if (!profile || profile.status !== "APPROVED") {
    throw new RiderError(403, "FORBIDDEN", "Only approved riders can access earnings wallets and cashouts.");
  }
  return { user, profile };
}

export async function computeRiderWalletSummary(
  userId: string,
  riderId: mongoose.Types.ObjectId,
  session?: mongoose.ClientSession
) {
  const [deliveries, requests, cashLedger] = await Promise.all([
    Delivery.find({ assignedRiderId: riderId, deliveryStatus: DELIVERY_STATUS.DELIVERED })
      .session(session ?? null)
      .select("_id orderId deliveredAt updatedAt")
      .lean(),
    RiderPayoutRequest.find({ riderId }).session(session ?? null).lean(),
    getRiderCashLedger(userId)
  ]);

  const orderIds = deliveries.map((d) => d.orderId);
  const orders = orderIds.length
    ? await Order.find({ _id: { $in: orderIds } }).session(session ?? null).select("_id deliveryFee paymentMethod").lean()
    : [];
  const orderById = new Map(orders.map((o) => [o._id.toString(), o]));

  let totalEarningsCents = 0;
  for (const d of deliveries) {
    const order = orderById.get(d.orderId.toString());
    totalEarningsCents += Math.max(0, Number(order?.deliveryFee ?? 0));
  }

  let pendingBalanceCents = 0;
  let processingCashoutsCents = 0;
  let totalPaidCents = 0;
  for (const req of requests) {
    if (req.status === "PENDING" || req.status === "APPROVED") {
      pendingBalanceCents += req.amountCents;
    } else if (req.status === "PROCESSING") {
      processingCashoutsCents += req.amountCents;
    } else if (req.status === "PAID") {
      totalPaidCents += req.amountCents;
    }
  }

  const unreconciledCodHeldCents = Math.max(0, cashLedger.summary.available ?? 0);
  const rawAvailable =
    totalEarningsCents - totalPaidCents - pendingBalanceCents - processingCashoutsCents - unreconciledCodHeldCents;
  const availableBalanceCents = Number.isSafeInteger(rawAvailable) ? Math.max(0, rawAvailable) : 0;

  return {
    currency: "USD" as const,
    deliveredCount: deliveries.length,
    totalEarningsCents,
    availableBalanceCents,
    pendingBalanceCents,
    processingCashoutsCents,
    totalPaidCents,
    codSummary: {
      totalCollectedCents: cashLedger.summary.totalCollected ?? 0,
      confirmedReturnsCents: cashLedger.summary.confirmedReturns ?? 0,
      pendingReturnsCents: cashLedger.summary.pendingReturns ?? 0,
      unreconciledCodHeldCents
    },
    minCashoutCents: MIN_RIDER_CASHOUT_CENTS,
    maxCashoutCents: MAX_RIDER_CASHOUT_CENTS
  };
}

function serializeRiderPayout(doc: any) {
  return {
    id: doc._id.toString(),
    recipientType: "RIDER" as const,
    riderId: doc.riderId.toString(),
    riderUserId: doc.riderUserId.toString(),
    amountCents: doc.amountCents,
    currency: doc.currency,
    status: doc.status,
    note: doc.note ?? "",
    payoutAccountId: doc.payoutAccountId?.toString() ?? null,
    payoutAccountSnapshot: doc.payoutAccountSnapshot ?? null,
    transferMode: doc.transferMode ?? "MANUAL",
    payoutMethod: doc.payoutMethod ?? null,
    payoutReference: doc.payoutReference ?? null,
    failureReason: doc.failureReason ?? null,
    reviewReason: doc.reviewReason ?? null,
    requestedAt: doc.requestedAt,
    approvedAt: doc.approvedAt ?? null,
    processingAt: doc.processingAt ?? null,
    paidAt: doc.paidAt ?? null,
    reviewedAt: doc.reviewedAt ?? null,
    history: (doc.history ?? []).map((h: any) => ({
      status: h.status,
      actorId: h.actorId.toString(),
      actorRole: h.actorRole,
      at: h.at,
      reason: h.reason ?? null
    }))
  };
}

export async function getRiderPayoutWallet(userId: string, query: Record<string, unknown> = {}) {
  const { profile } = await requireApprovedRider(userId);
  const page = Math.max(1, Number(query.page ?? 1) || 1);
  const limit = Math.min(50, Math.max(1, Number(query.limit ?? 20) || 20));
  const skip = (page - 1) * limit;

  const [wallet, requests, total, ledgerEntries] = await Promise.all([
    computeRiderWalletSummary(userId, profile._id),
    RiderPayoutRequest.find({ riderId: profile._id })
      .sort({ requestedAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    RiderPayoutRequest.countDocuments({ riderId: profile._id }),
    FinancialLedgerEntry.find({ recipientType: "RIDER", riderId: profile._id })
      .sort({ occurredAt: -1 })
      .limit(50)
      .lean()
  ]);

  return {
    rider: { id: profile._id.toString(), name: profile.name, email: profile.email },
    wallet,
    requests: requests.map(serializeRiderPayout),
    ledgerEntries: ledgerEntries.map((entry) => ({
      id: entry._id.toString(),
      entryType: entry.entryType,
      paymentChannel: entry.paymentChannel,
      amountCents: entry.amountCents,
      description: entry.description ?? "",
      referenceId: entry.referenceId ?? null,
      occurredAt: entry.occurredAt
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1
    }
  };
}

export async function submitRiderPayoutRequest(userId: string, input: unknown) {
  const { user, profile } = await requireApprovedRider(userId);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const unsupported = Object.keys(body).filter((k) => !["amountCents", "payoutAccountId", "note", "requestId"].includes(k));
  if (unsupported.length) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  }
  if (typeof body.amountCents !== "number" || !Number.isSafeInteger(body.amountCents) || !isValidCents(body.amountCents)) {
    throw new RiderError(400, "VALIDATION_ERROR", "amountCents must be a positive whole number of USD cents.", ["amountCents"]);
  }
  const amountCents: number = body.amountCents;
  if (amountCents < MIN_RIDER_CASHOUT_CENTS || amountCents > MAX_RIDER_CASHOUT_CENTS) {
    throw new RiderError(
      400,
      "VALIDATION_ERROR",
      `Withdrawal amount must be between $${(MIN_RIDER_CASHOUT_CENTS / 100).toFixed(2)} and $${(MAX_RIDER_CASHOUT_CENTS / 100).toFixed(2)}.`,
      ["amountCents"]
    );
  }
  if (typeof body.payoutAccountId !== "string" || !mongoose.Types.ObjectId.isValid(body.payoutAccountId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Select a valid saved payment method.", ["payoutAccountId"]);
  }
  if (typeof body.requestId !== "string" || !/^[A-Za-z0-9._-]{8,120}$/.test(body.requestId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "requestId must contain 8–120 valid characters.", ["requestId"]);
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 500) {
    throw new RiderError(400, "VALIDATION_ERROR", "Note must be 500 characters or fewer.", ["note"]);
  }

  const account = await PayoutAccount.findOne({
    _id: body.payoutAccountId,
    ownerUserId: user._id,
    ownerRole: "RIDER",
    isActive: true
  }).lean();
  if (!account) {
    throw new RiderError(404, "NOT_FOUND", "Selected payment method was not found.");
  }

  const idempotencyKey = `rider-payout-${profile._id.toString()}-${body.requestId}`;

  try {
    const saved = await runWithRiderPayoutLock(profile._id.toString(), async (session) => {
      const existing = await RiderPayoutRequest.findOne({ idempotencyKey }).session(session ?? null).lean();
      if (existing) {
        if (existing.amountCents !== amountCents || String(existing.payoutAccountId) !== String(account._id)) {
          throw new RiderError(409, "IDEMPOTENCY_CONFLICT", "The existing cashout request does not match this request.");
        }
        return existing;
      }

      const wallet = await computeRiderWalletSummary(userId, profile._id, session);
      if (amountCents > wallet.availableBalanceCents) {
        const codMsg = wallet.codSummary.unreconciledCodHeldCents > 0
          ? ` ($${(wallet.codSummary.unreconciledCodHeldCents / 100).toFixed(2)} unreconciled COD cash held).`
          : ".";
        throw new RiderError(400, "VALIDATION_ERROR", `Requested cashout exceeds your available balance${codMsg}`, ["amountCents"]);
      }

      await RiderProfile.findOneAndUpdate(
        { _id: profile._id },
        { $currentDate: { updatedAt: true } },
        { new: true, ...(session ? { session } : {}) }
      ).lean();

      const now = new Date();
      const [created] = await RiderPayoutRequest.create([{
        riderId: profile._id,
        riderUserId: user._id,
        amountCents,
        currency: "USD",
        status: "PENDING",
        idempotencyKey,
        note,
        payoutAccountId: account._id,
        payoutAccountSnapshot: {
          methodType: account.methodType,
          accountType: account.accountType,
          accountHolderName: account.accountHolderName,
          bankName: account.bankName ?? "",
          maskedAccountNumber: account.maskedAccountNumber
        },
        payoutMethod: account.methodType,
        transferMode: "MANUAL",
        requestedAt: now,
        history: [{
          status: "PENDING",
          actorId: user._id,
          actorRole: "RIDER",
          at: now,
          reason: note || undefined
        }]
      }], session ? { session } : undefined);

      await FinancialLedgerEntry.create([{
        recipientType: "RIDER",
        recipientUserId: user._id,
        riderId: profile._id,
        payoutRequestId: created._id,
        entryType: "PAYOUT_RESERVED",
        paymentChannel: "PAYOUT",
        amountCents: -amountCents,
        currency: "USD",
        description: `Cashout reserved to ${account.methodType} (${account.maskedAccountNumber})`,
        idempotencyKey: `ledger-rider-reserve-${created._id.toString()}`,
        actorId: user._id,
        actorRole: "RIDER",
        occurredAt: now
      }], session ? { session } : undefined).catch(() => undefined);

      return created.toObject();
    });

    return serializeRiderPayout(saved);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const existing = await RiderPayoutRequest.findOne({ idempotencyKey }).lean();
      if (existing) {
        if (existing.amountCents !== amountCents || String(existing.payoutAccountId) !== String(account._id)) {
          throw new RiderError(409, "IDEMPOTENCY_CONFLICT", "The existing cashout request does not match this request.");
        }
        return serializeRiderPayout(existing);
      }
    }
    throw error;
  }
}

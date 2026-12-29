import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderCashReturn } from "../models/RiderCashReturn";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD } from "../constants/payment";
import { RiderError } from "../utils/riderErrors";

const LOCK_TTL_MS = 5 * 60 * 1000;
const ACTIVE_RETURN_STATUSES = ["PENDING", "CONFIRMED"] as const;

type CashAllocation = {
  collectionEventId: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  deliveryId: mongoose.Types.ObjectId | null;
  orderReference: string;
  collectedAmount: number;
  amount: number;
  collectedAt: Date;
};

type SerializedCashReturnAllocation = {
  collectionEventId: string;
  orderId: string;
  deliveryId: string | null;
  orderReference: string;
  collectedAmount: number;
  amount: number;
  collectedAt: Date | string;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rejectUnknownFields(body: Record<string, unknown>, allowed: string[]): void {
  const unsupported = Object.keys(body).filter((key) => !allowed.includes(key));
  if (unsupported.length) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  }
}

function parseSubmission(input: unknown) {
  if (!isObject(input)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  rejectUnknownFields(input, ["amount", "requestId", "note"]);
  if (typeof input.amount !== "number" || !Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new RiderError(400, "VALIDATION_ERROR", "Amount must be a positive whole number of USD cents.", ["amount"]);
  }
  if (typeof input.requestId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "requestId must be a UUID.", ["requestId"]);
  }
  if (input.note !== undefined && (typeof input.note !== "string" || input.note.trim().length > 200)) {
    throw new RiderError(400, "VALIDATION_ERROR", "note must be 200 characters or fewer.", ["note"]);
  }
  return {
    amount: input.amount,
    requestId: input.requestId.toLowerCase(),
    note: typeof input.note === "string" ? input.note.trim() : ""
  };
}

async function getRiderContext(userId: string) {
  const user = await User.findById(userId).select("role status emailVerified name email").lean();
  if (!user || user.role !== "RIDER" || user.status !== "ACTIVE" || user.emailVerified !== true) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified rider account is required.");
  }
  const profile = await RiderProfile.findOne({ userId: user._id }).select("_id name email").lean();
  if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider profile was not found.");
  return { user, profile };
}

async function getAdmin(adminUserId: string) {
  const admin = await User.findById(adminUserId).select("role status emailVerified").lean();
  if (!admin || admin.role !== "SUPER_ADMIN" || admin.status !== "ACTIVE" || admin.emailVerified !== true) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified Super Admin account is required.");
  }
  return admin;
}

async function getRestaurantOwnerContext(ownerUserId: string) {
  const owner = await User.findById(ownerUserId).select("role status emailVerified").lean();
  if (
    !owner ||
    (owner.role !== "RESTAURANT_OWNER" && owner.role !== "RESTAURANT") ||
    owner.status !== "ACTIVE" ||
    owner.emailVerified !== true
  ) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified restaurant account is required.");
  }
  const restaurant = await Restaurant.findOne({ ownerId: owner._id }).select("_id name status").lean();
  if (!restaurant) {
    throw new RiderError(404, "NOT_FOUND", "Restaurant was not found.");
  }
  const orders = await Order.find({ restaurantId: restaurant._id }).select("_id").lean();
  return {
    owner,
    restaurant,
    orderIds: orders.map((order) => order._id)
  };
}

function serializeReturn(record: any) {
  return {
    id: record._id.toString(),
    riderId: record.riderId.toString(),
    riderUserId: record.riderUserId.toString(),
    riderName: record.riderName,
    riderEmail: record.riderEmail,
    amount: record.amount,
    currency: record.currency,
    status: record.status,
    note: record.note ?? "",
    submittedAt: record.submittedAt,
    confirmedAt: record.confirmedAt ?? null,
    confirmedBy: record.confirmedBy?.toString() ?? null,
    rejectedAt: record.rejectedAt ?? null,
    rejectedBy: record.rejectedBy?.toString() ?? null,
    rejectionReason: record.rejectionReason ?? null,
    allocations: record.allocations.map((allocation: any) => ({
      collectionEventId: allocation.collectionEventId.toString(),
      orderId: allocation.orderId.toString(),
      deliveryId: allocation.deliveryId?.toString() ?? null,
      orderReference: allocation.orderReference,
      collectedAmount: allocation.collectedAmount,
      amount: allocation.amount,
      collectedAt: allocation.collectedAt
    })),
    history: record.history.map((entry: any) => ({
      status: entry.status,
      actorId: entry.actorId.toString(),
      actorRole: entry.actorRole,
      at: entry.at,
      reason: entry.reason ?? null
    }))
  };
}

async function computeLedger(riderId: mongoose.Types.ObjectId, riderUserId: mongoose.Types.ObjectId) {
  const [collections, returns] = await Promise.all([
    PaymentHistory.find({
      actorId: riderUserId,
      actorRole: "RIDER",
      paymentMethod: PAYMENT_METHOD.COD,
      eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED
    }).sort({ occurredAt: 1, _id: 1 }).lean(),
    RiderCashReturn.find({ riderId }).sort({ submittedAt: -1 }).lean()
  ]);
  const orderIds = [...new Map(collections.map((event) => [event.orderId.toString(), event.orderId])).values()];
  const deliveries = orderIds.length
    ? await Delivery.find({ orderId: { $in: orderIds } }).select("orderId deliveryStatus").lean()
    : [];
  const deliveryByOrder = new Map(deliveries.map((delivery) => [delivery.orderId.toString(), delivery]));
  const returnsByCollection = new Map<string, { pending: number; confirmed: number }>();
  let pendingAmount = 0;
  let confirmedAmount = 0;
  for (const cashReturn of returns) {
    if (cashReturn.status === "PENDING") pendingAmount += cashReturn.amount;
    if (cashReturn.status === "CONFIRMED") confirmedAmount += cashReturn.amount;
    if (!ACTIVE_RETURN_STATUSES.includes(cashReturn.status as (typeof ACTIVE_RETURN_STATUSES)[number])) continue;
    for (const allocation of cashReturn.allocations) {
      const eventId = allocation.collectionEventId.toString();
      const totals = returnsByCollection.get(eventId) ?? { pending: 0, confirmed: 0 };
      if (cashReturn.status === "PENDING") totals.pending += allocation.amount;
      else totals.confirmed += allocation.amount;
      returnsByCollection.set(eventId, totals);
    }
  }
  const totalCollected = collections.reduce((sum, event) => sum + event.amount, 0);
  const availableAmount = totalCollected - pendingAmount - confirmedAmount;
  if (!Number.isSafeInteger(availableAmount) || availableAmount < 0) {
    throw new Error("Rider cash ledger balance is inconsistent.");
  }
  const collectionItems = collections.map((event) => {
    const returned = returnsByCollection.get(event._id.toString()) ?? { pending: 0, confirmed: 0 };
    const available = event.amount - returned.pending - returned.confirmed;
    if (!Number.isSafeInteger(available) || available < 0) {
      throw new Error("Rider cash collection allocations exceed the collected amount.");
    }
    return {
      collectionEventId: event._id.toString(),
      orderId: event.orderId.toString(),
      orderReference: event.orderReference,
      deliveryId: deliveryByOrder.get(event.orderId.toString())?._id.toString() ?? null,
      deliveryStatus: deliveryByOrder.get(event.orderId.toString())?.deliveryStatus ?? null,
      collectedAmount: event.amount,
      pendingAmount: returned.pending,
      confirmedAmount: returned.confirmed,
      availableAmount: available,
      collectedAt: event.occurredAt
    };
  });
  return {
    summary: {
      currency: "USD" as const,
      totalCollected,
      confirmedReturns: confirmedAmount,
      pendingReturns: pendingAmount,
      available: availableAmount
    },
    collections: collectionItems.reverse(),
    returns: returns.map(serializeReturn)
  };
}

async function withCashLedgerLock<T>(
  riderId: mongoose.Types.ObjectId,
  operation: (renew: () => Promise<void>) => Promise<T>
): Promise<T> {
  const lockId = randomUUID();
  const now = new Date();
  const lock = await RiderProfile.findOneAndUpdate(
    {
      _id: riderId,
      $or: [
        { cashLedgerLockUntil: { $exists: false } },
        { cashLedgerLockUntil: { $lte: now } }
      ]
    },
    {
      $set: {
        cashLedgerLockId: lockId,
        cashLedgerLockUntil: new Date(now.getTime() + LOCK_TTL_MS)
      }
    },
    { new: true }
  ).select("+cashLedgerLockId");
  if (!lock) throw new RiderError(409, "CASH_LEDGER_BUSY", "A cash submission is already being processed. Try again.");

  const renew = async () => {
    const renewedAt = new Date();
    const result = await RiderProfile.updateOne(
      { _id: riderId, cashLedgerLockId: lockId, cashLedgerLockUntil: { $gt: renewedAt } },
      { $set: { cashLedgerLockUntil: new Date(renewedAt.getTime() + LOCK_TTL_MS) } }
    );
    if (result.matchedCount !== 1) {
      throw new RiderError(409, "CASH_LEDGER_LOCK_EXPIRED", "Cash submission could not reserve the ledger. Retry the request.");
    }
  };

  let operationCompleted = false;
  try {
    const result = await operation(renew);
    operationCompleted = true;
    return result;
  } finally {
    const released = await RiderProfile.updateOne(
      { _id: riderId, cashLedgerLockId: lockId },
      { $unset: { cashLedgerLockId: "", cashLedgerLockUntil: "" } }
    );
    if (operationCompleted && released.matchedCount !== 1) {
      throw new RiderError(409, "CASH_LEDGER_LOCK_EXPIRED", "Cash submission was recorded, but the ledger lock expired. Retry with the same request ID.");
    }
  }
}

export async function getRiderCashLedger(userId: string) {
  const { user, profile } = await getRiderContext(userId);
  return computeLedger(profile._id, user._id);
}

export async function submitRiderCashReturn(userId: string, input: unknown) {
  const { user, profile } = await getRiderContext(userId);
  const { amount, requestId, note } = parseSubmission(input);
  const idempotencyKey = `${profile._id.toString()}:${requestId}`;
  const findExisting = async () => RiderCashReturn.findOne({ idempotencyKey }).lean();
  const returnExisting = (existing: any) => {
    if (existing.riderId.toString() !== profile._id.toString() || existing.amount !== amount || (existing.note ?? "") !== note) {
      throw new RiderError(409, "IDEMPOTENCY_CONFLICT", "This request ID was already used with different cash-return details.");
    }
    return existing;
  };
  const previous = await findExisting();
  if (previous) {
    const existing = returnExisting(previous);
    return { submission: serializeReturn(existing), ledger: await computeLedger(profile._id, user._id) };
  }

  let created: any;
  try {
    created = await withCashLedgerLock(profile._id, async (renew) => {
      const retry = await findExisting();
      if (retry) return returnExisting(retry);

      const ledger = await computeLedger(profile._id, user._id);
      if (amount > ledger.summary.available) {
        throw new RiderError(400, "VALIDATION_ERROR", "Submitted amount cannot exceed the available rider cash balance.", ["amount"]);
      }

      let remaining = amount;
      const allocations: CashAllocation[] = [];
      for (const collection of [...ledger.collections].reverse()) {
        if (remaining === 0) break;
        const allocationAmount = Math.min(collection.availableAmount, remaining);
        if (allocationAmount <= 0) continue;
        allocations.push({
          collectionEventId: new mongoose.Types.ObjectId(collection.collectionEventId),
          orderId: new mongoose.Types.ObjectId(collection.orderId),
          deliveryId: collection.deliveryId ? new mongoose.Types.ObjectId(collection.deliveryId) : null,
          orderReference: collection.orderReference,
          collectedAmount: collection.collectedAmount,
          amount: allocationAmount,
          collectedAt: collection.collectedAt
        });
        remaining -= allocationAmount;
      }
      if (remaining !== 0) throw new Error("Rider cash return could not be allocated to collected COD records.");

      await renew();
      const submittedAt = new Date();
      return RiderCashReturn.create({
        riderId: profile._id,
        riderUserId: user._id,
        riderName: profile.name,
        riderEmail: profile.email,
        amount,
        currency: "USD",
        status: "PENDING",
        idempotencyKey,
        note,
        allocations,
        submittedAt,
        history: [{ status: "PENDING", actorId: user._id, actorRole: "RIDER", at: submittedAt }]
      });
    });
  } catch (error) {
    const existing = await findExisting();
    if (existing) {
      return { submission: serializeReturn(returnExisting(existing)), ledger: await computeLedger(profile._id, user._id) };
    }
    throw error;
  }
  return { submission: serializeReturn(created), ledger: await computeLedger(profile._id, user._id) };
}

function readPage(value: unknown, fallback: number, field: string, max: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be an integer between 1 and ${max}.`, [field]);
  }
  return parsed;
}

async function listCashReturnsWithFilter(query: Record<string, unknown>, baseFilter: Record<string, unknown>) {
  const page = readPage(query.page, 1, "page", 100000);
  const limit = readPage(query.limit, 20, "limit", 100);
  const status = query.status === undefined || query.status === "" ? undefined : query.status;
  if (status !== undefined && !["PENDING", "CONFIRMED", "REJECTED"].includes(status as string)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Cash return status filter is invalid.", ["status"]);
  }
  const search = typeof query.search === "string" ? query.search.trim() : "";
  if (search.length > 80) throw new RiderError(400, "VALIDATION_ERROR", "Search must be 80 characters or fewer.", ["search"]);
  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter: Record<string, unknown> = {
    ...baseFilter,
    ...(status ? { status } : {}),
    ...(search ? {
      $or: [
        { riderName: { $regex: escaped, $options: "i" } },
        { riderEmail: { $regex: escaped, $options: "i" } },
        { "allocations.orderReference": { $regex: escaped, $options: "i" } }
      ]
    } : {})
  };
  const [records, total, statusSummary] = await Promise.all([
    RiderCashReturn.find(filter).sort({ submittedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    RiderCashReturn.countDocuments(filter),
    RiderCashReturn.aggregate([
      ...(Object.keys(baseFilter).length ? [{ $match: baseFilter }] : []),
      { $group: { _id: "$status", count: { $sum: 1 }, amount: { $sum: "$amount" } } }
    ])
  ]);
  return {
    returns: records.map(serializeReturn),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNextPage: page * limit < total,
      hasPreviousPage: page > 1
    },
    summary: Object.fromEntries(statusSummary.map((item) => [item._id.toLowerCase(), { count: item.count, amount: item.amount }]))
  };
}

export async function listAdminRiderCashReturns(query: Record<string, unknown>) {
  const result = await listCashReturnsWithFilter(query, {});
  const records = result.returns;
  if (records.length === 0) return result;

  const riderIds = [...new Set(records.map((record) => record.riderId))].map((id) => new mongoose.Types.ObjectId(id));
  const riderUserIds = [...new Set(records.map((record) => record.riderUserId))].map((id) => new mongoose.Types.ObjectId(id));
  const orderIds = [...new Set(records.flatMap((record) =>
    record.allocations.map((allocation: SerializedCashReturnAllocation) => allocation.orderId)
  ))].map((id) => new mongoose.Types.ObjectId(id));
  const [riders, users, orders, deliveries] = await Promise.all([
    RiderProfile.find({ _id: { $in: riderIds } }).select("_id name email phone status availabilityStatus").lean(),
    User.find({ _id: { $in: riderUserIds } }).select("_id name email status").lean(),
    Order.find({ _id: { $in: orderIds } }).select("_id restaurantId status").lean(),
    Delivery.find({ orderId: { $in: orderIds } }).select("orderId deliveryStatus").lean()
  ]);
  const restaurantIds = [...new Set(orders.map((order) => order.restaurantId.toString()))].map((id) => new mongoose.Types.ObjectId(id));
  const restaurants = restaurantIds.length
    ? await Restaurant.find({ _id: { $in: restaurantIds } }).select("_id name status").lean()
    : [];
  const riderById = new Map(riders.map((rider) => [rider._id.toString(), rider]));
  const userById = new Map(users.map((user) => [user._id.toString(), user]));
  const orderById = new Map(orders.map((order) => [order._id.toString(), order]));
  const deliveryByOrderId = new Map(deliveries.map((delivery) => [delivery.orderId.toString(), delivery]));
  const restaurantById = new Map(restaurants.map((restaurant) => [restaurant._id.toString(), restaurant]));

  return {
    ...result,
    returns: records.map((record) => {
      const rider = riderById.get(record.riderId);
      const user = userById.get(record.riderUserId);
      return {
        ...record,
        rider: {
          id: record.riderId,
          userId: record.riderUserId,
          name: rider?.name ?? user?.name ?? record.riderName,
          email: rider?.email ?? user?.email ?? record.riderEmail,
          phone: rider?.phone ?? null,
          accountStatus: user?.status ?? "UNAVAILABLE",
          profileStatus: rider?.status ?? "UNAVAILABLE",
          availabilityStatus: rider?.availabilityStatus ?? "UNAVAILABLE"
        },
        allocations: record.allocations.map((allocation: SerializedCashReturnAllocation) => {
          const order = orderById.get(allocation.orderId);
          const restaurant = order ? restaurantById.get(order.restaurantId.toString()) : null;
          return {
            ...allocation,
            orderStatus: order?.status ?? "UNAVAILABLE",
            deliveryStatus: deliveryByOrderId.get(allocation.orderId)?.deliveryStatus ?? "UNAVAILABLE",
            restaurantName: restaurant?.name ?? "Restaurant unavailable",
            restaurantStatus: restaurant?.status ?? "UNAVAILABLE"
          };
        })
      };
    })
  };
}

export async function listRestaurantRiderCashReturns(ownerUserId: string, query: Record<string, unknown>) {
  const { orderIds } = await getRestaurantOwnerContext(ownerUserId);
  if (orderIds.length === 0) {
    return {
      returns: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false },
      summary: {}
    };
  }
  return listCashReturnsWithFilter(query, { "allocations.orderId": { $in: orderIds } });
}

export async function getAdminRiderCashReturn(returnId: string) {
  if (!mongoose.Types.ObjectId.isValid(returnId)) throw new RiderError(400, "VALIDATION_ERROR", "Cash return ID is invalid.", ["returnId"]);
  const record = await RiderCashReturn.findById(returnId).lean();
  if (!record) throw new RiderError(404, "NOT_FOUND", "Cash return was not found.");
  const orderIds = record.allocations.map((allocation) => allocation.orderId);
  const [orders, deliveries, rider, user] = await Promise.all([
    Order.find({ _id: { $in: orderIds } }).select("restaurantId status type paymentMethod").lean(),
    Delivery.find({ orderId: { $in: orderIds } }).select("orderId deliveryStatus").lean(),
    RiderProfile.findById(record.riderId).select("name email phone status availabilityStatus").lean(),
    User.findById(record.riderUserId).select("name email status").lean()
  ]);
  const ledger = await computeLedger(record.riderId, record.riderUserId);
  const restaurantIds = [...new Map(orders.map((order) => [order.restaurantId.toString(), order.restaurantId])).values()];
  const restaurants = restaurantIds.length
    ? await Restaurant.find({ _id: { $in: restaurantIds } }).select("name").lean()
    : [];
  const orderById = new Map(orders.map((order) => [order._id.toString(), order]));
  const deliveryByOrder = new Map(deliveries.map((delivery) => [delivery.orderId.toString(), delivery]));
  const restaurantById = new Map(restaurants.map((restaurant) => [restaurant._id.toString(), restaurant]));
  return {
    ...serializeReturn(record),
    rider: {
      id: record.riderId.toString(),
      userId: record.riderUserId.toString(),
      name: rider?.name ?? user?.name ?? record.riderName,
      email: rider?.email ?? user?.email ?? record.riderEmail,
      phone: rider?.phone ?? null,
      accountStatus: user?.status ?? "UNAVAILABLE",
      profileStatus: rider?.status ?? "UNAVAILABLE",
      availabilityStatus: rider?.availabilityStatus ?? "UNAVAILABLE"
    },
    ledger: ledger.summary,
    allocations: record.allocations.map((allocation) => {
      const order = orderById.get(allocation.orderId.toString());
      const restaurant = order ? restaurantById.get(order.restaurantId.toString()) : null;
      return {
        collectionEventId: allocation.collectionEventId.toString(),
        orderId: allocation.orderId.toString(),
        deliveryId: allocation.deliveryId?.toString() ?? null,
        orderReference: allocation.orderReference,
        collectedAmount: allocation.collectedAmount,
        amount: allocation.amount,
        collectedAt: allocation.collectedAt,
        orderStatus: order?.status ?? "UNAVAILABLE",
        deliveryStatus: deliveryByOrder.get(allocation.orderId.toString())?.deliveryStatus ?? "UNAVAILABLE",
        restaurantName: restaurant?.name ?? "Restaurant unavailable"
      };
    })
  };
}

function parseConfirmation(input: unknown): void {
  if (!isObject(input)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  rejectUnknownFields(input, ["confirmReceived"]);
  if (input.confirmReceived !== true) {
    throw new RiderError(400, "VALIDATION_ERROR", "Confirm that the submitted cash was physically received.", ["confirmReceived"]);
  }
}

export async function getRestaurantRiderCashReturn(ownerUserId: string, returnId: string) {
  const { orderIds } = await getRestaurantOwnerContext(ownerUserId);
  const details = await getAdminRiderCashReturn(returnId);
  const ownedOrderIdSet = new Set(orderIds.map((id) => id.toString()));
  const scopedAllocations = details.allocations.filter((allocation) => ownedOrderIdSet.has(allocation.orderId));
  if (scopedAllocations.length === 0) {
    throw new RiderError(403, "FORBIDDEN", "This cash return does not belong to your restaurant.");
  }
  const scopedAmount = scopedAllocations.reduce((sum, allocation) => sum + Number(allocation.amount || 0), 0);
  return {
    ...details,
    amount: scopedAmount,
    allocations: scopedAllocations
  };
}

async function applyConfirmCashReturn(
  actorId: string,
  actorRole: "SUPER_ADMIN" | "RESTAURANT_OWNER" | "RESTAURANT",
  returnId: string,
  input: unknown,
  requiredOrderIds?: mongoose.Types.ObjectId[]
) {
  if (!mongoose.Types.ObjectId.isValid(returnId)) throw new RiderError(400, "VALIDATION_ERROR", "Cash return ID is invalid.", ["returnId"]);
  parseConfirmation(input);
  const at = new Date();
  const filter: Record<string, unknown> = {
    _id: returnId,
    status: "PENDING",
    ...(requiredOrderIds
      ? {
          "allocations.orderId": { $in: requiredOrderIds },
          allocations: { $not: { $elemMatch: { orderId: { $nin: requiredOrderIds } } } }
        }
      : {})
  };
  const updated = await RiderCashReturn.findOneAndUpdate(
    filter,
    {
      $set: { status: "CONFIRMED", confirmedAt: at, confirmedBy: new mongoose.Types.ObjectId(actorId) },
      $push: { history: { status: "CONFIRMED", actorId: new mongoose.Types.ObjectId(actorId), actorRole, at } }
    },
    { new: true, runValidators: true }
  );
  if (!updated) {
    if (!await RiderCashReturn.exists({ _id: returnId })) throw new RiderError(404, "NOT_FOUND", "Cash return was not found.");
    if (requiredOrderIds && !await RiderCashReturn.exists({ _id: returnId, "allocations.orderId": { $in: requiredOrderIds } })) {
      throw new RiderError(403, "FORBIDDEN", "This cash return does not belong to your restaurant.");
    }
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only a pending cash return can be confirmed.");
  }
  return serializeReturn(updated);
}

async function applyRejectCashReturn(
  actorId: string,
  actorRole: "SUPER_ADMIN" | "RESTAURANT_OWNER" | "RESTAURANT",
  returnId: string,
  input: unknown,
  requiredOrderIds?: mongoose.Types.ObjectId[]
) {
  if (!mongoose.Types.ObjectId.isValid(returnId)) throw new RiderError(400, "VALIDATION_ERROR", "Cash return ID is invalid.", ["returnId"]);
  if (!isObject(input)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  rejectUnknownFields(input, ["reason"]);
  if (typeof input.reason !== "string" || input.reason.trim().length < 5 || input.reason.trim().length > 1000) {
    throw new RiderError(400, "VALIDATION_ERROR", "Rejection reason must contain 5–1000 characters.", ["reason"]);
  }
  const reason = input.reason.trim();
  const at = new Date();
  const filter: Record<string, unknown> = {
    _id: returnId,
    status: "PENDING",
    ...(requiredOrderIds
      ? {
          "allocations.orderId": { $in: requiredOrderIds },
          allocations: { $not: { $elemMatch: { orderId: { $nin: requiredOrderIds } } } }
        }
      : {})
  };
  const updated = await RiderCashReturn.findOneAndUpdate(
    filter,
    {
      $set: {
        status: "REJECTED",
        rejectedAt: at,
        rejectedBy: new mongoose.Types.ObjectId(actorId),
        rejectionReason: reason
      },
      $push: { history: { status: "REJECTED", actorId: new mongoose.Types.ObjectId(actorId), actorRole, at, reason } }
    },
    { new: true, runValidators: true }
  );
  if (!updated) {
    if (!await RiderCashReturn.exists({ _id: returnId })) throw new RiderError(404, "NOT_FOUND", "Cash return was not found.");
    if (requiredOrderIds && !await RiderCashReturn.exists({ _id: returnId, "allocations.orderId": { $in: requiredOrderIds } })) {
      throw new RiderError(403, "FORBIDDEN", "This cash return does not belong to your restaurant.");
    }
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only a pending cash return can be rejected.");
  }
  return serializeReturn(updated);
}

export async function confirmRiderCashReturn(adminUserId: string, returnId: string, input: unknown) {
  await getAdmin(adminUserId);
  return applyConfirmCashReturn(adminUserId, "SUPER_ADMIN", returnId, input);
}

export async function confirmRestaurantRiderCashReturn(ownerUserId: string, returnId: string, input: unknown) {
  const { owner, orderIds } = await getRestaurantOwnerContext(ownerUserId);
  const actorRole = owner.role === "RESTAURANT" ? "RESTAURANT" : "RESTAURANT_OWNER";
  return applyConfirmCashReturn(ownerUserId, actorRole, returnId, input, orderIds);
}

export async function rejectRiderCashReturn(adminUserId: string, returnId: string, input: unknown) {
  await getAdmin(adminUserId);
  return applyRejectCashReturn(adminUserId, "SUPER_ADMIN", returnId, input);
}

export async function rejectRestaurantRiderCashReturn(ownerUserId: string, returnId: string, input: unknown) {
  const { owner, orderIds } = await getRestaurantOwnerContext(ownerUserId);
  const actorRole = owner.role === "RESTAURANT" ? "RESTAURANT" : "RESTAURANT_OWNER";
  return applyRejectCashReturn(ownerUserId, actorRole, returnId, input, orderIds);
}

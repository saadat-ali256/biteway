import mongoose from "mongoose";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderError } from "../utils/riderErrors";
import { getPlatformCommissionSummary } from "./commissionLedgerService";
import { payableAmount as calculatePayableAmount } from "./paymentService";

type PaymentFilters = {
  page: number;
  limit: number;
  search?: string;
  paymentMethod?: string;
  paymentStatus?: string;
  restaurantId?: mongoose.Types.ObjectId;
  collectionType?: "DELIVERY_COD" | "PICKUP_CASH" | "OUTSTANDING" | "UNVERIFIED";
  fromDate?: Date;
  toDateExclusive?: Date;
};

function parseInteger(value: unknown, fallback: number, field: string, maximum: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be an integer between 1 and ${maximum}.`, [field]);
  }
  return parsed;
}

function readFilters(query: Record<string, unknown>): PaymentFilters {
  const page = parseInteger(query.page, 1, "page", 100000);
  const limit = parseInteger(query.limit, 20, "limit", 100);
  const search = typeof query.search === "string" ? query.search.trim() : undefined;
  if (search !== undefined && search.length > 80) {
    throw new RiderError(400, "VALIDATION_ERROR", "Search must be 80 characters or fewer.", ["search"]);
  }
  const paymentMethod = typeof query.paymentMethod === "string" ? query.paymentMethod : undefined;
  if (paymentMethod && !Object.values(PAYMENT_METHOD).includes(paymentMethod as (typeof PAYMENT_METHOD)[keyof typeof PAYMENT_METHOD])) {
    throw new RiderError(400, "VALIDATION_ERROR", "Payment method filter is invalid.", ["paymentMethod"]);
  }
  const paymentStatus = typeof query.paymentStatus === "string" ? query.paymentStatus : undefined;
  if (paymentStatus && !Object.values(PAYMENT_STATUS).includes(paymentStatus as (typeof PAYMENT_STATUS)[keyof typeof PAYMENT_STATUS])) {
    throw new RiderError(400, "VALIDATION_ERROR", "Payment status filter is invalid.", ["paymentStatus"]);
  }
  const restaurantValue = query.restaurantId;
  if (restaurantValue !== undefined && (typeof restaurantValue !== "string" || !mongoose.Types.ObjectId.isValid(restaurantValue))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Restaurant filter is invalid.", ["restaurantId"]);
  }
  const collectionType = query.collectionType;
  if (collectionType !== undefined && !["DELIVERY_COD", "PICKUP_CASH", "OUTSTANDING", "UNVERIFIED"].includes(collectionType as string)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Collection type filter is invalid.", ["collectionType"]);
  }
  const readDate = (value: unknown, field: string): Date | undefined => {
    if (value === undefined) return undefined;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new RiderError(400, "VALIDATION_ERROR", `${field} must use YYYY-MM-DD format.`, [field]);
    }
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new RiderError(400, "VALIDATION_ERROR", `${field} is not a valid date.`, [field]);
    }
    return date;
  };
  const fromDate = readDate(query.fromDate, "fromDate");
  const toDate = readDate(query.toDate, "toDate");
  if (fromDate && toDate && fromDate > toDate) {
    throw new RiderError(400, "VALIDATION_ERROR", "fromDate must be on or before toDate.", ["fromDate", "toDate"]);
  }
  const toDateExclusive = toDate ? new Date(toDate.getTime() + 24 * 60 * 60 * 1000) : undefined;
  return {
    page,
    limit,
    ...(search ? { search } : {}),
    ...(paymentMethod ? { paymentMethod } : {}),
    ...(paymentStatus ? { paymentStatus } : {}),
    ...(typeof restaurantValue === "string" ? { restaurantId: new mongoose.Types.ObjectId(restaurantValue) } : {}),
    ...(collectionType ? { collectionType: collectionType as PaymentFilters["collectionType"] } : {}),
    ...(fromDate ? { fromDate } : {}),
    ...(toDateExclusive ? { toDateExclusive } : {})
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const paymentLookup: mongoose.PipelineStage.Lookup = {
  $lookup: {
    from: PaymentHistory.collection.name,
    let: { orderId: "$_id" },
    pipeline: [
      { $match: { $expr: { $and: [
        { $eq: ["$orderId", "$$orderId"] },
        { $in: ["$eventType", [PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED]] }
      ] } } },
      { $sort: { occurredAt: 1 } },
      { $limit: 1 }
    ],
    as: "codCollectionEvents"
  }
};

const cashReturnLookup: mongoose.PipelineStage.Lookup = {
  $lookup: {
    from: PaymentHistory.collection.name,
    let: { orderId: "$_id" },
    pipeline: [
      { $match: { $expr: { $and: [
        { $eq: ["$orderId", "$$orderId"] },
        { $eq: ["$eventType", PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED] }
      ] } } },
      { $sort: { occurredAt: 1 } },
      { $limit: 1 }
    ],
    as: "cashReturnEvents"
  }
};

function withCollectionFields(): mongoose.PipelineStage[] {
  return [
    paymentLookup,
    cashReturnLookup,
    { $addFields: {
      codCollectionEvent: { $arrayElemAt: ["$codCollectionEvents", 0] },
      cashReturnEvent: { $arrayElemAt: ["$cashReturnEvents", 0] },
      effectivePaymentStatus: {
        $cond: [
          { $gt: [{ $size: "$cashReturnEvents" }, 0] },
          PAYMENT_STATUS.REFUNDED,
          {
            $cond: [
              { $gt: [{ $size: "$codCollectionEvents" }, 0] },
              PAYMENT_STATUS.PAID,
              { $ifNull: ["$paymentStatus", PAYMENT_STATUS.PENDING] }
            ]
          }
        ]
      },
      collectionType: {
        $switch: {
          branches: [
            {
              case: { $eq: [{ $arrayElemAt: ["$codCollectionEvents.eventType", 0] }, PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED] },
              then: "DELIVERY_COD"
            },
            {
              case: { $eq: [{ $arrayElemAt: ["$codCollectionEvents.eventType", 0] }, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED] },
              then: "PICKUP_CASH"
            },
            {
              case: { $and: [
                { $eq: ["$paymentMethod", PAYMENT_METHOD.COD] },
                { $eq: [{ $ifNull: ["$paymentStatus", PAYMENT_STATUS.PENDING] }, PAYMENT_STATUS.PAID] }
              ] },
              then: "UNVERIFIED"
            },
            { case: { $and: [{ $eq: ["$paymentMethod", PAYMENT_METHOD.COD] }, { $eq: ["$status", "CANCELLED"] }] }, then: "NOT_APPLICABLE" },
            { case: { $eq: ["$paymentMethod", PAYMENT_METHOD.COD] }, then: "OUTSTANDING" }
          ],
          default: "NOT_APPLICABLE"
        }
      }
    } }
  ];
}

function baseMatch(filters: PaymentFilters) {
  const match: Record<string, unknown> = {};
  if (filters.paymentMethod) match.paymentMethod = filters.paymentMethod;
  if (filters.restaurantId) match.restaurantId = filters.restaurantId;
  if (filters.fromDate || filters.toDateExclusive) {
    match.createdAt = {
      ...(filters.fromDate ? { $gte: filters.fromDate } : {}),
      ...(filters.toDateExclusive ? { $lt: filters.toDateExclusive } : {})
    };
  }
  return match;
}

export async function listAdminPayments(query: Record<string, unknown>) {
  const filters = readFilters(query);
  const match = baseMatch(filters);
  const stages: mongoose.PipelineStage[] = [
    { $match: match },
    ...withCollectionFields(),
    { $addFields: { orderReference: { $toUpper: { $substrBytes: [{ $toString: "$_id" }, 16, 8] } } } },
    ...(filters.search ? [{ $match: { orderReference: { $regex: escapeRegex(filters.search), $options: "i" } } }] : []),
    ...(filters.paymentStatus ? [{ $match: { effectivePaymentStatus: filters.paymentStatus } }] : []),
    ...(filters.collectionType ? [{ $match: { collectionType: filters.collectionType } }] : []),
    { $sort: { createdAt: -1, _id: -1 } },
    { $facet: {
      metadata: [{ $count: "total" }],
      payments: [
        { $skip: (filters.page - 1) * filters.limit },
        { $limit: filters.limit },
        { $project: {
          _id: 1,
          orderReference: { $ifNull: ["$orderReference", { $toUpper: { $substrBytes: [{ $toString: "$_id" }, 16, 8] } }] },
          restaurantId: 1,
          subtotal: 1,
          deliveryFee: { $ifNull: ["$deliveryFee", 0] },
          platformFeeCents: { $ifNull: ["$platformFeeCents", 0] },
          taxCents: { $ifNull: ["$taxCents", 0] },
          discountCents: { $ifNull: ["$discountCents", 0] },
          paymentMethod: 1,
          paymentStatus: "$effectivePaymentStatus",
          storedPaymentStatus: "$paymentStatus",
          collectionEvent: "$codCollectionEvent",
          cashReturnEvent: "$cashReturnEvent",
          orderStatus: "$status",
          createdAt: 1
        } }
      ]
    } }
  ];
  const [results, codSummary, restaurantIds, platformCommission] = await Promise.all([
    Order.aggregate(stages),
    Order.aggregate([
      ...withCollectionFields(),
      { $group: {
        _id: null,
        totalCodOutstanding: { $sum: { $cond: [
          { $and: [
            { $eq: ["$paymentMethod", PAYMENT_METHOD.COD] },
            { $ne: ["$status", "CANCELLED"] },
            { $eq: [{ $size: "$codCollectionEvents" }, 0] },
            { $in: [{ $ifNull: ["$paymentStatus", PAYMENT_STATUS.PENDING] }, [PAYMENT_STATUS.UNPAID, PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED]] }
          ] },
          { $max: [0, { $subtract: [
            { $add: [
              "$subtotal",
              { $ifNull: ["$deliveryFee", 0] },
              { $ifNull: ["$platformFeeCents", 0] },
              { $ifNull: ["$taxCents", 0] }
            ] },
            { $ifNull: ["$discountCents", 0] }
          ] }] },
          0
        ] } },
        totalCodCollected: { $sum: { $cond: [
          { $gt: [{ $size: "$codCollectionEvents" }, 0] },
          { $ifNull: [{ $arrayElemAt: ["$codCollectionEvents.amount", 0] }, 0] },
          0
        ] } },
        totalCashReturned: { $sum: { $cond: [
          { $gt: [{ $size: "$cashReturnEvents" }, 0] },
          { $ifNull: [{ $arrayElemAt: ["$cashReturnEvents.amount", 0] }, 0] },
          0
        ] } },
        deliveryCodCollected: { $sum: { $cond: [
          { $eq: [{ $arrayElemAt: ["$codCollectionEvents.eventType", 0] }, PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED] },
          { $ifNull: [{ $arrayElemAt: ["$codCollectionEvents.amount", 0] }, 0] },
          0
        ] } },
        pickupCashCollected: { $sum: { $cond: [
          { $eq: [{ $arrayElemAt: ["$codCollectionEvents.eventType", 0] }, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED] },
          { $ifNull: [{ $arrayElemAt: ["$codCollectionEvents.amount", 0] }, 0] },
          0
        ] } },
        paidOrders: { $sum: { $cond: [{ $eq: ["$effectivePaymentStatus", PAYMENT_STATUS.PAID] }, 1, 0] } },
        unpaidOrders: { $sum: { $cond: [{ $in: ["$effectivePaymentStatus", [PAYMENT_STATUS.UNPAID, PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED]] }, 1, 0] } },
        unverifiedPaidCodCount: { $sum: { $cond: [
          { $and: [
            { $eq: ["$paymentMethod", PAYMENT_METHOD.COD] },
            { $eq: [{ $size: "$codCollectionEvents" }, 0] },
            { $eq: [{ $ifNull: ["$paymentStatus", PAYMENT_STATUS.PENDING] }, PAYMENT_STATUS.PAID] }
          ] },
          1,
          0
        ] } }
      } }
    ]),
    Order.distinct("restaurantId"),
    getPlatformCommissionSummary()
  ]);
  const restaurants = restaurantIds.length
    ? await Restaurant.find({ _id: { $in: restaurantIds } }).select("_id name status").sort({ name: 1 }).lean()
    : [];
  const result = results[0] ?? { metadata: [], payments: [] };
  const payments = (result.payments ?? []).map((order: any) => {
    const collected = order.collectionEvent;
    return {
      id: order._id.toString(),
      orderReference: order.orderReference,
      restaurantId: order.restaurantId.toString(),
      subtotal: order.subtotal,
      deliveryFee: order.deliveryFee,
      platformFeeCents: order.platformFeeCents,
      payableAmount: calculatePayableAmount(order),
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      collectionStatus: order.paymentMethod !== PAYMENT_METHOD.COD
        ? "NOT_APPLICABLE"
        : collected ? "COLLECTED" : order.storedPaymentStatus === PAYMENT_STATUS.PAID
          ? "UNVERIFIED"
          : order.orderStatus === "CANCELLED" ? "NOT_APPLICABLE" : "OUTSTANDING",
      cashReturnStatus: order.cashReturnEvent
        ? "RETURNED"
        : collected && order.orderStatus === "CANCELLED" ? "RETURN_DUE" : "NOT_REQUIRED",
      cashReturnedAmount: order.cashReturnEvent?.amount ?? null,
      cashReturnedAt: order.cashReturnEvent?.occurredAt ?? null,
      collectionType: collected?.eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
        ? "PICKUP_CASH"
        : collected?.eventType === PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED
          ? "DELIVERY_COD"
          : order.paymentMethod === PAYMENT_METHOD.COD
            ? order.storedPaymentStatus === PAYMENT_STATUS.PAID
              ? "UNVERIFIED"
              : order.orderStatus === "CANCELLED" ? null : "OUTSTANDING"
            : null,
      restaurantName: restaurants.find((restaurant) => restaurant._id.toString() === order.restaurantId.toString())?.name ?? "Restaurant unavailable",
      restaurantStatus: restaurants.find((restaurant) => restaurant._id.toString() === order.restaurantId.toString())?.status ?? "UNAVAILABLE",
      collectedAmount: collected?.amount ?? null,
      collectedAt: collected?.occurredAt ?? null,
      orderStatus: order.orderStatus,
      createdAt: order.createdAt
    };
  });
  const total = result.metadata[0]?.total ?? 0;
  const totals = codSummary[0] ?? {
    totalCodOutstanding: 0,
    totalCodCollected: 0,
    totalCashReturned: 0,
    deliveryCodCollected: 0,
    pickupCashCollected: 0,
    paidOrders: 0,
    unpaidOrders: 0,
    unverifiedPaidCodCount: 0
  };
  return {
    payments,
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: Math.ceil(total / filters.limit),
      hasNextPage: filters.page * filters.limit < total,
      hasPreviousPage: filters.page > 1
    },
    summary: {
      totalCodOutstanding: totals.totalCodOutstanding,
      totalCodCollected: totals.totalCodCollected,
      totalCashReturned: totals.totalCashReturned,
      deliveryCodCollected: totals.deliveryCodCollected,
      pickupCashCollected: totals.pickupCashCollected,
      paidOrders: totals.paidOrders,
      unpaidOrders: totals.unpaidOrders,
      unverifiedPaidCodCount: totals.unverifiedPaidCodCount,
      commission: platformCommission
    },
    restaurants: restaurants.map((restaurant) => ({ id: restaurant._id.toString(), name: restaurant.name }))
  };
}

export async function getAdminPaymentDetails(orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  const order = await Order.findById(orderId).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Payment order was not found.");
  const [history, restaurant] = await Promise.all([
    PaymentHistory.find({ orderId: order._id }).sort({ occurredAt: 1, _id: 1 }).lean(),
    Restaurant.findById(order.restaurantId).select("name").lean()
  ]);
  const collection = history.find((event) =>
    event.eventType === PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED ||
    event.eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
  );
  const cashReturn = history.find((event) => event.eventType === PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED);
  const storedPaymentStatus = order.paymentStatus ?? PAYMENT_STATUS.PENDING;
  const paymentStatus = cashReturn ? PAYMENT_STATUS.REFUNDED : collection ? PAYMENT_STATUS.PAID : storedPaymentStatus;
  return {
    id: order._id.toString(),
    orderReference: order._id.toString().slice(-8).toUpperCase(),
    restaurantId: order.restaurantId.toString(),
    restaurantName: restaurant?.name ?? "Restaurant unavailable",
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee ?? 0,
    platformFeeCents: order.platformFeeCents ?? 0,
    payableAmount: calculatePayableAmount(order),
    paymentMethod: order.paymentMethod,
    paymentStatus,
    collectionStatus: order.paymentMethod !== PAYMENT_METHOD.COD
      ? "NOT_APPLICABLE"
      : collection ? "COLLECTED" : paymentStatus === PAYMENT_STATUS.PAID
        ? "UNVERIFIED"
        : order.status === "CANCELLED" ? "NOT_APPLICABLE" : "OUTSTANDING",
    cashReturnStatus: cashReturn ? "RETURNED" : collection && order.status === "CANCELLED" ? "RETURN_DUE" : "NOT_REQUIRED",
    cashReturnedAmount: cashReturn?.amount ?? null,
    cashReturnedAt: cashReturn?.occurredAt ?? null,
    collectionType: collection?.eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
      ? "PICKUP_CASH"
      : collection?.eventType === PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED
        ? "DELIVERY_COD"
        : order.paymentMethod === PAYMENT_METHOD.COD
          ? storedPaymentStatus === PAYMENT_STATUS.PAID
            ? "UNVERIFIED"
            : order.status === "CANCELLED" ? null : "OUTSTANDING"
          : null,
    collectedAmount: collection?.amount ?? null,
    collectedAt: collection?.occurredAt ?? null,
    orderStatus: order.status,
    createdAt: order.createdAt,
    history: history.map((event) => ({
      id: event._id.toString(),
      eventType: event.eventType,
      amount: event.amount,
      currency: event.currency,
      paymentMethod: event.paymentMethod,
      previousStatus: event.previousStatus,
      newStatus: event.newStatus,
      occurredAt: event.occurredAt,
      actorId: event.actorId.toString(),
      actorRole: event.actorRole,
      restaurantId: event.restaurantId?.toString() ?? null,
      providerReference: event.providerReference ?? null,
      reason: event.reason ?? null
    }))
  };
}

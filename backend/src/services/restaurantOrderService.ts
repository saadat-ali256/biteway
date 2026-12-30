import mongoose from "mongoose";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { OrderCancellationHistory } from "../models/OrderCancellationHistory";
import { RefundRequest } from "../models/RefundRequest";
import { Restaurant } from "../models/Restaurant";
import { RestaurantPayoutRequest } from "../models/RestaurantPayoutRequest";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { RiderError } from "../utils/riderErrors";
import { initiateAssignment } from "./assignmentOfferService";
import { earnCompletedOrderPoints } from "./loyaltyService";
import { payableAmount } from "./paymentService";
import { notifyRestaurantOrderStatus, notifySafely } from "./notificationEvents";
import { getCommissionSummary } from "./commissionLedgerService";

const ORDER_TRANSITIONS: Record<string, string[]> = {
  PLACED: ["ACCEPTED"],
  ACCEPTED: ["PREPARING"],
  PREPARING: ["READY"],
  READY: [],
  COMPLETED: [],
  CANCELLED: []
};

async function ownedRestaurant(ownerId: string) {
  const [user, restaurant] = await Promise.all([
    User.findById(ownerId).select("role status emailVerified").lean(),
    Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).lean()
  ]);
  if (!user || !["RESTAURANT_OWNER", "RESTAURANT"].includes(user.role) || user.status !== "ACTIVE" || !user.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified restaurant owner account is required.");
  }
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  return { restaurant, ownerRole: user.role as "RESTAURANT_OWNER" | "RESTAURANT" };
}

async function restaurantById(restaurantId: string) {
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Restaurant ID is invalid.", ["restaurantId"]);
  }
  const restaurant = await Restaurant.findById(restaurantId).select("_id").lean();
  if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Restaurant was not found.");
  return restaurant;
}

function orderSummary(order: any, collection?: any, cancellation?: any, delivery?: any) {
  const storedPaymentStatus = order.paymentStatus ?? "UNKNOWN";
  const stages = ["PLACED", "ACCEPTED", "PREPARING", "READY"];
  const effectiveStatus = order.status === "CANCELLED" ? cancellation?.previousOrderStatus : order.status;
  const currentStageIndex = stages.indexOf(effectiveStatus);
  const statusHistory = order.statusHistory ?? [];
  const stageLabels: Record<string, string> = {
    PLACED: "Order placed",
    ACCEPTED: "Restaurant confirmation",
    PREPARING: "Preparation started",
    READY: order.type === "PICKUP" ? "Ready for pickup" : "Ready for delivery"
  };
  const stageTimes = stages.flatMap((stage, index) => {
    const historyEntry = statusHistory.find((event: any) => event.newStatus === stage);
    const occurred = order.status === "CANCELLED" && currentStageIndex < 0
      ? stage === "PLACED" || Boolean(historyEntry)
      : index <= currentStageIndex || Boolean(historyEntry);
    if (!occurred) return [];
    return [{
      key: stage,
      label: stageLabels[stage],
      at: stage === "PLACED" ? order.createdAt : historyEntry?.at ?? null,
      state: order.status === effectiveStatus && index === currentStageIndex ? "CURRENT" : "COMPLETED"
    }];
  });
  if (order.status === "COMPLETED") {
    const completed = statusHistory.find((event: any) => event.newStatus === "COMPLETED");
    stageTimes.push({
      key: "COMPLETED",
      label: "Pickup completed",
      at: completed?.at ?? null,
      state: "COMPLETED"
    });
  }
  const paymentStatus = collection
    ? PAYMENT_STATUS.PAID
    : order.paymentMethod === PAYMENT_METHOD.COD && storedPaymentStatus === PAYMENT_STATUS.PAID
      ? "UNVERIFIED"
      : storedPaymentStatus;
  return {
    id: order._id.toString(),
    orderReference: order._id.toString().slice(-8).toUpperCase(),
    branchName: order.branchName ?? null,
    branchAddress: order.branchAddress ?? null,
    status: order.status,
    type: order.type,
    items: order.items.map((item: any) => ({
      menuItemId: item.menuItemId?.toString() ?? null,
      itemName: item.itemName,
      selectedOptions: item.selectedOptions ?? [],
      basePriceCents: item.basePriceCents ?? item.originalUnitPrice ?? item.unitPrice,
      customizationTotalCents: item.customizationTotalCents ?? (item.selectedOptions ?? []).reduce((s: number, o: any) => s + (o.additionalPrice ?? 0), 0),
      unitTotalBeforeDiscountCents: item.unitTotalBeforeDiscountCents ?? item.originalUnitPrice ?? item.unitPrice,
      specialInstructions: item.specialInstructions ?? "",
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      originalUnitPrice: item.originalUnitPrice ?? item.unitPrice,
      itemDiscountCents: item.itemDiscountCents ?? 0,
      discountPercent: item.discountPercent ?? 0,
      lineTotal: item.lineTotal ?? item.unitPrice * item.quantity
    })),
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee ?? 0,
    platformFeeCents: order.platformFeeCents ?? 0,
    taxCents: order.taxCents ?? 0,
    discountCents: order.discountCents ?? 0,
    couponCode: order.couponCode ?? null,
    offerSnapshots: (order.offerSnapshots ?? []).map((offer: any) => ({
      offerId: offer.offerId?.toString(),
      offerTitle: offer.offerTitle,
      discountType: offer.discountType,
      discountValue: offer.discountValue,
      discountCents: offer.discountCents,
      items: (offer.items ?? []).map((item: any) => ({
        menuItemId: item.menuItemId?.toString(),
        originalLineTotalCents: item.originalLineTotalCents,
        discountCents: item.discountCents,
        finalLineTotalCents: item.finalLineTotalCents
      }))
    })),
    total: payableAmount(order),
    paymentMethod: order.paymentMethod,
    paymentStatus,
    collectionStatus: order.paymentMethod !== PAYMENT_METHOD.COD
      ? "NOT_APPLICABLE"
      : collection ? "COLLECTED" : storedPaymentStatus === PAYMENT_STATUS.PAID ? "UNVERIFIED" : "OUTSTANDING",
    collectionType: collection?.eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
      ? "PICKUP"
      : collection?.eventType === PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED ? "DELIVERY" : null,
    collectedAt: collection?.occurredAt ?? null,
    canCancel: ["PLACED", "ACCEPTED", "PREPARING", "READY"].includes(order.status) &&
      (order.type === "PICKUP"
        ? order.status !== "READY"
        : !delivery?.pickedUpAt && !delivery?.startedAt &&
          !["PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERED"].includes(delivery?.deliveryStatus)),
    cancellation: cancellation ? {
      previousOrderStatus: cancellation.previousOrderStatus,
      actorRole: cancellation.actorRole,
      reason: cancellation.reason,
      occurredAt: cancellation.occurredAt
    } : null,
    stageTimes,
    deliveryInstructions: order.deliveryAddressSnapshot?.deliveryInstructions ?? "",
    estimatedPrepMinutes: order.estimatedPrepMinutes ?? null,
    scheduledFor: order.scheduledFor ?? null,
    hasAssignedRider: Boolean(delivery?.assignedRiderId),
    deliveryStatus: delivery?.deliveryStatus ?? null,
    createdAt: order.createdAt
  };
}

async function listRestaurantOrders(restaurantId: mongoose.Types.ObjectId) {
  const orders = await Order.find({
    restaurantId,
    $or: [
      { paymentMethod: PAYMENT_METHOD.COD },
      { paymentMethod: PAYMENT_METHOD.STRIPE, paymentStatus: PAYMENT_STATUS.PAID }
    ]
  }).sort({ createdAt: -1 }).limit(100).lean();
  const [collections, cancellations, deliveries] = orders.length ? await Promise.all([
    PaymentHistory.find({
      orderId: { $in: orders.map((order) => order._id) },
      eventType: { $in: [PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED] }
    }).sort({ occurredAt: 1 }).lean(),
    OrderCancellationHistory.find({ orderId: { $in: orders.map((order) => order._id) } }).lean(),
    Delivery.find({ orderId: { $in: orders.map((order) => order._id) } }).select("orderId deliveryStatus pickedUpAt startedAt assignedRiderId").lean()
  ]) : [[], [], []];
  const collectionByOrder = new Map(collections.map((event) => [event.orderId.toString(), event]));
  const cancellationByOrder = new Map(cancellations.map((event) => [event.orderId.toString(), event]));
  const deliveryByOrder = new Map(deliveries.map((delivery) => [delivery.orderId.toString(), delivery]));
  return orders.map((order) => orderSummary(
    order,
    collectionByOrder.get(order._id.toString()),
    cancellationByOrder.get(order._id.toString()),
    deliveryByOrder.get(order._id.toString())
  ));
}

export async function listOwnedRestaurantOrders(ownerId: string) {
  const { restaurant } = await ownedRestaurant(ownerId);
  return listRestaurantOrders(restaurant._id);
}

export async function listAdminRestaurantOrders(restaurantId: string) {
  const restaurant = await restaurantById(restaurantId);
  return listRestaurantOrders(restaurant._id);
}

async function getRestaurantSales(restaurantId: mongoose.Types.ObjectId, days: 7 | 30) {
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() + 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - days);
  const todayStart = new Date(end);
  todayStart.setUTCDate(todayStart.getUTCDate() - 1);

  const [orderBreakdown, collections, commission, todayStatusRows] = await Promise.all([
    Order.aggregate([
      {
        $match: {
          restaurantId,
          createdAt: { $gte: start, $lt: end },
          status: { $ne: "CANCELLED" },
          $or: [
            { paymentMethod: PAYMENT_METHOD.COD },
            { paymentMethod: PAYMENT_METHOD.STRIPE, paymentStatus: PAYMENT_STATUS.PAID }
          ]
        }
      },
      {
        $facet: {
          daily: [{
            $group: {
              _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } },
              orderSalesCents: { $sum: "$subtotal" },
              orderCount: { $sum: 1 }
            }
          }],
          paymentMethods: [{
            $group: {
              _id: "$paymentMethod",
              orderCount: { $sum: 1 },
              orderValueCents: { $sum: { $add: ["$subtotal", { $ifNull: ["$deliveryFee", 0] }] } },
              outstandingCents: {
                $sum: {
                  $cond: [
                    { $and: [
                      { $eq: ["$paymentMethod", PAYMENT_METHOD.COD] },
                      { $in: ["$paymentStatus", [PAYMENT_STATUS.UNPAID, PAYMENT_STATUS.PENDING]] }
                    ] },
                    { $add: ["$subtotal", { $ifNull: ["$deliveryFee", 0] }] },
                    0
                  ]
                }
              }
            }
          }],
          orderTypes: [{
            $group: {
              _id: "$type",
              orderCount: { $sum: 1 },
              orderValueCents: { $sum: { $add: ["$subtotal", { $ifNull: ["$deliveryFee", 0] }] } }
            }
          }],
          salesByCategory: [
            { $unwind: "$items" },
            {
              $group: {
                _id: "$items.category",
                orderValueCents: {
                  $sum: { $ifNull: ["$items.lineTotal", { $multiply: ["$items.unitPrice", "$items.quantity"] }] }
                },
                unitsSold: { $sum: "$items.quantity" }
              }
            },
            { $sort: { orderValueCents: -1 } }
          ],
          topProducts: [
            { $unwind: "$items" },
            {
              $group: {
                _id: "$items.itemName",
                orderValueCents: {
                  $sum: { $ifNull: ["$items.lineTotal", { $multiply: ["$items.unitPrice", "$items.quantity"] }] }
                },
                unitsSold: { $sum: "$items.quantity" }
              }
            },
            { $sort: { orderValueCents: -1 } },
            { $limit: 5 }
          ],
          recentOrders: [
            { $sort: { createdAt: -1 } },
            { $limit: 5 },
            {
              $project: {
                _id: 1,
                status: 1,
                type: 1,
                paymentMethod: 1,
                totalCents: { $add: ["$subtotal", { $ifNull: ["$deliveryFee", 0] }] },
                createdAt: 1
              }
            }
          ]
        }
      }
    ]),
    PaymentHistory.aggregate([
      {
        $match: {
          eventType: {
            $in: [
              PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED,
              PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED,
              PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED
            ]
          },
          occurredAt: { $gte: start, $lt: end }
        }
      },
      { $lookup: { from: Order.collection.name, localField: "orderId", foreignField: "_id", as: "order" } },
      { $unwind: "$order" },
      { $match: { "order.restaurantId": restaurantId } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$occurredAt", timezone: "UTC" } },
          codCollectedCents: {
            $sum: {
              $cond: [
                { $in: ["$eventType", [PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED]] },
                "$amount",
                0
              ]
            }
          },
          cashReturnedCents: {
            $sum: {
              $cond: [{ $eq: ["$eventType", PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED] }, "$amount", 0]
            }
          }
        }
      }
    ]),
    getCommissionSummary(restaurantId, { from: start, to: end }),
    Order.aggregate([
      { $match: { restaurantId, createdAt: { $gte: todayStart, $lt: end } } },
      { $group: { _id: "$status", count: { $sum: 1 }, salesCents: { $sum: { $cond: [{ $ne: ["$status", "CANCELLED"] }, "$subtotal", 0] } } } }
    ])
  ]);
  const breakdown = orderBreakdown[0] ?? {
    daily: [],
    paymentMethods: [],
    orderTypes: [],
    salesByCategory: [],
    topProducts: [],
    recentOrders: []
  };
  type DailySalesEntry = { _id: string; orderSalesCents: number; orderCount: number };
  type PaymentMethodEntry = { _id: string; orderCount: number; orderValueCents: number; outstandingCents: number };
  type OrderTypeEntry = { _id: string; orderCount: number; orderValueCents: number };
  const salesByDate = new Map<string, DailySalesEntry>(
    breakdown.daily.map((entry: DailySalesEntry): [string, DailySalesEntry] => [entry._id, entry])
  );
  const collectionsByDate = new Map(collections.map((entry) => [entry._id, entry]));
  const paymentMethodsByName = new Map<string, PaymentMethodEntry>(
    breakdown.paymentMethods.map((entry: PaymentMethodEntry): [string, PaymentMethodEntry] => [entry._id, entry])
  );
  const orderTypesByName = new Map<string, OrderTypeEntry>(
    breakdown.orderTypes.map((entry: OrderTypeEntry): [string, OrderTypeEntry] => [entry._id, entry])
  );
  const series = Array.from({ length: days }, (_, index) => {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    return {
      date: key,
      orderSalesCents: salesByDate.get(key)?.orderSalesCents ?? 0,
      codCollectedCents: collectionsByDate.get(key)?.codCollectedCents ?? 0,
      cashReturnedCents: collectionsByDate.get(key)?.cashReturnedCents ?? 0,
      orderCount: salesByDate.get(key)?.orderCount ?? 0
    };
  });
  const paymentBreakdown = [PAYMENT_METHOD.COD, PAYMENT_METHOD.STRIPE].map((method) => {
    const entry = paymentMethodsByName.get(method);
    return {
      method,
      orderCount: entry?.orderCount ?? 0,
      orderValueCents: entry?.orderValueCents ?? 0,
      outstandingCents: entry?.outstandingCents ?? 0
    };
  });
  const orderTypeBreakdown = ["DELIVERY", "PICKUP"].map((orderType) => {
    const entry = orderTypesByName.get(orderType);
    return {
      orderType,
      orderCount: entry?.orderCount ?? 0,
      orderValueCents: entry?.orderValueCents ?? 0
    };
  });
  const todayStatusCounts = new Map<string, number>(todayStatusRows.map((row: { _id: string; count: number }) => [row._id, row.count]));
  const todayOrderCount = todayStatusRows.reduce((sum: number, row: { count: number }) => sum + row.count, 0);
  const todaySalesCents = todayStatusRows.reduce((sum: number, row: { salesCents: number }) => sum + row.salesCents, 0);
  const restaurantOrdersForRefunds = await Order.find({ restaurantId }).select("_id").sort({ createdAt: -1 }).limit(300).lean();
  const refunds = restaurantOrdersForRefunds.length
    ? await RefundRequest.find({ orderId: { $in: restaurantOrdersForRefunds.map((o) => o._id) } })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean()
    : [];

  return {
    periodDays: days,
    currency: "USD",
    totals: {
      orderSalesCents: series.reduce((total, day) => total + day.orderSalesCents, 0),
      codCollectedCents: series.reduce((total, day) => total + day.codCollectedCents, 0),
      cashReturnedCents: series.reduce((total, day) => total + day.cashReturnedCents, 0),
      codOutstandingCents: paymentBreakdown.find((entry) => entry.method === PAYMENT_METHOD.COD)?.outstandingCents ?? 0,
      orderCount: series.reduce((total, day) => total + day.orderCount, 0),
      commission: {
        commissionRatePercent: commission.commissionRatePercent,
        grossEligibleSubtotalCents: commission.grossEligibleSubtotalCents,
        refundedEligibleSubtotalCents: commission.refundedEligibleSubtotalCents,
        netEligibleSubtotalCents: commission.netEligibleSubtotalCents,
        earnedCommissionCents: commission.earnedCommissionCents,
        reversedCommissionCents: commission.reversedCommissionCents,
        payableCommissionCents: commission.payableCommissionCents
      }
    },
    today: {
      orderCount: todayOrderCount,
      pendingCount: todayStatusCounts.get("PLACED") ?? 0,
      preparingCount: (todayStatusCounts.get("ACCEPTED") ?? 0) + (todayStatusCounts.get("PREPARING") ?? 0),
      readyCount: todayStatusCounts.get("READY") ?? 0,
      completedCount: (todayStatusCounts.get("COMPLETED") ?? 0) + (todayStatusCounts.get("DELIVERED") ?? 0),
      salesCents: todaySalesCents
    },
    paymentBreakdown,
    orderTypeBreakdown,
    salesByCategory: breakdown.salesByCategory.map((entry: { _id: string | null; orderValueCents: number; unitsSold: number }) => ({
      category: entry._id || "Uncategorized",
      orderValueCents: entry.orderValueCents,
      unitsSold: entry.unitsSold
    })),
    topProducts: breakdown.topProducts.map((entry: { _id: string; orderValueCents: number; unitsSold: number }) => ({
      name: entry._id,
      orderValueCents: entry.orderValueCents,
      unitsSold: entry.unitsSold
    })),
    recentOrders: breakdown.recentOrders.map((entry: {
      _id: mongoose.Types.ObjectId;
      status: string;
      type: "DELIVERY" | "PICKUP";
      paymentMethod: "COD" | "STRIPE";
      totalCents: number;
      createdAt: Date;
    }) => ({
      id: entry._id.toString(),
      status: entry.status,
      type: entry.type,
      paymentMethod: entry.paymentMethod,
      totalCents: entry.totalCents,
      createdAt: entry.createdAt
    })),
    refunds: refunds.map((r) => ({
      id: r._id.toString(),
      orderId: r.orderId.toString(),
      orderReference: r.orderId.toString().slice(-8).toUpperCase(),
      amountCents: r.amount,
      reason: r.reason,
      status: r.status,
      reviewReason: r.reviewReason ?? null,
      createdAt: r.createdAt
    })),
    series
  };
}

export async function getOwnedRestaurantSales(ownerId: string, days: 7 | 30) {
  const { restaurant } = await ownedRestaurant(ownerId);
  return getRestaurantSales(restaurant._id, days);
}

export async function getAdminRestaurantSales(restaurantId: string, days: 7 | 30) {
  const restaurant = await restaurantById(restaurantId);
  return getRestaurantSales(restaurant._id, days);
}

async function updateRestaurantOrderStatus(
  restaurant: { _id: mongoose.Types.ObjectId },
  actorId: string,
  actorRole: "RESTAURANT_OWNER" | "RESTAURANT" | "SUPER_ADMIN",
  orderId: string,
  status: unknown,
  estimatedPrepMinutes?: unknown
) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  if (typeof status !== "string" || !["ACCEPTED", "PREPARING", "READY", "CANCELLED"].includes(status)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order status is invalid.", ["status"]);
  }
  let parsedPrepMinutes: number | undefined;
  if (estimatedPrepMinutes !== undefined && estimatedPrepMinutes !== null && estimatedPrepMinutes !== "") {
    const num = Number(estimatedPrepMinutes);
    if (!Number.isSafeInteger(num) || num < 1 || num > 180) {
      throw new RiderError(400, "VALIDATION_ERROR", "estimatedPrepMinutes must be an integer between 1 and 180.", ["estimatedPrepMinutes"]);
    }
    parsedPrepMinutes = num;
  }
  const order = await Order.findOne({ _id: orderId, restaurantId: restaurant._id });
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");

  let didChangeStatus = false;
  let updatedOrderDoc = order;
  if (order.status !== status) {
    const allowed = ORDER_TRANSITIONS[order.status] ?? [];
    if (!allowed.includes(status)) throw new RiderError(409, "INVALID_STATUS_TRANSITION", `Order cannot transition from ${order.status} to ${status}.`);
    const transitionedAt = new Date();
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, restaurantId: restaurant._id, status: order.status, cancellationLock: { $exists: false } },
      {
        $set: { status, ...(parsedPrepMinutes !== undefined ? { estimatedPrepMinutes: parsedPrepMinutes } : {}) },
        $push: {
          statusHistory: {
            previousStatus: order.status,
            newStatus: status,
            actorId: new mongoose.Types.ObjectId(actorId),
            actorRole,
            at: transitionedAt
          }
        }
      },
      { new: true, runValidators: true }
    );
    if (!updated) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Order status changed while being updated.");
    order.status = updated.status;
    order.statusHistory = updated.statusHistory;
    order.estimatedPrepMinutes = updated.estimatedPrepMinutes;
    updatedOrderDoc = updated;
    didChangeStatus = true;
  } else if (parsedPrepMinutes !== undefined) {
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, restaurantId: restaurant._id },
      { $set: { estimatedPrepMinutes: parsedPrepMinutes } },
      { new: true }
    );
    if (updated) {
      order.estimatedPrepMinutes = updated.estimatedPrepMinutes;
      updatedOrderDoc = updated;
    }
  }

  const notifyPromise = didChangeStatus
    ? notifySafely(`restaurant-order-status:${order._id}:${status}`, () => notifyRestaurantOrderStatus(order._id, status))
    : Promise.resolve();
  const loyaltyPromise = didChangeStatus && status === "COMPLETED"
    ? earnCompletedOrderPoints(updatedOrderDoc).catch(() => undefined)
    : Promise.resolve();
  const needsDeliveryAssignment = ["ACCEPTED", "PREPARING", "READY"].includes(order.status) && order.type === "DELIVERY";
  const deliveryPromise = needsDeliveryAssignment
    ? Delivery.findOne({ orderId: order._id })
        .select("_id assignmentStatus deliveryStatus pickedUpAt startedAt assignedRiderId")
        .lean()
        .then(async (existingDelivery) => {
          if (!existingDelivery) {
            throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Delivery record is missing for this delivery order.");
          }
          if (existingDelivery.assignmentStatus !== "ACCEPTED" && existingDelivery.assignmentStatus !== "OFFERED") {
            await initiateAssignment(existingDelivery._id.toString());
            return Delivery.findById(existingDelivery._id)
              .select("deliveryStatus pickedUpAt startedAt assignedRiderId")
              .lean();
          }
          return existingDelivery;
        })
    : order.type === "DELIVERY"
      ? Delivery.findOne({ orderId: order._id })
          .select("deliveryStatus pickedUpAt startedAt assignedRiderId")
          .lean()
      : Promise.resolve(null);
  const collectionPromise = order.paymentMethod === PAYMENT_METHOD.COD
    ? PaymentHistory.findOne({
        orderId: order._id,
        eventType: { $in: [PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED] }
      }).sort({ occurredAt: 1 }).lean()
    : Promise.resolve(null);

  const [, , delivery, collection] = await Promise.all([
    notifyPromise,
    loyaltyPromise,
    deliveryPromise,
    collectionPromise
  ]);

  return orderSummary(order, collection ?? undefined, undefined, delivery ?? undefined);
}

export async function updateOwnedRestaurantOrderStatus(
  ownerId: string,
  orderId: string,
  status: unknown,
  estimatedPrepMinutes?: unknown
) {
  const { restaurant, ownerRole } = await ownedRestaurant(ownerId);
  return updateRestaurantOrderStatus(restaurant, ownerId, ownerRole, orderId, status, estimatedPrepMinutes);
}

export async function exportOwnedRestaurantFinancialCsv(ownerId: string): Promise<string> {
  const { restaurant } = await ownedRestaurant(ownerId);
  const [orders, payouts, commission] = await Promise.all([
    Order.find({
      restaurantId: restaurant._id,
      $or: [
        { paymentMethod: PAYMENT_METHOD.COD },
        { paymentMethod: PAYMENT_METHOD.STRIPE, paymentStatus: PAYMENT_STATUS.PAID }
      ]
    }).sort({ createdAt: -1 }).limit(500).lean(),
    RestaurantPayoutRequest.find({ restaurantId: restaurant._id }).sort({ requestedAt: -1 }).limit(200).lean(),
    getCommissionSummary(restaurant._id)
  ]);

  const csvCell = (value: unknown): string => {
    const raw = value === null || value === undefined ? "" : String(value);
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, "\"\"")}"`;
  };
  const rows: unknown[][] = [
    ["RecordType", "Reference", "Status", "Method", "SubtotalUSD", "DeliveryFeeUSD", "CommissionOrPayoutUSD", "Date"],
    [
      "COMMISSION_SUMMARY",
      restaurant.name,
      `${commission.commissionRatePercent}%`,
      "USD",
      (commission.netEligibleSubtotalCents / 100).toFixed(2),
      "0.00",
      (commission.payableCommissionCents / 100).toFixed(2),
      new Date().toISOString()
    ],
    ...orders.map((o) => [
      "ORDER",
      o._id.toString().slice(-8).toUpperCase(),
      o.status,
      o.paymentMethod,
      (o.subtotal / 100).toFixed(2),
      ((o.deliveryFee ?? 0) / 100).toFixed(2),
      (Math.round((o.subtotal * (restaurant.commissionRate ?? 5)) / 100) / 100).toFixed(2),
      o.createdAt?.toISOString?.() ?? ""
    ]),
    ...payouts.map((p) => [
      "PAYOUT",
      p.payoutReference || p._id.toString().slice(-8).toUpperCase(),
      p.status,
      p.payoutMethod || "REQUEST",
      "0.00",
      "0.00",
      (p.amountCents / 100).toFixed(2),
      p.requestedAt?.toISOString?.() ?? ""
    ])
  ];
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
}

export async function updateAdminRestaurantOrderStatus(
  restaurantId: string,
  administratorId: string,
  orderId: string,
  status: unknown
) {
  const restaurant = await restaurantById(restaurantId);
  return updateRestaurantOrderStatus(restaurant, administratorId, "SUPER_ADMIN", orderId, status);
}

export async function getOwnedRestaurantLiveMap(ownerId: string) {
  const { restaurant } = await ownedRestaurant(ownerId);
  const orders = await Order.find({
    restaurantId: restaurant._id,
    type: "DELIVERY",
    status: { $in: ["PLACED", "ACCEPTED", "PREPARING", "READY"] },
    $or: [
      { paymentMethod: { $ne: PAYMENT_METHOD.STRIPE } },
      { paymentStatus: { $in: [PAYMENT_STATUS.PAID, PAYMENT_STATUS.REFUNDED, PAYMENT_STATUS.PARTIALLY_REFUNDED] } }
    ]
  })
    .select("_id status paymentMethod paymentStatus createdAt branchName branchAddress branchLocation deliveryAddressSnapshot")
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  const orderIds = orders.map((o) => o._id);
  const now = new Date();
  const [deliveries, customerLocations] = orderIds.length
    ? await Promise.all([
        Delivery.find({
          orderId: { $in: orderIds },
          restaurantId: restaurant._id,
          isActive: true,
          deliveryStatus: { $nin: ["DELIVERED", "FAILED", "CANCELLED"] }
        })
          .select("_id orderId deliveryStatus assignmentStatus assignedRiderId riderLocationSharingEnabled riderLocationConsentAt +riderLocation")
          .lean(),
        CustomerDeliveryLocation.find({ orderId: { $in: orderIds }, expiresAt: { $gt: now } })
          .select("orderId +location")
          .lean()
      ])
    : [[], []];

  const riderIds = [...new Set(deliveries.map((d) => d.assignedRiderId?.toString()).filter((id): id is string => Boolean(id)))];
  const riders = riderIds.length
    ? await RiderProfile.find({ _id: { $in: riderIds } }).select("_id userId name status availabilityStatus vehicleType vehicleMakeModel vehicleColor").lean()
    : [];
  const riderUsers = riders.length
    ? await User.find({ _id: { $in: riders.map((r) => r.userId) } }).select("_id status emailVerified").lean()
    : [];

  const deliveryByOrder = new Map(deliveries.map((d) => [d.orderId.toString(), d]));
  const customerLocByOrder = new Map(customerLocations.map((c) => [c.orderId.toString(), c]));
  const riderById = new Map(riders.map((r) => [r._id.toString(), r]));
  const userById = new Map(riderUsers.map((u) => [u._id.toString(), u]));

  return {
    restaurant: {
      id: restaurant._id.toString(),
      name: restaurant.name,
      address: restaurant.address,
      location: restaurant.location?.coordinates?.length === 2
        ? { longitude: restaurant.location.coordinates[0], latitude: restaurant.location.coordinates[1] }
        : null
    },
    activeOrders: orders.map((order) => {
      const delivery = deliveryByOrder.get(order._id.toString());
      const rider = delivery?.assignedRiderId ? riderById.get(delivery.assignedRiderId.toString()) : undefined;
      const riderUser = rider ? userById.get(rider.userId.toString()) : undefined;
      const locPoint = delivery?.riderLocation;
      const locUpdatedAt = locPoint?.updatedAt instanceof Date ? locPoint.updatedAt : null;
      const customerLoc = customerLocByOrder.get(order._id.toString());
      const snapshotCoords =
        typeof (order as any).deliveryAddressSnapshot?.latitude === "number" &&
        typeof (order as any).deliveryAddressSnapshot?.longitude === "number"
          ? {
              longitude: Number((order as any).deliveryAddressSnapshot.longitude),
              latitude: Number((order as any).deliveryAddressSnapshot.latitude)
            }
          : null;
      const deliveryPoint = customerLoc?.location?.coordinates?.length === 2
        ? { longitude: customerLoc.location.coordinates[0], latitude: customerLoc.location.coordinates[1] }
        : snapshotCoords;
      const trackingStage =
        delivery && ["PICKED_UP", "OUT_FOR_DELIVERY"].includes(delivery.deliveryStatus)
          ? "STAGE_B_TO_CUSTOMER"
          : delivery?.deliveryStatus === "ACCEPTED"
            ? "STAGE_A_TO_RESTAURANT"
            : "AWAITING_ASSIGNMENT";
      const orderBranchLocation =
        order.branchLocation?.latitude != null && order.branchLocation?.longitude != null
          ? { longitude: order.branchLocation.longitude, latitude: order.branchLocation.latitude }
          : null;
      const isFreshLocation = Boolean(
        delivery &&
        delivery.assignmentStatus === "ACCEPTED" &&
        delivery.riderLocationSharingEnabled === true &&
        delivery.riderLocationConsentAt instanceof Date &&
        rider?.status === "APPROVED" &&
        rider.availabilityStatus === "BUSY" &&
        riderUser?.status === "ACTIVE" &&
        riderUser.emailVerified === true &&
        locPoint?.coordinates?.length === 2 &&
        locUpdatedAt
      );

      return {
        orderId: order._id.toString(),
        orderReference: order._id.toString().slice(-8).toUpperCase(),
        orderStatus: order.status,
        deliveryId: delivery?._id.toString() ?? null,
        deliveryStatus: delivery?.deliveryStatus ?? null,
        assignmentStatus: delivery?.assignmentStatus ?? null,
        trackingStage,
        branchLocation: orderBranchLocation,
        deliveryLocation: deliveryPoint,
        rider: rider && delivery?.assignmentStatus === "ACCEPTED" ? {
          id: rider._id.toString(),
          name: rider.name,
          vehicleType: rider.vehicleType ?? null,
          vehicleMakeModel: rider.vehicleMakeModel ?? null,
          vehicleColor: rider.vehicleColor ?? null
        } : null,
        riderLocation: isFreshLocation && locPoint && locUpdatedAt ? {
          longitude: locPoint.coordinates[0],
          latitude: locPoint.coordinates[1],
          updatedAt: locUpdatedAt.toISOString()
        } : null,
        createdAt: order.createdAt
      };
    })
  };
}

import { DELIVERY_STATUS } from "../constants/deliveryStatus";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { RiderError } from "../utils/riderErrors";
import { getRiderCashLedger } from "./riderCashReturnService";

export type RiderEarningsPeriod = "7d" | "30d" | "all";

async function requireRider(userId: string) {
  const user = await User.findById(userId).select("role status emailVerified").lean();
  if (!user || user.role !== "RIDER" || user.status !== "ACTIVE" || !user.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified rider account is required.");
  }
  const profile = await RiderProfile.findOne({ userId: user._id }).select("_id name email status").lean();
  if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider profile was not found.");
  return profile;
}

export async function getRiderEarningsSummary(userId: string, periodInput?: unknown) {
  const profile = await requireRider(userId);
  const period: RiderEarningsPeriod = periodInput === "7d" ? "7d" : periodInput === "all" ? "all" : "30d";
  const since = period === "all"
    ? null
    : new Date(Date.now() - (period === "7d" ? 7 : 30) * 24 * 60 * 60 * 1000);

  const dateFilter = since ? { updatedAt: { $gte: since } } : {};
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const [deliveries, ledger] = await Promise.all([
    Delivery.find({
      assignedRiderId: profile._id,
      ...dateFilter
    })
      .select("_id orderId restaurantId deliveryStatus deliveredAt cancelledAt acceptedAt updatedAt failureReason")
      .sort({ deliveredAt: -1, updatedAt: -1 })
      .limit(200)
      .lean(),
    getRiderCashLedger(userId)
  ]);
  const todayRows = await Delivery.aggregate([
    {
      $match: {
        assignedRiderId: profile._id,
        deliveryStatus: DELIVERY_STATUS.DELIVERED,
        deliveredAt: { $gte: todayStart }
      }
    },
    { $lookup: { from: Order.collection.name, localField: "orderId", foreignField: "_id", as: "order" } },
    { $unwind: { path: "$order", preserveNullAndEmptyArrays: true } },
    {
      $group: {
        _id: null,
        deliveredCount: { $sum: 1 },
        deliveryFeesCents: { $sum: { $ifNull: ["$order.deliveryFee", 0] } }
      }
    }
  ]);

  const orderIds = deliveries.map((d) => d.orderId);
  const restaurantIds = deliveries.map((d) => d.restaurantId);
  const [orders, restaurants] = orderIds.length
    ? await Promise.all([
        Order.find({ _id: { $in: orderIds } }).select("_id subtotal deliveryFee platformFeeCents taxCents discountCents paymentMethod status").lean(),
        Restaurant.find({ _id: { $in: restaurantIds } }).select("_id name").lean()
      ])
    : [[], []];

  const orderTotalCents = (o: any) =>
    Math.max(0, Number(o?.subtotal ?? 0) + Number(o?.deliveryFee ?? 0) + Number(o?.platformFeeCents ?? 0) + Number(o?.taxCents ?? 0) - Number(o?.discountCents ?? 0));

  const orderById = new Map(orders.map((o) => [o._id.toString(), o]));
  const restaurantById = new Map(restaurants.map((r) => [r._id.toString(), r]));

  const deliveredTrips = deliveries.filter((d) => d.deliveryStatus === DELIVERY_STATUS.DELIVERED);
  const failedTrips = deliveries.filter((d) => d.deliveryStatus === DELIVERY_STATUS.FAILED);
  const cancelledTrips = deliveries.filter((d) => d.deliveryStatus === DELIVERY_STATUS.CANCELLED);

  let deliveryFeesCents = 0;
  let totalOrderVolumeCents = 0;

  const recentDeliveries = deliveredTrips.slice(0, 50).map((d) => {
    const order = orderById.get(d.orderId.toString());
    const restaurant = restaurantById.get(d.restaurantId.toString());
    const fee = Math.max(0, Number(order?.deliveryFee ?? 0));
    const total = order ? orderTotalCents(order) : 0;
    deliveryFeesCents += fee;
    totalOrderVolumeCents += total;
    return {
      deliveryId: d._id.toString(),
      orderReference: d.orderId.toString().slice(-8).toUpperCase(),
      restaurantName: restaurant?.name ?? "Restaurant",
      paymentMethod: order?.paymentMethod ?? "COD",
      deliveryFeeCents: fee,
      orderTotalCents: total,
      deliveredAt: d.deliveredAt ?? d.updatedAt
    };
  });

  // Ensure any delivered trips past slice(50) also contribute to exact totals
  for (const d of deliveredTrips.slice(50)) {
    const order = orderById.get(d.orderId.toString());
    deliveryFeesCents += Math.max(0, Number(order?.deliveryFee ?? 0));
    totalOrderVolumeCents += order ? orderTotalCents(order) : 0;
  }

  return {
    period,
    currency: "USD" as const,
    today: {
      deliveredCount: todayRows[0]?.deliveredCount ?? 0,
      deliveryFeesCents: todayRows[0]?.deliveryFeesCents ?? 0
    },
    summary: {
      deliveredCount: deliveredTrips.length,
      failedCount: failedTrips.length,
      cancelledCount: cancelledTrips.length,
      deliveryFeesCents,
      averageFeeCents: deliveredTrips.length > 0 ? Math.round(deliveryFeesCents / deliveredTrips.length) : 0,
      totalOrderVolumeCents,
      codCollectedCents: ledger.summary.totalCollected,
      cashReturnedConfirmedCents: ledger.summary.confirmedReturns,
      cashPendingReturnsCents: ledger.summary.pendingReturns,
      cashAvailableToReturnCents: ledger.summary.available
    },
    recentDeliveries
  };
}

export async function exportRiderFinancialCsv(userId: string): Promise<string> {
  const profile = await requireRider(userId);
  const [earnings, ledger] = await Promise.all([
    getRiderEarningsSummary(userId, "all"),
    getRiderCashLedger(userId)
  ]);

  const csvCell = (value: unknown): string => {
    const raw = value === null || value === undefined ? "" : String(value);
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, "\"\"")}"`;
  };

  const rows: unknown[][] = [
    ["RecordType", "Reference", "StatusOrMethod", "RestaurantOrNote", "AmountCents", "Timestamp"],
    [
      "SUMMARY",
      profile.name,
      `${earnings.summary.deliveredCount} delivered`,
      `Available COD ${earnings.summary.cashAvailableToReturnCents}c`,
      earnings.summary.deliveryFeesCents,
      new Date().toISOString()
    ],
    ...earnings.recentDeliveries.map((trip) => [
      "DELIVERY_FEE",
      trip.orderReference,
      trip.paymentMethod,
      trip.restaurantName,
      trip.deliveryFeeCents,
      trip.deliveredAt ? new Date(trip.deliveredAt).toISOString() : ""
    ]),
    ...ledger.returns.map((ret) => [
      "CASH_RETURN",
      ret.id.slice(-8).toUpperCase(),
      ret.status,
      ret.note || "Cash settlement",
      ret.amount,
      ret.submittedAt ? new Date(ret.submittedAt).toISOString() : ""
    ])
  ];

  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

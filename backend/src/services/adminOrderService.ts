import mongoose from "mongoose";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { Delivery } from "../models/Delivery";
import { OrderCancellationHistory } from "../models/OrderCancellationHistory";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { RiderError } from "../utils/riderErrors";
import { getAdminPaymentDetails } from "./adminPaymentService";
import { getOrderLifecycle } from "./orderTimelineService";
import { payableAmount } from "./paymentService";

const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "READY", "COMPLETED", "DELIVERED", "CANCELLED"];

function parseInteger(value: unknown, fallback: number, field: string, maximum: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be an integer between 1 and ${maximum}.`, [field]);
  }
  return parsed;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readQuery(input: Record<string, unknown>) {
  const unsupported = Object.keys(input).filter((key) => !["page", "limit", "search", "status"].includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Query contains unsupported parameters.", unsupported);
  const page = parseInteger(input.page, 1, "page", 100_000);
  const limit = parseInteger(input.limit, 20, "limit", 100);
  const search = input.search === undefined ? "" : typeof input.search === "string" ? input.search.trim() : null;
  if (search === null || search.length > 80) throw new RiderError(400, "VALIDATION_ERROR", "Search must be a string of at most 80 characters.", ["search"]);
  const status = input.status === undefined ? undefined : typeof input.status === "string" ? input.status : null;
  if (status === null || (status && !ORDER_STATUSES.includes(status))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order status filter is invalid.", ["status"]);
  }
  return { page, limit, search, status };
}

function canAdminCancel(order: any, delivery: any): boolean {
  if (!["PLACED", "ACCEPTED", "PREPARING", "READY"].includes(order.status)) return false;
  if (order.type === "PICKUP") return true;
  return !delivery?.pickedUpAt && !delivery?.startedAt &&
    !["PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERED"].includes(delivery?.deliveryStatus);
}

function cancellationDto(record: any) {
  if (!record) return null;
  return {
    id: record._id.toString(),
    orderId: record.orderId.toString(),
    orderReference: record.orderReference,
    previousOrderStatus: record.previousOrderStatus,
    newOrderStatus: record.newOrderStatus,
    actorId: record.actorId.toString(),
    actorRole: record.actorRole,
    reason: record.reason,
    occurredAt: record.occurredAt,
    restaurantId: record.restaurantId.toString(),
    deliveryId: record.deliveryId?.toString() ?? null,
    deliveryStatusAtCancellation: record.deliveryStatusAtCancellation ?? null,
    assignmentStatusAtCancellation: record.assignmentStatusAtCancellation ?? null,
    assignedRiderId: record.assignedRiderId?.toString() ?? null,
    paymentMethod: record.paymentMethod,
    paymentStatusAtCancellation: record.paymentStatusAtCancellation ?? null,
    cashReturnStatusAtCancellation: record.cashReturnStatusAtCancellation,
    confirmNotHandedOff: record.confirmNotHandedOff === true
  };
}

export async function listAdminOrders(input: Record<string, unknown>) {
  const query = readQuery(input);
  const match = query.status ? { status: query.status } : {};
  const pipeline: mongoose.PipelineStage[] = [
    { $match: match },
    { $addFields: { orderReference: { $toUpper: { $substrBytes: [{ $toString: "$_id" }, 16, 8] } } } },
    ...(query.search
      ? [{ $match: { $or: [
          { orderReference: { $regex: escapeRegex(query.search), $options: "i" } },
          { couponCode: { $regex: escapeRegex(query.search), $options: "i" } }
        ] } }]
      : []),
    { $sort: { createdAt: -1, _id: -1 } },
    { $facet: {
      metadata: [{ $count: "total" }],
      orders: [{ $skip: (query.page - 1) * query.limit }, { $limit: query.limit }]
    } }
  ];
  const [result] = await Order.aggregate(pipeline);
  const orders = result?.orders ?? [];
  const ids = orders.map((order: any) => order._id);
  const [restaurants, deliveries, cancellationRecords, paymentEvents] = await Promise.all([
    ids.length ? Restaurant.find({ _id: { $in: orders.map((order: any) => order.restaurantId) } }).select("name").lean() : [],
    ids.length ? Delivery.find({ orderId: { $in: ids } }).select("orderId deliveryStatus assignmentStatus assignedRiderId pickedUpAt startedAt deliveredAt").lean() : [],
    ids.length ? OrderCancellationHistory.find({ orderId: { $in: ids } }).lean() : [],
    ids.length ? PaymentHistory.find({
      orderId: { $in: ids },
      eventType: { $in: [
        PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED,
        PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED,
        PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED,
        PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED
      ] }
    }).sort({ occurredAt: 1 }).lean() : []
  ]);
  const restaurantById = new Map(restaurants.map((item) => [item._id.toString(), item.name]));
  const deliveryByOrder = new Map(deliveries.map((item) => [item.orderId.toString(), item]));
  const cancellationByOrder = new Map(cancellationRecords.map((item) => [item.orderId.toString(), item]));
  const eventsByOrder = new Map<string, any[]>();
  for (const event of paymentEvents) {
    const key = event.orderId.toString();
    eventsByOrder.set(key, [...(eventsByOrder.get(key) ?? []), event]);
  }
  const rows = orders.map((order: any) => {
    const orderId = order._id.toString();
    const delivery = deliveryByOrder.get(orderId);
    const events = eventsByOrder.get(orderId) ?? [];
    const collection = events.find((event) =>
      event.eventType === PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED ||
      event.eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
    );
    const returned = events.find((event) => event.eventType === PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED);
    const storedPaymentStatus = order.paymentStatus ?? PAYMENT_STATUS.PENDING;
    return {
      id: orderId,
      orderReference: orderId.slice(-8).toUpperCase(),
      restaurantId: order.restaurantId.toString(),
      restaurantName: restaurantById.get(order.restaurantId.toString()) ?? "Restaurant unavailable",
      status: order.status,
      type: order.type,
      itemCount: order.items.reduce((sum: number, item: any) => sum + item.quantity, 0),
      total: payableAmount(order),
      discountCents: order.discountCents ?? 0,
      couponCode: order.couponCode ?? null,
      paymentMethod: order.paymentMethod,
      paymentStatus: returned ? PAYMENT_STATUS.REFUNDED
        : collection ? PAYMENT_STATUS.PAID
          : order.paymentMethod === PAYMENT_METHOD.COD && storedPaymentStatus === PAYMENT_STATUS.PAID ? "UNVERIFIED" : storedPaymentStatus,
      collectionStatus: order.paymentMethod !== PAYMENT_METHOD.COD
        ? "NOT_APPLICABLE"
        : collection ? "COLLECTED" : order.status === "CANCELLED" ? "NOT_APPLICABLE" : storedPaymentStatus === PAYMENT_STATUS.PAID ? "UNVERIFIED" : "OUTSTANDING",
      cashReturnStatus: returned ? "RETURNED" : collection && order.status === "CANCELLED" ? "RETURN_DUE" : "NOT_REQUIRED",
      returnedAmount: returned?.amount ?? null,
      returnedAt: returned?.occurredAt ?? null,
      deliveryStatus: delivery?.deliveryStatus ?? null,
      assignmentStatus: delivery?.assignmentStatus ?? null,
      pickedUpAt: delivery?.pickedUpAt ?? null,
      cancellation: cancellationDto(cancellationByOrder.get(orderId)),
      canCancel: canAdminCancel(order, delivery),
      requiresNotHandedOffConfirmation: order.type === "PICKUP" && order.status === "READY",
      createdAt: order.createdAt
    };
  });
  const total = result?.metadata?.[0]?.total ?? 0;
  return {
    orders: rows,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
      hasNextPage: query.page * query.limit < total,
      hasPreviousPage: query.page > 1
    }
  };
}

export async function getAdminOrderDetails(orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  const order = await Order.findById(orderId).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  const rawOrder = await Order.collection.findOne({ _id: order._id });
  const [restaurant, lifecycle, payment] = await Promise.all([
    Restaurant.findById(order.restaurantId).select("name").lean(),
    getOrderLifecycle(order, "SUPER_ADMIN"),
    getAdminPaymentDetails(orderId)
  ]);
  const { delivery, cancellation, timeline } = lifecycle;
  return {
    id: order._id.toString(),
    orderReference: order._id.toString().slice(-8).toUpperCase(),
    customerId: order.customerId.toString(),
    restaurantId: order.restaurantId.toString(),
    restaurantName: restaurant?.name ?? "Restaurant unavailable",
    status: order.status,
    type: order.type,
    items: order.items.map((item, index) => ({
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
      itemDiscountCents: (rawOrder?.items?.[index] && Object.prototype.hasOwnProperty.call(rawOrder.items[index], "itemDiscountCents"))
        ? (typeof item.itemDiscountCents === "number" ? item.itemDiscountCents : 0)
        : null,
      itemDiscountCentsRecorded: Boolean(
        rawOrder?.items?.[index] &&
        Object.prototype.hasOwnProperty.call(rawOrder.items[index], "itemDiscountCents")
      ),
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
    createdAt: order.createdAt,
    delivery: delivery ? {
      deliveryStatus: delivery.deliveryStatus,
      assignmentStatus: delivery.assignmentStatus,
      pickedUpAt: delivery.pickedUpAt,
      startedAt: delivery.startedAt,
      deliveredAt: delivery.deliveredAt,
      cancelledAt: delivery.cancelledAt,
      failureReason: delivery.failureReason
    } : null,
    payment,
    cancellation: cancellationDto(cancellation),
    timeline,
    canCancel: canAdminCancel(order, delivery),
    requiresNotHandedOffConfirmation: order.type === "PICKUP" && order.status === "READY"
  };
}

export async function getAdminLiveMap() {
  const now = new Date();
  const nowMs = now.getTime();
  const deliveries = await Delivery.find({
    isActive: true,
    deliveryStatus: { $nin: ["DELIVERED", "FAILED", "CANCELLED"] }
  })
    .select("_id orderId restaurantId deliveryStatus assignmentStatus assignedRiderId riderLocationSharingEnabled riderLocationConsentAt +riderLocation")
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  const orderIds = deliveries.map((d) => d.orderId);
  const restaurantIds = [...new Set(deliveries.map((d) => d.restaurantId.toString()))];
  const [orders, restaurants, activeRiderProfiles, consentedLocations] = await Promise.all([
    orderIds.length ? Order.find({ _id: { $in: orderIds } }).select("_id status type branchName branchAddress branchLocation deliveryAddressSnapshot").lean() : [],
    restaurantIds.length ? Restaurant.find({ _id: { $in: restaurantIds } }).select("_id name address location").lean() : [],
    RiderProfile.find({ status: "APPROVED", availabilityStatus: { $in: ["ONLINE", "BUSY"] } })
      .select("_id userId name availabilityStatus vehicleType vehicleMakeModel availabilityLocationSharingEnabled availabilityLocationConsentAt +availabilityLocation")
      .limit(100)
      .lean(),
    orderIds.length
      ? CustomerDeliveryLocation.find({ orderId: { $in: orderIds }, expiresAt: { $gt: now } }).select("orderId +location").lean()
      : []
  ]);

  const riderUserIds = activeRiderProfiles.map((r) => r.userId);
  const riderUsers = riderUserIds.length
    ? await User.find({ _id: { $in: riderUserIds } }).select("_id status emailVerified").lean()
    : [];

  const orderById = new Map(orders.map((o) => [o._id.toString(), o]));
  const restaurantById = new Map(restaurants.map((r) => [r._id.toString(), r]));
  const riderById = new Map(activeRiderProfiles.map((r) => [r._id.toString(), r]));
  const userById = new Map(riderUsers.map((u) => [u._id.toString(), u]));
  const consentedLocationByOrderId = new Map(consentedLocations.map((c) => [c.orderId.toString(), c]));

  return {
    activeDeliveries: deliveries.map((delivery) => {
      const order = orderById.get(delivery.orderId.toString());
      const restaurant = restaurantById.get(delivery.restaurantId.toString());
      const rider = delivery.assignedRiderId ? riderById.get(delivery.assignedRiderId.toString()) : undefined;
      const riderUser = rider ? userById.get(rider.userId.toString()) : undefined;
      const locPoint = delivery.riderLocation;
      const locUpdatedAt = locPoint?.updatedAt instanceof Date ? locPoint.updatedAt : null;
      const consented = consentedLocationByOrderId.get(delivery.orderId.toString());
      const snapshotCoords =
        typeof (order as any)?.deliveryAddressSnapshot?.latitude === "number" &&
        typeof (order as any)?.deliveryAddressSnapshot?.longitude === "number"
          ? {
              longitude: Number((order as any).deliveryAddressSnapshot.longitude),
              latitude: Number((order as any).deliveryAddressSnapshot.latitude)
            }
          : null;
      const deliveryLocation = consented?.location?.coordinates?.length === 2
        ? { longitude: consented.location.coordinates[0], latitude: consented.location.coordinates[1] }
        : snapshotCoords;
      const trackingStage =
        ["PICKED_UP", "OUT_FOR_DELIVERY"].includes(delivery.deliveryStatus)
          ? "STAGE_B_TO_CUSTOMER"
          : delivery.deliveryStatus === "ACCEPTED"
            ? "STAGE_A_TO_RESTAURANT"
            : "AWAITING_ASSIGNMENT";
      const branchLocation =
        order?.branchLocation?.latitude != null && order?.branchLocation?.longitude != null
          ? { longitude: order.branchLocation.longitude, latitude: order.branchLocation.latitude }
          : restaurant?.location?.coordinates?.length === 2
            ? { longitude: restaurant.location.coordinates[0], latitude: restaurant.location.coordinates[1] }
            : null;
      const isFreshRiderLoc = Boolean(
        delivery.assignmentStatus === "ACCEPTED" &&
        delivery.riderLocationSharingEnabled === true &&
        delivery.riderLocationConsentAt instanceof Date &&
        rider?.availabilityStatus === "BUSY" &&
        riderUser?.status === "ACTIVE" &&
        riderUser.emailVerified === true &&
        locPoint?.coordinates?.length === 2 &&
        locUpdatedAt &&
        nowMs - locUpdatedAt.getTime() <= 10 * 60 * 1000
      );

      return {
        deliveryId: delivery._id.toString(),
        orderId: delivery.orderId.toString(),
        orderReference: delivery.orderId.toString().slice(-8).toUpperCase(),
        orderStatus: order?.status ?? null,
        deliveryStatus: delivery.deliveryStatus,
        assignmentStatus: delivery.assignmentStatus,
        trackingStage,
        hasCustomerLocationConsent: Boolean(consented),
        deliveryLocation,
        restaurant: restaurant ? {
          id: restaurant._id.toString(),
          name: order?.branchName || restaurant.name,
          address: order?.branchAddress ?? restaurant.address,
          location: branchLocation
        } : null,
        rider: rider && delivery.assignmentStatus === "ACCEPTED" ? {
          id: rider._id.toString(),
          name: rider.name,
          availabilityStatus: rider.availabilityStatus,
          vehicleType: rider.vehicleType ?? null,
          vehicleMakeModel: rider.vehicleMakeModel ?? null
        } : null,
        riderLocation: isFreshRiderLoc && locPoint && locUpdatedAt ? {
          longitude: locPoint.coordinates[0],
          latitude: locPoint.coordinates[1],
          updatedAt: locUpdatedAt.toISOString()
        } : null
      };
    }),
    activeRiders: activeRiderProfiles
      .filter((rider) => {
        const u = userById.get(rider.userId.toString());
        return u?.status === "ACTIVE" && u.emailVerified === true;
      })
      .map((rider) => {
        const availLoc = rider.availabilityLocation;
        const availUpdatedAt = availLoc?.updatedAt instanceof Date ? availLoc.updatedAt : null;
        const isFresh = Boolean(
          rider.availabilityLocationSharingEnabled === true &&
          rider.availabilityLocationConsentAt instanceof Date &&
          availLoc?.coordinates?.length === 2 &&
          availUpdatedAt &&
          nowMs - availUpdatedAt.getTime() <= 10 * 60 * 1000
        );
        return {
          id: rider._id.toString(),
          name: rider.name,
          availabilityStatus: rider.availabilityStatus,
          vehicleType: rider.vehicleType ?? null,
          vehicleMakeModel: rider.vehicleMakeModel ?? null,
          location: isFresh && availLoc && availUpdatedAt ? {
            longitude: availLoc.coordinates[0],
            latitude: availLoc.coordinates[1],
            updatedAt: availUpdatedAt.toISOString()
          } : null
        };
      })
  };
}

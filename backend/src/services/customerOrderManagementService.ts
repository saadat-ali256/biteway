import mongoose, { type QueryFilter } from "mongoose";
import { CustomerCart } from "../models/CustomerCart";
import { Delivery } from "../models/Delivery";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { OrderCancellationHistory } from "../models/OrderCancellationHistory";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { RiderError } from "../utils/riderErrors";
import { getCustomerCart } from "./customerCartService";
import { serializeCustomerOrder } from "./customerOrderCreationService";
import { getOrderLifecycle } from "./orderTimelineService";
import { getCustomerPaymentDetails } from "./paymentService";

const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "READY", "COMPLETED", "DELIVERED", "CANCELLED"] as const;
const ORDER_TYPES = ["DELIVERY", "PICKUP"] as const;
const MAX_LIMIT = 50;

export interface CustomerOrderListQuery {
  page: number;
  limit: number;
  status?: typeof ORDER_STATUSES[number];
  type?: typeof ORDER_TYPES[number];
}

function readQueryString(query: Record<string, unknown>, key: string): string | undefined {
  const value = query[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new RiderError(400, "VALIDATION_ERROR", `${key} must be provided once as a string.`, [key]);
  }
  return value;
}

function positiveInteger(value: string | undefined, field: string, defaultValue: number, maximum: number): number {
  if (value === undefined) return defaultValue;
  if (!/^\d+$/.test(value)) throw new RiderError(400, "VALIDATION_ERROR", `${field} must be a positive whole number.`, [field]);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be between 1 and ${maximum}.`, [field]);
  }
  return parsed;
}

export function parseCustomerOrderListQuery(input: unknown): CustomerOrderListQuery {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Query parameters must be key-value pairs.");
  }
  const query = input as Record<string, unknown>;
  const unsupported = Object.keys(query).filter((key) => !["page", "limit", "status", "type"].includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Query contains unsupported parameters.", unsupported);

  const page = positiveInteger(readQueryString(query, "page"), "page", 1, 100_000);
  const limit = positiveInteger(readQueryString(query, "limit"), "limit", 10, MAX_LIMIT);
  const status = readQueryString(query, "status");
  if (status !== undefined && !ORDER_STATUSES.includes(status as typeof ORDER_STATUSES[number])) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order status filter is invalid.", ["status"]);
  }
  const type = readQueryString(query, "type");
  if (type !== undefined && !ORDER_TYPES.includes(type as typeof ORDER_TYPES[number])) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order type filter is invalid.", ["type"]);
  }
  return {
    page,
    limit,
    ...(status ? { status: status as typeof ORDER_STATUSES[number] } : {}),
    ...(type ? { type: type as typeof ORDER_TYPES[number] } : {})
  };
}

async function restaurantLookup(restaurantIds: unknown[]) {
  const ids = Array.from(new Set(restaurantIds.map((id) => String(id))));
  const restaurants = ids.length ? await Restaurant.find({ _id: { $in: ids } })
    .select("_id name logo.documentId logo.mimeType").lean() : [];
  return new Map(restaurants.map((restaurant) => [restaurant._id.toString(), {
    id: restaurant._id.toString(),
    name: restaurant.name,
    imageUrl: restaurant.logo?.documentId && restaurant.logo.mimeType?.startsWith("image/")
      ? `/api/restaurants/${restaurant._id}/images/logo`
      : null
  }]));
}

async function listItemSummaries(orders: any[]) {
  const [restaurantById, deliveries, events, cancellationRecords] = await Promise.all([
    restaurantLookup(orders.map((order) => order.restaurantId)),
    orders.length ? Delivery.find({ orderId: { $in: orders.map((order) => order._id) } })
      .select("orderId deliveryStatus pickedUpAt deliveredAt").lean() : Promise.resolve([]),
    orders.length ? PaymentHistory.find({
      orderId: { $in: orders.map((order) => order._id) },
      eventType: { $in: [
        PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED,
        PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED,
        PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED,
        PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED
      ] }
    }).sort({ occurredAt: 1 }).lean() : Promise.resolve([]),
    orders.length ? OrderCancellationHistory.find({ orderId: { $in: orders.map((order) => order._id) } }).lean() : Promise.resolve([])
  ]);
  const collectionEvents = events.filter((event) =>
    event.eventType === PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED ||
    event.eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
  );
  const collectionByOrder = new Map(collectionEvents.map((event) => [event.orderId.toString(), event]));
  const cashReturnByOrder = new Map(events.filter((event) => event.eventType === PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED)
    .map((event) => [event.orderId.toString(), event]));
  const confirmedOrderIds = new Set(events.map((event) => event.orderId.toString()));
  const cancellationByOrder = new Map(cancellationRecords.map((record) => [record.orderId.toString(), record]));
  const deliveryByOrder = new Map(deliveries.map((delivery) => [delivery.orderId.toString(), {
    status: delivery.deliveryStatus,
    assignmentStatus: delivery.assignmentStatus,
    hasAssignedRider:
      (delivery.assignmentStatus === "ACCEPTED" ||
        ["ASSIGNED", "ACCEPTED", "PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERED"].includes(delivery.deliveryStatus)) &&
      Boolean(delivery.assignedRiderId),
    pickedUpAt: delivery.pickedUpAt,
    deliveredAt: delivery.deliveredAt
  }]));
  return orders.map((order) => {
    const orderId = order._id.toString();
    const collection = collectionByOrder.get(orderId);
    const cashReturn = cashReturnByOrder.get(orderId);
    const cancellation = cancellationByOrder.get(orderId);
    const paymentConfirmed = confirmedOrderIds.has(orderId);
    const storedPaymentStatus = order.paymentStatus ?? PAYMENT_STATUS.PENDING;
    return {
      ...serializeCustomerOrder(order),
      paymentStatus: cashReturn
        ? PAYMENT_STATUS.REFUNDED
        : paymentConfirmed
          ? PAYMENT_STATUS.PAID
          : storedPaymentStatus === PAYMENT_STATUS.PAID
            ? "UNVERIFIED"
            : storedPaymentStatus,
      paymentCollectionStatus: order.paymentMethod !== PAYMENT_METHOD.COD
        ? "NOT_APPLICABLE"
        : collection ? "COLLECTED" : storedPaymentStatus === PAYMENT_STATUS.PAID
          ? "UNVERIFIED"
          : order.status === "CANCELLED" ? "NOT_APPLICABLE" : "OUTSTANDING",
      paymentCollectedAt: collection?.occurredAt ?? null,
      cashReturnStatus: cashReturn ? "RETURNED" : collection && order.status === "CANCELLED" ? "RETURN_DUE" : "NOT_REQUIRED",
      cashReturnedAt: cashReturn?.occurredAt ?? null,
      canCancel: order.status === "PLACED",
      cancellation: cancellation ? {
        previousOrderStatus: cancellation.previousOrderStatus,
        actorRole: cancellation.actorRole,
        reason: cancellation.reason,
        occurredAt: cancellation.occurredAt
      } : null,
      deliveryAddressSnapshot: null,
      restaurant: restaurantById.get(order.restaurantId.toString()) ?? null,
      delivery: deliveryByOrder.get(orderId) ?? null
    };
  });
}

export async function listCustomerOrders(customerId: string, input: unknown) {
  const query = parseCustomerOrderListQuery(input);
  const filter: QueryFilter<any> = {
    customerId: new mongoose.Types.ObjectId(customerId),
    ...(query.status ? { status: query.status } : {}),
    ...(query.type ? { type: query.type } : {})
  };
  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * query.limit).limit(query.limit).lean(),
    Order.countDocuments(filter)
  ]);
  return {
    orders: await listItemSummaries(orders),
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

export async function getCustomerOrderSummary(customerId: string) {
  const owner = new mongoose.Types.ObjectId(customerId);
  const terminalDeliveryOrderIds = await Delivery.distinct("orderId", {
    customerId: owner,
    deliveryStatus: { $in: ["FAILED", "CANCELLED", "DELIVERED"] }
  });
  const [total, active, completed, cancelled, recentOrders] = await Promise.all([
    Order.countDocuments({ customerId: owner }),
    Order.countDocuments({
      customerId: owner,
      status: { $in: ["PLACED", "ACCEPTED", "PREPARING", "READY"] },
      _id: { $nin: terminalDeliveryOrderIds }
    }),
    Order.countDocuments({ customerId: owner, status: { $in: ["COMPLETED", "DELIVERED"] } }),
    Order.countDocuments({ customerId: owner, status: "CANCELLED" }),
    Order.find({ customerId: owner }).sort({ createdAt: -1, _id: -1 }).limit(5).lean()
  ]);
  return {
    counts: { total, active, completed, cancelled },
    recentOrders: await listItemSummaries(recentOrders)
  };
}

export async function getCustomerOrderDetails(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  const record = await Order.findOne({ _id: orderId, customerId }).lean();
  if (!record) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  const [restaurantById, payment, lifecycle] = await Promise.all([
    restaurantLookup([record.restaurantId]),
    getCustomerPaymentDetails(customerId, orderId),
    getOrderLifecycle(record, "CUSTOMER")
  ]);
  const { delivery, cancellation, timeline } = lifecycle;
  const rider = delivery?.assignmentStatus === "ACCEPTED" && delivery.assignedRiderId
    ? await RiderProfile.findById(delivery.assignedRiderId).select("name").lean()
    : null;
  return {
    ...serializeCustomerOrder(record),
    paymentStatus: payment.paymentStatus,
    cashReturnStatus: payment.cashReturnStatus,
    cashReturnedAt: payment.cashReturnedAt,
    canCancel: record.status === "PLACED",
    cancellation: cancellation ? {
      previousOrderStatus: cancellation.previousOrderStatus,
      actorRole: cancellation.actorRole,
      reason: cancellation.reason,
      occurredAt: cancellation.occurredAt
    } : null,
    restaurant: restaurantById.get(record.restaurantId.toString()) ?? null,
    delivery: delivery ? {
      status: delivery.deliveryStatus,
      assignmentStatus: delivery.assignmentStatus,
      hasAssignedRider:
        (delivery.assignmentStatus === "ACCEPTED" ||
          ["ASSIGNED", "ACCEPTED", "PICKED_UP", "OUT_FOR_DELIVERY", "DELIVERED"].includes(delivery.deliveryStatus)) &&
        Boolean(delivery.assignedRiderId),
      pickedUpAt: delivery.pickedUpAt,
      startedAt: delivery.startedAt,
      deliveredAt: delivery.deliveredAt,
      cancelledAt: delivery.cancelledAt,
      failureReason: delivery.failureReason,
      rider: rider ? { name: rider.name } : null
    } : null,
    timeline
  };
}

export async function getCustomerOrderTimeline(customerId: string, orderId: string) {
  const details = await getCustomerOrderDetails(customerId, orderId);
  return { orderId: details.id, orderReference: details.orderReference, timeline: details.timeline };
}

export async function reorderCustomerOrder(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  const order = await Order.findOne({ _id: orderId, customerId }).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  const restaurant = await Restaurant.findOne({ _id: order.restaurantId, status: { $in: ["ACTIVE", "APPROVED"] } }).lean();
  if (!restaurant) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This restaurant is currently unavailable.");

  const orderItems = order.items.map((item) => ({
    menuItemId: item.menuItemId?.toString() ?? null,
    itemName: item.itemName,
    quantity: item.quantity
  }));
  const ids = orderItems.flatMap((item) => item.menuItemId ? [item.menuItemId] : []);
  const menuItems = ids.length ? await MenuItem.find({
    _id: { $in: ids },
    restaurantId: restaurant._id,
    isAvailable: true
  }).lean() : [];
  const availableById = new Map(menuItems.map((item) => [item._id.toString(), item]));
  const available = orderItems.flatMap((item) => {
    const menuItem = item.menuItemId ? availableById.get(item.menuItemId) : undefined;
    return menuItem ? [{ menuItem, quantity: item.quantity }] : [];
  });
  const availableByItem = new Map<string, { menuItem: typeof menuItems[number]; quantity: number }>();
  for (const entry of available) {
    const key = entry.menuItem._id.toString();
    const current = availableByItem.get(key);
    availableByItem.set(key, { menuItem: entry.menuItem, quantity: (current?.quantity ?? 0) + entry.quantity });
  }
  const availableItems = Array.from(availableByItem.values());
  if (availableItems.some((item) => !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 100)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Reordered quantities exceed the cart limit.", ["items"]);
  }
  const unavailableItems = orderItems.filter((item) => !item.menuItemId || !availableById.has(item.menuItemId))
    .map(({ itemName }) => ({ itemName, reason: "UNAVAILABLE" }));

  let cart = await CustomerCart.findOne({ customerId });
  if (cart?.restaurantId && cart.restaurantId.toString() !== restaurant._id.toString()) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Your current cart belongs to another restaurant. Clear it before reordering.");
  }
  if (!cart && available.length) {
    try {
      cart = await CustomerCart.create({
        customerId,
        restaurantId: restaurant._id,
        items: availableItems.map(({ menuItem, quantity }) => ({ menuItemId: menuItem._id, quantity }))
      });
      return {
        cart: await getCustomerCart(customerId),
        addedItems: availableItems.map(({ menuItem, quantity }) => ({ menuItemId: menuItem._id.toString(), name: menuItem.name, quantity })),
        unavailableItems
      };
    } catch (error) {
      if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
      cart = await CustomerCart.findOne({ customerId });
      if (!cart) throw error;
    }
  }
  if (cart && availableItems.length) {
    if (cart.restaurantId && cart.restaurantId.toString() !== restaurant._id.toString()) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Your current cart belongs to another restaurant. Clear it before reordering.");
    }
    const quantities = new Map(cart.items.map((item) => [item.menuItemId.toString(), item.quantity]));
    for (const { menuItem, quantity } of availableItems) {
      const next = (quantities.get(menuItem._id.toString()) ?? 0) + quantity;
      if (next > 100) throw new RiderError(400, "VALIDATION_ERROR", "Reordered quantities would exceed the cart limit.", ["items"]);
      quantities.set(menuItem._id.toString(), next);
    }
    cart.restaurantId = restaurant._id;
    cart.set("items", Array.from(quantities, ([menuItemId, quantity]) => ({
      menuItemId: new mongoose.Types.ObjectId(menuItemId),
      quantity
    })));
    await cart.save();
  }

  return {
    cart: await getCustomerCart(customerId),
    addedItems: availableItems.map(({ menuItem, quantity }) => ({ menuItemId: menuItem._id.toString(), name: menuItem.name, quantity })),
    unavailableItems
  };
}

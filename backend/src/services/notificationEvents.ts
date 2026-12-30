import mongoose from "mongoose";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { Delivery } from "../models/Delivery";
import { OrderCancellationHistory } from "../models/OrderCancellationHistory";
import { type NotificationType } from "../models/Notification";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import type { UserRole } from "../types/auth";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { createNotifications, type NotificationInput } from "./notificationService";
import {
  emitAdminLiveUpdate,
  emitCustomerOrderStatus,
  emitRestaurantOrderUpdate,
  emitRiderAssignmentUpdate
} from "./notificationSocket";
import { logger } from "../utils/logger";

export async function notifySafely(_context: string, operation: () => Promise<void>): Promise<void> {
  try {
    await operation();
  } catch (error) {
    logger.error("notification.delivery_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
  }
}

type OrderEvent = {
  orderId: mongoose.Types.ObjectId | string;
  type: NotificationType;
  title: string;
  message: string;
  key: string;
  link?: string;
  metadata?: Record<string, string | number | boolean | null>;
};

function reference(id: mongoose.Types.ObjectId | string): string {
  return String(id).slice(-8).toUpperCase();
}

function orderLink(id: mongoose.Types.ObjectId | string): string {
  return `/orders/${encodeURIComponent(String(id))}`;
}

function inputFor(
  user: { _id: mongoose.Types.ObjectId; role: string },
  event: OrderEvent,
  entity: "ORDER" | "PAYMENT" | "DELIVERY" = "ORDER"
): NotificationInput {
  return {
    recipientId: user._id,
    recipientRole: user.role as UserRole,
    type: event.type,
    title: event.title,
    message: event.message,
    relatedEntityType: entity,
    relatedEntityId: event.orderId,
    relatedOrderId: event.orderId,
    link: event.link ?? orderLink(event.orderId),
    dedupeKey: event.key,
    ...(event.metadata ? { metadata: event.metadata } : {})
  };
}

async function orderParties(orderId: mongoose.Types.ObjectId | string) {
  const order = await Order.findById(orderId).select("customerId restaurantId type status paymentStatus paymentMethod").lean();
  if (!order) return null;
  const [customer, restaurant] = await Promise.all([
    User.findById(order.customerId).select("_id role").lean(),
    Restaurant.findById(order.restaurantId).select("_id ownerId").lean()
  ]);
  const owner = restaurant ? await User.findById(restaurant.ownerId).select("_id role").lean() : null;
  return { order, customer, restaurant, owner };
}

async function activeAdmins(exceptId?: string) {
  return User.find({
    role: { $in: ["SUPER_ADMIN", "ADMIN"] },
    status: "ACTIVE",
    emailVerified: true,
    ...(exceptId ? { _id: { $ne: exceptId } } : {})
  }).select("_id role").lean();
}

export async function notifyOrderPlaced(orderId: mongoose.Types.ObjectId | string): Promise<void> {
  const parties = await orderParties(orderId);
  if (!parties) return;
  const ref = reference(orderId);
  const event: OrderEvent = {
    orderId,
    type: "ORDER_PLACED",
    title: "Order placed",
    message: `Order #${ref} was placed successfully.`,
    key: `order:${orderId}:placed`,
    metadata: { orderReference: ref, orderType: parties.order.type }
  };
  await createNotifications([
    ...(parties.customer ? [inputFor(parties.customer, event)] : []),
    ...(parties.owner ? [inputFor(parties.owner, {
      ...event,
      title: "New customer order",
      message: `Order #${ref} needs restaurant attention.`,
      link: "/restaurant/dashboard"
    })] : []),
    ...(await activeAdmins()).map((admin) => inputFor(admin, {
      ...event,
      title: "New order placed",
      message: `Order #${ref} is available for operational review.`,
      link: "/admin/orders"
    }))
  ]);
  const updatedAt = new Date().toISOString();
  if (parties.customer) {
    emitCustomerOrderStatus(parties.customer._id.toString(), { orderId: String(orderId), orderStatus: parties.order.status, updatedAt });
  }
  emitRestaurantOrderUpdate(parties.order.restaurantId.toString(), parties.owner?._id.toString(), {
    orderId: String(orderId),
    orderStatus: parties.order.status,
    event: "ORDER_PLACED",
    updatedAt
  });
  emitAdminLiveUpdate({ orderId: String(orderId), orderStatus: parties.order.status, event: "ORDER_PLACED", updatedAt });
}

export async function notifyRestaurantOrderStatus(orderId: mongoose.Types.ObjectId | string, status: string): Promise<void> {
  const [parties, admins] = await Promise.all([
    orderParties(orderId),
    activeAdmins()
  ]);
  if (!parties) return;
  const labels: Record<string, string> = {
    ACCEPTED: "accepted",
    PREPARING: "being prepared",
    READY: parties.order.type === "PICKUP" ? "ready for pickup" : "ready for delivery"
  };
  const label = labels[status];
  if (!label) return;
  const ref = reference(orderId);
  const event: OrderEvent = {
    orderId,
    type: "ORDER_STATUS",
    title: status === "READY" && parties.order.type === "PICKUP" ? "Pickup is ready" : "Order update",
    message: `Order #${ref} has been ${label}.`,
    key: `order:${orderId}:status:${status}`,
    metadata: { orderReference: ref, status }
  };
  await createNotifications([
    ...(parties.customer ? [inputFor(parties.customer, event)] : []),
    ...admins.map((admin) => inputFor(admin, { ...event, link: "/admin/orders" }))
  ]);
  const updatedAt = new Date().toISOString();
  if (parties.customer) {
    emitCustomerOrderStatus(parties.customer._id.toString(), { orderId: String(orderId), orderStatus: status, updatedAt });
  }
  emitRestaurantOrderUpdate(parties.order.restaurantId.toString(), parties.owner?._id.toString(), {
    orderId: String(orderId),
    orderStatus: status,
    event: "ORDER_STATUS",
    updatedAt
  });
  emitAdminLiveUpdate({ orderId: String(orderId), orderStatus: status, event: "ORDER_STATUS", updatedAt });
}

export async function notifyRiderOffer(assignmentId: mongoose.Types.ObjectId | string): Promise<void> {
  const assignment = await AssignmentHistory.findById(assignmentId).select("deliveryId orderId riderId expiresAt").lean();
  if (!assignment) return;
  const [profile, order] = await Promise.all([
    RiderProfile.findById(assignment.riderId).select("userId").lean(),
    Order.findById(assignment.orderId).select("_id restaurantId").lean()
  ]);
  const [restaurant, rider] = await Promise.all([
    order ? Restaurant.findById(order.restaurantId).select("ownerId").lean() : Promise.resolve(null),
    profile ? User.findById(profile.userId).select("_id role").lean() : Promise.resolve(null)
  ]);
  if (!rider || !order) return;
  const ref = reference(order._id);
  await createNotifications([{
    recipientId: rider._id,
    recipientRole: rider.role as UserRole,
    type: "RIDER_ASSIGNMENT",
    title: "New delivery offer",
    message: `A delivery offer for order #${ref} is ready for your response.`,
    relatedEntityType: "DELIVERY",
    relatedEntityId: assignmentId,
    relatedOrderId: order._id,
    link: "/rider/dashboard/requests",
    dedupeKey: `assignment:${assignmentId}:offered`,
    metadata: { orderReference: ref, expiresAt: assignment.expiresAt.toISOString() }
  }]);
  const updatedAt = new Date().toISOString();
  emitRiderAssignmentUpdate(rider._id.toString(), {
    orderId: order._id.toString(),
    deliveryId: assignment.deliveryId.toString(),
    assignmentStatus: "OFFERED",
    event: "OFFERED",
    updatedAt
  });
  emitRestaurantOrderUpdate(order.restaurantId.toString(), restaurant?.ownerId?.toString() ?? null, {
    orderId: order._id.toString(),
    deliveryId: assignment.deliveryId.toString(),
    assignmentStatus: "OFFERED",
    event: "RIDER_OFFERED",
    updatedAt
  });
  emitAdminLiveUpdate({
    orderId: order._id.toString(),
    deliveryId: assignment.deliveryId.toString(),
    assignmentStatus: "OFFERED",
    event: "RIDER_OFFERED",
    updatedAt
  });
}

export async function notifyAssignmentAccepted(assignmentId: mongoose.Types.ObjectId | string): Promise<void> {
  const assignment = await AssignmentHistory.findById(assignmentId).select("deliveryId orderId riderId acceptedAt").lean();
  if (!assignment) return;
  const [parties, riderProfile] = await Promise.all([
    orderParties(assignment.orderId),
    RiderProfile.findById(assignment.riderId).select("userId").lean()
  ]);
  if (!parties) return;
  const rider = riderProfile ? await User.findById(riderProfile.userId).select("_id role").lean() : null;
  const ref = reference(assignment.orderId);
  const event: OrderEvent = {
    orderId: assignment.orderId,
    type: "RIDER_ASSIGNMENT",
    title: "Rider assigned",
    message: `A rider accepted delivery order #${ref}.`,
    key: `assignment:${assignmentId}:accepted`,
    metadata: { orderReference: ref }
  };
  await createNotifications([
    ...(parties.customer ? [inputFor(parties.customer, event, "DELIVERY")] : []),
    ...(parties.owner ? [inputFor(parties.owner, { ...event, link: "/restaurant/dashboard" }, "DELIVERY")] : []),
    ...(rider ? [inputFor(rider, {
      ...event,
      title: "Delivery accepted",
      message: `You accepted the delivery offer for order #${ref}.`,
      link: "/rider/dashboard/active-order"
    }, "DELIVERY")] : [])
  ]);
  const updatedAt = new Date().toISOString();
  const orderIdStr = assignment.orderId.toString();
  const deliveryIdStr = assignment.deliveryId.toString();
  if (parties.customer) {
    emitCustomerOrderStatus(parties.customer._id.toString(), {
      orderId: orderIdStr,
      deliveryStatus: "ASSIGNED",
      assignmentStatus: "ACCEPTED",
      updatedAt
    });
  }
  emitRestaurantOrderUpdate(parties.order.restaurantId.toString(), parties.owner?._id.toString(), {
    orderId: orderIdStr,
    deliveryId: deliveryIdStr,
    deliveryStatus: "ASSIGNED",
    assignmentStatus: "ACCEPTED",
    event: "RIDER_ACCEPTED",
    updatedAt
  });
  emitAdminLiveUpdate({
    orderId: orderIdStr,
    deliveryId: deliveryIdStr,
    deliveryStatus: "ASSIGNED",
    assignmentStatus: "ACCEPTED",
    event: "RIDER_ACCEPTED",
    updatedAt
  });
  if (rider) {
    emitRiderAssignmentUpdate(rider._id.toString(), {
      orderId: orderIdStr,
      deliveryId: deliveryIdStr,
      deliveryStatus: "ASSIGNED",
      assignmentStatus: "ACCEPTED",
      event: "ACCEPTED",
      updatedAt
    });
  }
}

export async function notifyAssignmentRejected(assignmentId: mongoose.Types.ObjectId | string): Promise<void> {
  const assignment = await AssignmentHistory.findById(assignmentId).select("orderId riderId").lean();
  const profile = assignment ? await RiderProfile.findById(assignment.riderId).select("userId").lean() : null;
  const rider = profile ? await User.findById(profile.userId).select("_id role").lean() : null;
  if (!assignment || !rider) return;
  const ref = reference(assignment.orderId);
  await createNotifications([{
    recipientId: rider._id,
    recipientRole: rider.role as UserRole,
    type: "RIDER_ASSIGNMENT",
    title: "Offer declined",
    message: `Your response for order #${ref} was recorded.`,
    relatedEntityType: "DELIVERY",
    relatedEntityId: assignment._id,
    relatedOrderId: assignment.orderId,
    link: "/rider/dashboard",
    dedupeKey: `assignment:${assignmentId}:rejected`,
    metadata: { orderReference: ref }
  }]);
}

export async function notifyAssignmentExpired(assignmentId: mongoose.Types.ObjectId | string): Promise<void> {
  const assignment = await AssignmentHistory.findById(assignmentId).select("orderId riderId").lean();
  const profile = assignment ? await RiderProfile.findById(assignment.riderId).select("userId").lean() : null;
  const rider = profile ? await User.findById(profile.userId).select("_id role").lean() : null;
  if (!assignment || !rider) return;
  const ref = reference(assignment.orderId);
  await createNotifications([{
    recipientId: rider._id,
    recipientRole: rider.role as UserRole,
    type: "RIDER_ASSIGNMENT",
    title: "Delivery offer expired",
    message: `The response window for order #${ref} has ended. The delivery is now available to all riders.`,
    relatedEntityType: "DELIVERY",
    relatedEntityId: assignment._id,
    relatedOrderId: assignment.orderId,
    link: "/rider/dashboard/requests",
    dedupeKey: `assignment:${assignmentId}:expired`,
    metadata: { orderReference: ref }
  }]);
}

export async function notifyDeliveryStatus(deliveryId: mongoose.Types.ObjectId | string, status: string, reason?: string): Promise<void> {
  const delivery = await Delivery.findById(deliveryId).select("orderId restaurantId").lean();
  if (!delivery) return;
  const [parties, admins] = await Promise.all([
    orderParties(delivery.orderId),
    activeAdmins()
  ]);
  if (!parties) return;
  const ref = reference(delivery.orderId);
  const labels: Record<string, string> = {
    PICKED_UP: "picked up by the rider",
    OUT_FOR_DELIVERY: "on its way",
    DELIVERED: "delivered",
    FAILED: "unable to be delivered"
  };
  const label = labels[status];
  if (!label) return;
  const event: OrderEvent = {
    orderId: delivery.orderId,
    type: status === "FAILED" ? "OPERATIONAL_ALERT" : "DELIVERY_STATUS",
    title: status === "FAILED" ? "Delivery issue" : "Delivery update",
    message: `Order #${ref} is ${label}${status === "FAILED" && reason ? `: ${reason}` : "."}`,
    key: `delivery:${deliveryId}:status:${status}`,
    metadata: { orderReference: ref, status }
  };
  const notifications = [
    ...(parties.customer ? [inputFor(parties.customer, event, "DELIVERY")] : []),
    ...(parties.owner ? [inputFor(parties.owner, { ...event, link: "/restaurant/dashboard" }, "DELIVERY")] : []),
    ...admins.map((admin) => inputFor(admin, { ...event, link: "/admin/orders" }, "DELIVERY"))
  ];
  await createNotifications(notifications);
  const updatedAt = new Date().toISOString();
  if (parties.customer) {
    emitCustomerOrderStatus(parties.customer._id.toString(), {
      orderId: delivery.orderId.toString(),
      deliveryStatus: status,
      ...(status === "DELIVERED" ? { orderStatus: "DELIVERED" } : {}),
      updatedAt
    });
  }
  emitRestaurantOrderUpdate(parties.order.restaurantId.toString(), parties.owner?._id.toString(), {
    orderId: delivery.orderId.toString(),
    deliveryId: deliveryId.toString(),
    deliveryStatus: status,
    ...(status === "DELIVERED" ? { orderStatus: "DELIVERED" } : {}),
    event: "DELIVERY_STATUS",
    updatedAt
  });
  emitAdminLiveUpdate({
    orderId: delivery.orderId.toString(),
    deliveryId: deliveryId.toString(),
    deliveryStatus: status,
    ...(status === "DELIVERED" ? { orderStatus: "DELIVERED" } : {}),
    event: "DELIVERY_STATUS",
    updatedAt
  });
}

export async function notifyCancellation(orderId: mongoose.Types.ObjectId | string, actorId: string): Promise<void> {
  const parties = await orderParties(orderId);
  if (!parties) return;
  const cancellation = await OrderCancellationHistory.findOne({ orderId }).select("actorRole reason occurredAt").lean();
  if (!cancellation) return;
  const ref = reference(orderId);
  const event: OrderEvent = {
    orderId,
    type: "ORDER_CANCELLED",
    title: "Order cancelled",
    message: `Order #${ref} was cancelled. Reason: ${cancellation.reason}`,
    key: `order:${orderId}:cancelled`,
    metadata: { orderReference: ref, actorRole: cancellation.actorRole }
  };
  const notifications = [
    ...(parties.customer ? [inputFor(parties.customer, event)] : []),
    ...(parties.owner ? [inputFor(parties.owner, { ...event, link: "/restaurant/dashboard" })] : [])
  ];
  const cancelledAssignments = await AssignmentHistory.find({
    orderId,
    status: "CANCELLED"
  }).select("_id deliveryId riderId").lean();
  const cancelledAtIso = new Date().toISOString();
  for (const assignment of cancelledAssignments) {
    const profile = await RiderProfile.findById(assignment.riderId).select("_id userId").lean();
    const rider = profile ? await User.findById(profile.userId).select("_id role").lean() : null;
    if (!rider) continue;
    notifications.push({
      recipientId: rider._id,
      recipientRole: rider.role as UserRole,
      type: "RIDER_ASSIGNMENT",
      title: "Delivery assignment cancelled",
      message: `The delivery offer for order #${ref} was cancelled before pickup.`,
      relatedEntityType: "DELIVERY",
      relatedEntityId: assignment._id,
      relatedOrderId: orderId,
      link: "/rider/dashboard",
      dedupeKey: `assignment:${assignment._id}:cancelled`,
      metadata: { orderReference: ref }
    });
    emitRiderAssignmentUpdate(rider._id.toString(), {
      orderId: String(orderId),
      deliveryId: assignment.deliveryId?.toString() ?? "",
      assignmentStatus: "CANCELLED",
      event: "ORDER_CANCELLED",
      updatedAt: cancelledAtIso
    });
  }
  if (cancellation.actorRole !== "SUPER_ADMIN") {
    for (const admin of await activeAdmins(actorId)) notifications.push(inputFor(admin, { ...event, link: "/admin/orders" }));
  }
  await createNotifications(notifications);
  const updatedAt = new Date().toISOString();
  if (parties.customer) {
    emitCustomerOrderStatus(parties.customer._id.toString(), { orderId: String(orderId), orderStatus: "CANCELLED", updatedAt });
  }
  emitRestaurantOrderUpdate(parties.order.restaurantId.toString(), parties.owner?._id.toString(), {
    orderId: String(orderId),
    orderStatus: "CANCELLED",
    event: "ORDER_CANCELLED",
    updatedAt
  });
  emitAdminLiveUpdate({ orderId: String(orderId), orderStatus: "CANCELLED", event: "ORDER_CANCELLED", updatedAt });
}

export async function notifyStripePaymentStatus(
  orderId: mongoose.Types.ObjectId | string,
  status: typeof PAYMENT_STATUS.PAID | typeof PAYMENT_STATUS.FAILED,
  providerReference: string
): Promise<void> {
  const parties = await orderParties(orderId);
  if (!parties || parties.order.paymentMethod !== PAYMENT_METHOD.STRIPE || !parties.customer) return;
  const ref = reference(orderId);
  const paid = status === PAYMENT_STATUS.PAID;
  const event: OrderEvent = {
    orderId,
    type: paid ? "PAYMENT_CONFIRMED" : "PAYMENT_FAILED",
    title: paid ? "Payment confirmed" : "Payment failed",
    message: paid
      ? `Payment for order #${ref} was confirmed.`
      : `Payment for order #${ref} could not be completed. You can retry payment from your order.`,
    key: `payment:${orderId}:stripe:${status}:${providerReference}`,
    link: orderLink(orderId),
    metadata: { orderReference: ref, paymentStatus: status }
  };
  await createNotifications([
    inputFor(parties.customer, event, "PAYMENT"),
    ...(await activeAdmins()).map((admin) => inputFor(admin, { ...event, link: "/admin/payments" }, "PAYMENT"))
  ]);
}

export async function notifyPaymentCollection(orderId: mongoose.Types.ObjectId | string, eventType: string): Promise<void> {
  const parties = await orderParties(orderId);
  if (!parties?.customer) return;
  const ref = reference(orderId);
  const pickup = eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED;
  const event: OrderEvent = {
    orderId,
    type: "PAYMENT_CONFIRMED",
    title: pickup ? "Pickup payment confirmed" : "Cash payment confirmed",
    message: pickup ? `Cash payment for pickup order #${ref} was confirmed by the restaurant.` : `Cash payment for order #${ref} was recorded.`,
    key: `payment:${orderId}:${eventType}`,
    metadata: { orderReference: ref, paymentEvent: eventType }
  };
  const notifications = [inputFor(parties.customer, event, "PAYMENT")];
  if (pickup && parties.owner) {
    notifications.push(inputFor(parties.owner, {
      ...event,
      title: "Pickup cash collection recorded",
      message: `Cash collection for pickup order #${ref} was recorded.`,
      link: "/restaurant/dashboard"
    }, "PAYMENT"));
  }
  await createNotifications(notifications);
}

export async function notifyCashReturn(orderId: mongoose.Types.ObjectId | string, actorId: string): Promise<void> {
  const [parties, event] = await Promise.all([
    orderParties(orderId),
    PaymentHistory.findOne({ orderId, eventType: PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED }).select("amount occurredAt").lean()
  ]);
  if (!parties?.customer || !event) return;
  const ref = reference(orderId);
  const amount = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(event.amount / 100);
  const message = `The recorded cash return for order #${ref} is ${amount}.`;
  const notifications = [inputFor(parties.customer, {
    orderId,
    type: "CASH_RETURN_CONFIRMED",
    title: "Cash return confirmed",
    message,
    key: `payment:${orderId}:cash-return`,
    metadata: { orderReference: ref, amountCents: event.amount }
  }, "PAYMENT")];
  for (const admin of await activeAdmins(actorId)) {
    notifications.push(inputFor(admin, {
      orderId,
      type: "CASH_RETURN_CONFIRMED",
      title: "Cash return recorded",
      message: `Cash return for order #${ref} was confirmed.`,
      key: `payment:${orderId}:cash-return`,
      link: "/admin/orders",
      metadata: { orderReference: ref, amountCents: event.amount }
    }, "PAYMENT"));
  }
  await createNotifications(notifications);
}

export async function notifyRegistrationForReview(type: "RESTAURANT" | "RIDER", entityId: mongoose.Types.ObjectId | string): Promise<void> {
  const admins = await activeAdmins();
  const name = type === "RESTAURANT" ? "Restaurant application" : "Rider application";
  const href = type === "RESTAURANT" ? "/admin/restaurants" : "/admin/riders";
  const notificationType = type === "RESTAURANT" ? "RESTAURANT_REVIEW" : "RIDER_REVIEW";
  const inputs = admins.map((admin) => ({
    recipientId: admin._id,
    recipientRole: admin.role as UserRole,
    type: notificationType as NotificationType,
    title: `${name} needs review`,
    message: `A new ${type.toLowerCase()} application is awaiting approval.`,
    relatedEntityType: type,
    relatedEntityId: new mongoose.Types.ObjectId(entityId),
    link: href,
    dedupeKey: `review:${type.toLowerCase()}:${entityId}:created`
  } satisfies NotificationInput));
  await createNotifications(inputs);
}

export async function notifyAssignmentExhausted(deliveryId: mongoose.Types.ObjectId | string): Promise<void> {
  const delivery = await Delivery.findById(deliveryId).select("orderId").lean();
  if (!delivery) return;
  const parties = await orderParties(delivery.orderId);
  const ref = reference(delivery.orderId);
  const event: OrderEvent = {
    orderId: delivery.orderId,
    type: "OPERATIONAL_ALERT",
    title: "Rider assignment needs attention",
    message: `No rider accepted delivery order #${ref}; manual review may be needed.`,
    key: `delivery:${deliveryId}:assignment-exhausted`,
    link: "/admin/dashboard",
    metadata: { orderReference: ref, status: "EXHAUSTED" }
  };
  const notifications = parties?.owner ? [inputFor(parties.owner, { ...event, link: "/restaurant/dashboard" }, "DELIVERY")] : [];
  for (const admin of await activeAdmins()) notifications.push(inputFor(admin, event, "DELIVERY"));
  await createNotifications(notifications);
  const updatedAt = new Date().toISOString();
  if (parties?.order?.restaurantId) {
    emitRestaurantOrderUpdate(parties.order.restaurantId.toString(), parties.owner?._id.toString(), {
      orderId: delivery.orderId.toString(),
      deliveryId: deliveryId.toString(),
      assignmentStatus: "EXHAUSTED",
      event: "ASSIGNMENT_EXHAUSTED",
      updatedAt
    });
  }
  emitAdminLiveUpdate({
    orderId: delivery.orderId.toString(),
    deliveryId: deliveryId.toString(),
    assignmentStatus: "EXHAUSTED",
    event: "ASSIGNMENT_EXHAUSTED",
    updatedAt
  });
}

export async function notifyNoEligibleRider(deliveryId: mongoose.Types.ObjectId | string): Promise<void> {
  const delivery = await Delivery.findById(deliveryId).select("orderId").lean();
  if (!delivery) return;
  const parties = await orderParties(delivery.orderId);
  const ref = reference(delivery.orderId);
  const event: OrderEvent = {
    orderId: delivery.orderId,
    type: "OPERATIONAL_ALERT",
    title: "No nearby rider available yet",
    message: `No approved online rider is currently available for delivery order #${ref}. Assignment will retry automatically.`,
    key: `delivery:${deliveryId}:no-rider-available`,
    link: "/admin/orders",
    metadata: { orderReference: ref, status: "PENDING" }
  };
  const notifications = parties?.owner ? [inputFor(parties.owner, { ...event, link: "/restaurant/dashboard" }, "DELIVERY")] : [];
  for (const admin of await activeAdmins()) notifications.push(inputFor(admin, event, "DELIVERY"));
  await createNotifications(notifications);
  const updatedAt = new Date().toISOString();
  if (parties?.order?.restaurantId) {
    emitRestaurantOrderUpdate(parties.order.restaurantId.toString(), parties.owner?._id.toString(), {
      orderId: delivery.orderId.toString(),
      deliveryId: deliveryId.toString(),
      assignmentStatus: "PENDING",
      event: "NO_RIDER_AVAILABLE",
      updatedAt
    });
  }
  emitAdminLiveUpdate({
    orderId: delivery.orderId.toString(),
    deliveryId: deliveryId.toString(),
    assignmentStatus: "PENDING",
    event: "NO_RIDER_AVAILABLE",
    updatedAt
  });
}


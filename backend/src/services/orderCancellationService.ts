import mongoose from "mongoose";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { OrderCancellationHistory } from "../models/OrderCancellationHistory";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { Delivery } from "../models/Delivery";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { DeliveryHistory } from "../models/DeliveryHistory";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { releaseRiderIfIdle } from "./assignmentOfferService";
import { RiderError } from "../utils/riderErrors";
import { notifyCancellation, notifySafely } from "./notificationEvents";
import { emitCustomerDeliveryLocationCleared } from "./notificationSocket";
import { releaseCouponUsageForOrder } from "./couponService";
import { refundStripeOrderOnCancellation } from "./refundService";
import { logger } from "../utils/logger";

type CancellationActorRole = "CUSTOMER" | "RESTAURANT_OWNER" | "RESTAURANT" | "SUPER_ADMIN";
type CancellationInput = { reason: string; confirmNotHandedOff: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseInput(value: unknown, actorRole: CancellationActorRole): CancellationInput {
  if (!isRecord(value)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  const allowed = actorRole === "SUPER_ADMIN" ? ["reason", "confirmNotHandedOff"] : ["reason"];
  const unsupported = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  if (typeof value.reason !== "string" || value.reason.trim().length < 5 || value.reason.trim().length > 1000) {
    throw new RiderError(400, "VALIDATION_ERROR", "Cancellation reason must contain 5–1000 characters.", ["reason"]);
  }
  if (value.confirmNotHandedOff !== undefined && typeof value.confirmNotHandedOff !== "boolean") {
    throw new RiderError(400, "VALIDATION_ERROR", "confirmNotHandedOff must be a boolean.", ["confirmNotHandedOff"]);
  }
  return { reason: value.reason.trim(), confirmNotHandedOff: value.confirmNotHandedOff === true };
}

function cancellationDto(record: any) {
  return {
    id: record._id.toString(),
    orderId: record.orderId.toString(),
    orderReference: record.orderReference,
    previousOrderStatus: record.previousOrderStatus,
    newOrderStatus: record.newOrderStatus,
    actorId: record.actorId.toString(),
    actorRole: record.actorRole,
    reason: record.reason,
    requestedAt: record.requestedAt ?? null,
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

function alreadyPickedUp(delivery: any): boolean {
  return Boolean(delivery?.pickedUpAt || delivery?.startedAt || delivery?.deliveredAt) ||
    [DELIVERY_STATUS.PICKED_UP, DELIVERY_STATUS.OUT_FOR_DELIVERY, DELIVERY_STATUS.DELIVERED].includes(delivery?.deliveryStatus);
}

async function validateActor(actorId: string, actorRole: CancellationActorRole, restaurantId: mongoose.Types.ObjectId) {
  const actor = await User.findById(actorId).select("role status emailVerified").lean();
  if (!actor || actor.role !== actorRole || actor.status !== "ACTIVE" || actor.emailVerified !== true) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified account with the required role is required.");
  }
  if (actorRole === "RESTAURANT_OWNER" || actorRole === "RESTAURANT") {
    const restaurant = await Restaurant.findOne({
      _id: restaurantId,
      ownerId: actor._id,
      status: { $in: ["APPROVED", "ACTIVE"] }
    }).select("_id").lean();
    if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  }
}

function validateEligibility(
  order: any,
  delivery: any,
  actorRole: CancellationActorRole,
  input: CancellationInput
): void {
  if (order.status === "CANCELLED") throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This order is already cancelled.");
  if (order.paymentMethod === PAYMENT_METHOD.STRIPE &&
    (order.paymentStatus ?? PAYMENT_STATUS.PENDING) === PAYMENT_STATUS.PENDING) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This online payment is still processing. Retry cancellation after payment finishes or fails.");
  }
  if (!["PLACED", "ACCEPTED", "PREPARING", "READY"].includes(order.status)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This order is no longer eligible for cancellation.");
  }
  if (actorRole === "CUSTOMER" && order.status !== "PLACED") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Customers can cancel only before the restaurant accepts the order.");
  }
  if ((actorRole === "RESTAURANT_OWNER" || actorRole === "RESTAURANT") &&
    order.type === "PICKUP" && order.status === "READY") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Pickup orders cannot be cancelled after they are ready for customer collection.");
  }
  if (order.type === "PICKUP" && order.status === "READY" && actorRole === "SUPER_ADMIN" && !input.confirmNotHandedOff) {
    throw new RiderError(400, "VALIDATION_ERROR", "Confirm that the pickup order was not handed to the customer.", ["confirmNotHandedOff"]);
  }
  if (input.confirmNotHandedOff && (actorRole !== "SUPER_ADMIN" || order.type !== "PICKUP" || order.status !== "READY")) {
    throw new RiderError(400, "VALIDATION_ERROR", "The handoff attestation is valid only for a Super Admin cancelling a ready pickup order.", ["confirmNotHandedOff"]);
  }
  if (delivery && alreadyPickedUp(delivery)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A delivery cannot be cancelled after rider pickup; use the delivery failure workflow.");
  }
}

async function finishDeliveryCancellation(lock: any) {
  if (!lock.deliveryId) return null;
  const deliveryId = lock.deliveryId.toString();
  let latest: any = null;
  let deliveryCancelledAt: Date | null = null;
  let stateAtCancellation: Record<string, unknown> | null = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    latest = await Delivery.findById(deliveryId).lean();
    if (!latest) return null;
    deliveryCancelledAt ??= latest.cancelledAt ?? null;
    if (alreadyPickedUp(latest)) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A delivery cannot be cancelled after rider pickup; use the delivery failure workflow.");
    }
    if (!latest.isActive || latest.deliveryStatus === DELIVERY_STATUS.CANCELLED) break;
    stateAtCancellation = {
      deliveryStatus: latest.deliveryStatus,
      assignmentStatus: latest.assignmentStatus,
      assignedRiderId: latest.assignedRiderId ?? null
    };
    const cancelledAt = new Date();
    const updated = await Delivery.findOneAndUpdate(
      {
        _id: latest._id,
        isActive: true,
        version: latest.version,
        deliveryStatus: latest.deliveryStatus
      },
      {
        $set: {
          deliveryStatus: DELIVERY_STATUS.CANCELLED,
          assignmentStatus: ASSIGNMENT_STATUS.CANCELLED,
          isActive: false,
          assignmentExpiresAt: null,
          cancelledAt,
          riderLocationSharingEnabled: false,
          riderLocationConsentAt: null
        },
        $unset: { assignedRiderId: "", riderLocation: "" },
        $inc: { version: 1 }
      },
      { new: true }
    );
    if (updated) {
      latest = updated.toObject();
      deliveryCancelledAt = cancelledAt;
      emitCustomerDeliveryLocationCleared(updated.customerId.toString(), {
        orderId: updated.orderId.toString(),
        updatedAt: cancelledAt.toISOString()
      });
      break;
    }
  }
  if (!latest) return null;
  if (latest.isActive && latest.deliveryStatus !== DELIVERY_STATUS.CANCELLED) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Delivery changed repeatedly while cancellation cleanup was running. Retry the same cancellation request.");
  }
  stateAtCancellation ??= {
    deliveryStatus: lock.deliveryStatus ?? latest.deliveryStatus,
    assignmentStatus: lock.assignmentStatus ?? latest.assignmentStatus,
    assignedRiderId: lock.assignedRiderId ?? null
  };

  const actorRole = lock.actorRole === "RESTAURANT" ? "RESTAURANT_OWNER" : lock.actorRole;
  const deliveryHistoryExists = await DeliveryHistory.exists({
    deliveryId: latest._id,
    newStatus: DELIVERY_STATUS.CANCELLED,
    actorId: lock.actorId
  });
  if (!deliveryHistoryExists && deliveryCancelledAt) {
    await DeliveryHistory.create({
      deliveryId: latest._id,
      orderId: lock.orderId,
      previousStatus: (stateAtCancellation.deliveryStatus ?? undefined) as typeof DELIVERY_STATUS[keyof typeof DELIVERY_STATUS] | undefined,
      newStatus: DELIVERY_STATUS.CANCELLED,
      actorId: lock.actorId,
      actorRole,
      at: deliveryCancelledAt,
      reason: lock.reason
    });
  }

  await AssignmentHistory.collection.updateMany(
    {
      deliveryId: latest._id,
      status: { $in: [ASSIGNMENT_STATUS.OFFERED, ASSIGNMENT_STATUS.ACCEPTED] }
    },
    {
      $set: {
        status: ASSIGNMENT_STATUS.CANCELLED,
        cancelledAt: deliveryCancelledAt ?? new Date(),
        updatedAt: deliveryCancelledAt ?? new Date()
      }
    }
  );
  const assignedRiderId = lock.assignedRiderId ?? latest.assignedRiderId;
  if (assignedRiderId) await releaseRiderIfIdle(assignedRiderId);
  return {
    deliveryStatus: stateAtCancellation.deliveryStatus,
    assignmentStatus: stateAtCancellation.assignmentStatus,
    assignedRiderId: stateAtCancellation.assignedRiderId
  };
}

async function recordAdminAudit(record: any): Promise<void> {
  if (record.actorRole !== "SUPER_ADMIN") return;
  const exists = await AdminAuditLog.exists({ action: "ORDER_CANCEL", entityType: "ORDER", entityId: record.orderId.toString() });
  if (exists) return;
  await AdminAuditLog.create({
    administratorId: record.actorId,
    action: "ORDER_CANCEL",
    entityType: "ORDER",
    entityId: record.orderId.toString(),
    at: record.occurredAt,
    reason: record.reason,
    metadata: {
      cancellationHistoryId: record._id.toString(),
      previousOrderStatus: record.previousOrderStatus,
      confirmNotHandedOff: record.confirmNotHandedOff
    }
  });
}

async function completeCancellation(orderId: string, lock: any) {
  const deliverySnapshot = await finishDeliveryCancellation({ ...lock, orderId: new mongoose.Types.ObjectId(orderId) });
  const cashCollected = lock.paymentMethod === PAYMENT_METHOD.COD && await PaymentHistory.exists({
    orderId,
    eventType: { $in: [PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED] }
  });
  const cashReturnStatusAtCancellation = lock.paymentMethod !== PAYMENT_METHOD.COD
    ? "NOT_APPLICABLE"
    : cashCollected ? "RETURN_DUE"
      : lock.paymentStatus === PAYMENT_STATUS.PAID ? "UNVERIFIED" : "NOT_REQUIRED";
  let record = await OrderCancellationHistory.findOne({ orderId }).lean();
  if (!record) {
    try {
      const occurredAt = new Date();
      record = await OrderCancellationHistory.create({
        orderId,
        orderReference: orderId.slice(-8).toUpperCase(),
        restaurantId: lock.restaurantId,
        previousOrderStatus: lock.previousOrderStatus,
        newOrderStatus: "CANCELLED",
        actorId: lock.actorId,
        actorRole: lock.actorRole,
        reason: lock.reason,
        requestedAt: lock.requestedAt,
        occurredAt,
        deliveryId: lock.deliveryId,
        deliveryStatusAtCancellation: deliverySnapshot?.deliveryStatus ?? lock.deliveryStatus ?? null,
        assignmentStatusAtCancellation: deliverySnapshot?.assignmentStatus ?? lock.assignmentStatus ?? null,
        assignedRiderId: deliverySnapshot?.assignedRiderId ?? lock.assignedRiderId,
        paymentMethod: lock.paymentMethod,
        paymentStatusAtCancellation: lock.paymentStatus,
        cashReturnStatusAtCancellation,
        confirmNotHandedOff: lock.confirmNotHandedOff
      });
    } catch (error) {
      if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
      record = await OrderCancellationHistory.findOne({ orderId }).lean();
      if (!record) throw error;
    }
  }
  await recordAdminAudit(record);
  await CustomerDeliveryLocation.deleteOne({ orderId });
  const finalized = await Order.findOneAndUpdate(
    {
      _id: orderId,
      status: lock.previousOrderStatus,
      "cancellationLock.actorId": lock.actorId,
      "cancellationLock.requestedAt": lock.requestedAt
    },
    {
      $set: { status: "CANCELLED", cancelledAt: record.occurredAt },
      $unset: { cancellationLock: "" }
    },
    { new: true, runValidators: true }
  ).lean();
  if (!finalized) {
    const current = await Order.findById(orderId).lean();
    if (current?.status !== "CANCELLED") {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Order changed before cancellation could be finalized. Retry the same cancellation request.");
    }
  }
  if (finalized) {
    await Promise.all((finalized.items ?? []).map((item: any) =>
      MenuItem.updateOne(
        { _id: item.menuItemId, stockQuantity: { $type: "number" } as any },
        { $inc: { stockQuantity: Number(item.quantity || 0) } }
      )
    ));
  }
  await releaseCouponUsageForOrder(orderId);
  await notifySafely(`order-cancelled:${orderId}`, () => notifyCancellation(orderId, lock.actorId.toString()));
  return cancellationDto(record);
}

export async function releaseCancellationLockForRequest(orderId: string, lock: any): Promise<boolean> {
  if (!lock?.actorId || !lock?.actorRole || !lock?.reason || !lock?.requestedAt) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await Order.updateOne(
        {
          _id: orderId,
          status: { $ne: "CANCELLED" },
          "cancellationLock.actorId": lock.actorId,
          "cancellationLock.actorRole": lock.actorRole,
          "cancellationLock.reason": lock.reason,
          "cancellationLock.requestedAt": lock.requestedAt,
          "cancellationLock.confirmNotHandedOff": lock.confirmNotHandedOff === true
        },
        { $unset: { cancellationLock: "" } }
      );
      if (result.modifiedCount === 1) return true;
      const current = await Order.findById(orderId).select("status +cancellationLock").lean();
      if (!current?.cancellationLock || current.status === "CANCELLED") return true;
      if (current.cancellationLock.actorId.toString() !== lock.actorId.toString() ||
        current.cancellationLock.actorRole !== lock.actorRole ||
        current.cancellationLock.reason !== lock.reason ||
        new Date(current.cancellationLock.requestedAt).getTime() !== new Date(lock.requestedAt).getTime()) {
        return false;
      }
    } catch (error) {
      if (attempt === 1) throw error;
    }
  }
  return false;
}

export async function cancelOrder(
  actorId: string,
  actorRole: CancellationActorRole,
  orderId: string,
  requestBody: unknown
) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  const input = parseInput(requestBody, actorRole);
  const order = await Order.findById(orderId).select("+cancellationLock +paymentCollectionLock").lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  if (actorRole === "CUSTOMER" && order.customerId.toString() !== actorId) {
    throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  }
  if (order.paymentCollectionLock) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Cash collection is being confirmed for this order. Retry cancellation after that request completes.");
  }
  await validateActor(actorId, actorRole, order.restaurantId);

  const cancellation = await OrderCancellationHistory.findOne({ orderId }).lean();
  if (order.status === "CANCELLED" && !order.cancellationLock) {
    if (cancellation) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This order is already cancelled.");
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Order is cancelled but its immutable cancellation history is missing; contact support.");
  }

  let lock = order.cancellationLock;
  if (lock) {
    if (lock.actorId.toString() !== actorId || lock.actorRole !== actorRole || lock.reason !== input.reason ||
      lock.confirmNotHandedOff !== input.confirmNotHandedOff) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A cancellation request is already being completed. Retry it with the original reason.");
    }
  } else {
    const delivery = order.type === "DELIVERY" ? await Delivery.findOne({ orderId: order._id }).lean() : null;
    validateEligibility(order, delivery, actorRole, input);
    const requestedAt = new Date();
    const lockData = {
      actorId: new mongoose.Types.ObjectId(actorId),
      actorRole,
      reason: input.reason,
      requestedAt,
      previousOrderStatus: order.status,
      deliveryId: delivery?._id ?? null,
      deliveryStatus: delivery?.deliveryStatus ?? null,
      assignmentStatus: delivery?.assignmentStatus ?? null,
      assignedRiderId: delivery?.assignedRiderId ?? null,
      paymentStatus: order.paymentStatus ?? null,
      confirmNotHandedOff: input.confirmNotHandedOff,
      restaurantId: order.restaurantId,
      paymentMethod: order.paymentMethod
    };
    const locked = await Order.findOneAndUpdate(
      {
        _id: order._id,
        status: order.status,
        cancellationLock: { $exists: false },
        paymentCollectionLock: { $exists: false }
      },
      { $set: { cancellationLock: lockData } },
      { new: true, runValidators: true }
    ).select("+cancellationLock").lean();
    if (!locked?.cancellationLock) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Order changed while cancellation was being requested.");
    lock = { ...locked.cancellationLock, restaurantId: order.restaurantId, paymentMethod: order.paymentMethod };
  }

  try {
    if (lock.paymentMethod === PAYMENT_METHOD.STRIPE &&
      (lock.paymentStatus === PAYMENT_STATUS.PAID || lock.paymentStatus === PAYMENT_STATUS.PARTIALLY_REFUNDED)) {
      await refundStripeOrderOnCancellation(orderId, lock.reason);
    }
    return await completeCancellation(orderId, lock);
  } catch (error) {
    let released = false;
    let cleanupError: unknown = null;
    try {
      released = await releaseCancellationLockForRequest(orderId, lock);
    } catch (caught) {
      cleanupError = caught;
    }
    if (!released) {
      logger.error("order_cancellation.lock_release_failed", {
        orderId,
        cleanupError: cleanupError instanceof Error ? cleanupError.name : "LOCK_NOT_RELEASED"
      });
      throw new RiderError(
        503,
        "CANCELLATION_CLEANUP_FAILED",
        "Cancellation could not be completed safely; the operation may be retried. Please contact support if it persists.",
        ["cancellation"]
      );
    }
    throw error;
  }
}

export async function getOrderCancellationHistory(
  actorId: string,
  actorRole: CancellationActorRole,
  orderId: string
) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  const order = await Order.findById(orderId).select("_id customerId restaurantId").lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  await validateActor(actorId, actorRole, order.restaurantId);
  if (actorRole === "CUSTOMER" && order.customerId.toString() !== actorId) {
    throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  }
  if (actorRole === "RESTAURANT_OWNER" || actorRole === "RESTAURANT") {
    const restaurant = await Restaurant.exists({ _id: order.restaurantId, ownerId: actorId });
    if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  }
  const record = await OrderCancellationHistory.findOne({ orderId }).lean();
  return record ? cancellationDto(record) : null;
}

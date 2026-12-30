import mongoose from "mongoose";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS, type PaymentStatus } from "../constants/payment";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { RiderError } from "../utils/riderErrors";
import { isValidCents } from "../utils/money";
import { notifyPaymentCollection, notifySafely } from "./notificationEvents";
import { accrueCommissionForPickupCollection } from "./commissionLedgerService";
import { earnCompletedOrderPoints } from "./loyaltyService";

const PAYMENT_TRANSITIONS: Readonly<Record<string, readonly PaymentStatus[]>> = {
  UNPAID: ["PAID"],
  PENDING: ["PAID", "FAILED"],
  PAID: ["PARTIALLY_REFUNDED", "REFUNDED"],
  PARTIALLY_REFUNDED: ["PARTIALLY_REFUNDED", "REFUNDED"],
  FAILED: ["PENDING", "PAID"],
  REFUNDED: []
};

export function canTransitionPaymentStatus(from: string, to: PaymentStatus): boolean {
  return PAYMENT_TRANSITIONS[from]?.includes(to) ?? false;
}

export function payableAmount(order: { subtotal: number; deliveryFee?: number; platformFeeCents?: number; taxCents?: number; discountCents?: number }): number {
  const total = Math.max(0, order.subtotal + (order.deliveryFee ?? 0) + (order.platformFeeCents ?? 0) + (order.taxCents ?? 0) - (order.discountCents ?? 0));
  if (!isValidCents(total) || !Number.isSafeInteger(total)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The order payable amount is invalid.");
  }
  return total;
}

function orderReference(orderId: mongoose.Types.ObjectId | string): string {
  return String(orderId).slice(-8).toUpperCase();
}

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function paymentConflict(message: string): never {
  throw new RiderError(409, "INVALID_STATUS_TRANSITION", message);
}

export async function ensureCodPaymentInitiated(order: any): Promise<void> {
  if (order.paymentMethod !== PAYMENT_METHOD.COD || order.paymentStatus !== PAYMENT_STATUS.UNPAID) return;
  const idempotencyKey = `payment-init-${order._id.toString()}`;
  const amount = payableAmount(order);
  const existing = await PaymentHistory.findOne({ idempotencyKey }).lean();
  if (existing) {
    if (existing.amount !== amount || existing.orderId.toString() !== order._id.toString()) {
      paymentConflict("The existing payment initiation record does not match this order.");
    }
    return;
  }
  try {
    await PaymentHistory.create({
      orderId: order._id,
      restaurantId: order.restaurantId,
      orderReference: orderReference(order._id),
      amount,
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.COD,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_INITIATED,
      previousStatus: null,
      newStatus: PAYMENT_STATUS.UNPAID,
      occurredAt: order.createdAt ?? new Date(),
      actorId: order.customerId,
      actorRole: "CUSTOMER",
      idempotencyKey
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    const duplicate = await PaymentHistory.findOne({ idempotencyKey }).lean();
    if (!duplicate || duplicate.amount !== amount || duplicate.orderId.toString() !== order._id.toString()) throw error;
  }
}

function toCollectionResponse(event: any) {
  return {
    paymentMethod: PAYMENT_METHOD.COD,
    paymentStatus: PAYMENT_STATUS.PAID,
    payableAmount: event.amount,
    currency: event.currency,
    collectionStatus: "COLLECTED" as const,
    collectedAt: event.occurredAt
  };
}

async function setOrderPaid(order: any): Promise<void> {
  const currentStatus = order.paymentStatus ?? PAYMENT_STATUS.PENDING;
  if (currentStatus === PAYMENT_STATUS.PAID) return;
  if (!canTransitionPaymentStatus(currentStatus, PAYMENT_STATUS.PAID)) {
    paymentConflict(`Payment cannot transition from ${currentStatus} to PAID.`);
  }
  const filter: Record<string, unknown> = {
    _id: order._id,
    paymentMethod: PAYMENT_METHOD.COD
  };
  if (order.paymentStatus == null) {
    filter.$or = [
      { paymentStatus: PAYMENT_STATUS.PENDING },
      { paymentStatus: { $exists: false } }
    ];
  } else {
    filter.paymentStatus = currentStatus;
  }
  const update = await Order.updateOne(
    filter,
    { $set: { paymentStatus: PAYMENT_STATUS.PAID } }
  );
  if (update.modifiedCount === 1) {
    if (["COMPLETED", "DELIVERED"].includes(order.status)) {
      await earnCompletedOrderPoints({ ...order, paymentStatus: PAYMENT_STATUS.PAID }).catch(() => undefined);
    }
    return;
  }
  const current = await Order.findById(order._id).select("paymentStatus").lean();
  if (current?.paymentStatus !== PAYMENT_STATUS.PAID) {
    paymentConflict("Payment status changed while cash collection was being recorded.");
  }
}

async function finishPickupCollection(orderId: mongoose.Types.ObjectId, actorId: mongoose.Types.ObjectId, amount: number): Promise<void> {
  const updated = await Order.updateOne(
    {
      _id: orderId,
      status: "READY",
      cancellationLock: { $exists: false },
      "paymentCollectionLock.actorId": actorId,
      "paymentCollectionLock.amount": amount
    },
    {
      $set: { paymentStatus: PAYMENT_STATUS.PAID },
      $unset: { paymentCollectionLock: "" }
    }
  );
  if (updated.modifiedCount === 1) {
    const completedOrder = await Order.findById(orderId).lean();
    if (completedOrder) {
      await accrueCommissionForPickupCollection(completedOrder, actorId, "RESTAURANT_OWNER");
    }
    return;
  }
  const current = await Order.findById(orderId).select("+paymentCollectionLock").lean();
  if (current?.paymentStatus !== PAYMENT_STATUS.PAID || current.paymentCollectionLock) {
    paymentConflict("Pickup cash was recorded, but the order payment state could not be finalized. Retry the same request.");
  }
  await accrueCommissionForPickupCollection(current, actorId, "RESTAURANT_OWNER");
}

function validateCollectedAmount(value: unknown, expected: number): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new RiderError(400, "VALIDATION_ERROR", "Collected amount must be a non-negative whole number of USD cents.", ["collectedAmount"]);
  }
  if (value !== expected) {
    throw new RiderError(400, "VALIDATION_ERROR", "Collected amount must exactly match the server-calculated payable amount.", ["collectedAmount"]);
  }
}

export async function confirmCodCollection(riderUserId: string, deliveryId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(deliveryId)) throw new RiderError(400, "VALIDATION_ERROR", "Delivery ID is invalid.", ["deliveryId"]);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const unsupported = Object.keys(body).filter((key) => key !== "collectedAmount");
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);

  const [rider, delivery, user] = await Promise.all([
    RiderProfile.findOne({ userId: riderUserId }).select("_id status").lean(),
    Delivery.findById(deliveryId).lean(),
    User.findById(riderUserId).select("role status").lean()
  ]);
  if (!rider || rider.status !== "APPROVED") throw new RiderError(403, "FORBIDDEN", "An approved rider account is required.");
  if (!delivery) throw new RiderError(404, "NOT_FOUND", "Delivery was not found.");
  if (!delivery.assignedRiderId || delivery.assignedRiderId.toString() !== rider._id.toString()) {
    throw new RiderError(403, "FORBIDDEN", "This delivery is not assigned to you.");
  }
  if (!user || user.role !== "RIDER" || user.status !== "ACTIVE") throw new RiderError(403, "FORBIDDEN", "An active rider account is required.");
  const order = await Order.findById(delivery.orderId).lean();
  if (!order || order.type !== "DELIVERY" || order.paymentMethod !== PAYMENT_METHOD.COD) {
    paymentConflict("Cash collection is available only for cash-on-delivery orders.");
  }
  const amount = payableAmount(order);
  validateCollectedAmount(body.collectedAmount, amount);

  const idempotencyKey = `cod-collection-${order._id.toString()}`;
  const existing = await PaymentHistory.findOne({
    orderId: order._id,
    eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED
  }).lean();
  if (existing) {
    if (existing.actorId.toString() !== riderUserId || existing.amount !== amount) {
      paymentConflict("A cash collection record already exists for this order.");
    }
    await setOrderPaid(order);
    await notifySafely(`payment-collected:${order._id}:delivery`, () =>
      notifyPaymentCollection(order._id, PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED)
    );
    return toCollectionResponse(existing);
  }

  if (!delivery.isActive || delivery.assignmentStatus !== "ACCEPTED" || delivery.deliveryStatus !== "OUT_FOR_DELIVERY") {
    paymentConflict("Cash can be confirmed only for your active delivery that is out for delivery.");
  }
  const previousStatus = order.paymentStatus ?? PAYMENT_STATUS.PENDING;
  if (!canTransitionPaymentStatus(previousStatus, PAYMENT_STATUS.PAID)) {
    paymentConflict(`Payment cannot transition from ${previousStatus} to PAID.`);
  }

  let event;
  try {
    event = await PaymentHistory.create({
      orderId: order._id,
      restaurantId: order.restaurantId,
      orderReference: orderReference(order._id),
      amount,
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.COD,
      eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED,
      previousStatus,
      newStatus: PAYMENT_STATUS.PAID,
      occurredAt: new Date(),
      actorId: riderUserId,
      actorRole: "RIDER",
      idempotencyKey
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    event = await PaymentHistory.findOne({ orderId: order._id, eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED });
    if (!event || event.actorId.toString() !== riderUserId || event.amount !== amount) {
      paymentConflict("A cash collection record already exists for this order.");
    }
  }
  await Promise.all([
    setOrderPaid(order),
    notifySafely(`payment-collected:${order._id}:delivery`, () =>
      notifyPaymentCollection(order._id, PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED)
    )
  ]);
  return toCollectionResponse(event);
}

export async function confirmPickupCashCollection(ownerUserId: string, orderId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const unsupported = Object.keys(body).filter((key) => key !== "collectedAmount");
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);

  const owner = await User.findById(ownerUserId).select("role status emailVerified").lean();
  if (!owner || (owner.role !== "RESTAURANT_OWNER" && owner.role !== "RESTAURANT") || owner.status !== "ACTIVE" || !owner.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified restaurant owner account is required.");
  }
  const restaurant = await Restaurant.findOne({
    ownerId: owner._id,
    status: { $in: ["APPROVED", "ACTIVE"] }
  }).select("_id").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");

  const order = await Order.findOne({ _id: orderId, restaurantId: restaurant._id }).select("+cancellationLock +paymentCollectionLock").lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  if (order.cancellationLock || order.status === "CANCELLED") paymentConflict("Pickup cash cannot be collected while cancellation is underway or after cancellation.");
  if (order.type !== "PICKUP" || order.paymentMethod !== PAYMENT_METHOD.COD) {
    paymentConflict("Pickup cash collection is available only for cash-on-pickup orders.");
  }
  const amount = payableAmount(order);
  validateCollectedAmount(body.collectedAmount, amount);
  const idempotencyKey = `pickup-cash-collection-${order._id.toString()}`;
  let collectionLock = order.paymentCollectionLock;
  if (collectionLock && (collectionLock.actorId.toString() !== ownerUserId || collectionLock.amount !== amount)) {
    paymentConflict("Another cash collection request is already being completed for this order.");
  }
  const existing = await PaymentHistory.findOne({
    orderId: order._id,
    eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
  }).lean();
  if (existing) {
    if (
      existing.actorId.toString() !== ownerUserId ||
      existing.amount !== amount ||
      existing.restaurantId?.toString() !== restaurant._id.toString()
    ) {
      paymentConflict("A pickup cash collection record already exists for this order.");
    }
    if (collectionLock) {
      await finishPickupCollection(order._id, owner._id, amount);
    } else {
      await setOrderPaid(order);
    }
    await notifySafely(`payment-collected:${order._id}:pickup`, () =>
      notifyPaymentCollection(order._id, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED)
    );
    return toCollectionResponse(existing);
  }

  if (order.status !== "READY") {
    paymentConflict("Pickup cash can be confirmed only after the restaurant marks the order ready for pickup.");
  }
  const previousStatus = order.paymentStatus ?? PAYMENT_STATUS.PENDING;
  if (!canTransitionPaymentStatus(previousStatus, PAYMENT_STATUS.PAID)) {
    paymentConflict(`Payment cannot transition from ${previousStatus} to PAID.`);
  }

  if (!collectionLock) {
    const requestedAt = new Date();
    const lockedOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        status: "READY",
        paymentStatus: order.paymentStatus ?? null,
        cancellationLock: { $exists: false },
        paymentCollectionLock: { $exists: false }
      },
      { $set: { paymentCollectionLock: { actorId: owner._id, amount, requestedAt } } },
      { new: true }
    ).select("+paymentCollectionLock").lean();
    collectionLock = lockedOrder?.paymentCollectionLock;
    if (!collectionLock) {
      const current = await Order.findById(order._id).select("status +cancellationLock +paymentCollectionLock").lean();
      if (current?.paymentCollectionLock?.actorId.toString() === ownerUserId &&
        current.paymentCollectionLock.amount === amount) {
        collectionLock = current.paymentCollectionLock;
      } else {
        const racedEvent = await PaymentHistory.findOne({
          orderId: order._id,
          eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
        }).lean();
        if (racedEvent?.actorId.toString() === ownerUserId && racedEvent.amount === amount &&
          racedEvent.restaurantId?.toString() === restaurant._id.toString()) {
          await setOrderPaid(current ?? order);
          await notifySafely(`payment-collected:${order._id}:pickup`, () =>
            notifyPaymentCollection(order._id, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED)
          );
          return toCollectionResponse(racedEvent);
        }
        paymentConflict("Order changed while pickup cash collection was being started.");
      }
    }
  }

  let event;
  try {
    event = await PaymentHistory.create({
      orderId: order._id,
      restaurantId: restaurant._id,
      orderReference: orderReference(order._id),
      amount,
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.COD,
      eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED,
      previousStatus,
      newStatus: PAYMENT_STATUS.PAID,
      occurredAt: collectionLock.requestedAt,
      actorId: ownerUserId,
      actorRole: owner.role,
      idempotencyKey
    });
  } catch (error) {
    if (!isDuplicateKey(error)) {
      const recorded = await PaymentHistory.exists({
        orderId: order._id,
        eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
      });
      if (!recorded) {
        await Order.updateOne(
          {
            _id: order._id,
            "paymentCollectionLock.actorId": owner._id,
            "paymentCollectionLock.amount": amount
          },
          { $unset: { paymentCollectionLock: "" } }
        );
      }
      throw error;
    }
    event = await PaymentHistory.findOne({
      orderId: order._id,
      eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
    });
    if (
      !event ||
      event.actorId.toString() !== ownerUserId ||
      event.amount !== amount ||
      event.restaurantId?.toString() !== restaurant._id.toString()
    ) {
      paymentConflict("A pickup cash collection record already exists for this order.");
    }
  }
  await finishPickupCollection(order._id, owner._id, amount);
  await notifySafely(`payment-collected:${order._id}:pickup`, () =>
    notifyPaymentCollection(order._id, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED)
  );
  return toCollectionResponse(event);
}

export async function getCustomerPaymentDetails(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  const order = await Order.findOne({ _id: orderId, customerId }).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  const events = await PaymentHistory.find({ orderId: order._id }).sort({ occurredAt: 1, _id: 1 }).lean();
  const collection = events.find((event) =>
    event.eventType === PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED ||
    event.eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
  );
  const cashReturn = events.find((event) => event.eventType === PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED);
  const paymentConfirmation = collection ?? events.find((event) => event.eventType === PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED);
  const amount = payableAmount(order);
  const storedPaymentStatus = order.paymentStatus ?? PAYMENT_STATUS.PENDING;
  const paymentStatus = cashReturn
    ? PAYMENT_STATUS.REFUNDED
    : storedPaymentStatus === PAYMENT_STATUS.PARTIALLY_REFUNDED || storedPaymentStatus === PAYMENT_STATUS.REFUNDED
      ? storedPaymentStatus
      : paymentConfirmation
        ? PAYMENT_STATUS.PAID
        : storedPaymentStatus === PAYMENT_STATUS.PAID
          ? "UNVERIFIED"
          : storedPaymentStatus;
  const collectionStatus = order.paymentMethod !== PAYMENT_METHOD.COD
    ? "NOT_APPLICABLE"
    : collection ? "COLLECTED" : storedPaymentStatus === PAYMENT_STATUS.PAID
      ? "UNVERIFIED"
      : order.status === "CANCELLED" ? "NOT_APPLICABLE" : "OUTSTANDING";
  return {
    orderId: order._id.toString(),
    orderReference: orderReference(order._id),
    paymentMethod: order.paymentMethod,
    paymentStatus,
    payableAmount: amount,
    currency: "USD",
    collectionStatus,
    cashReturnStatus: cashReturn ? "RETURNED" : collection && order.status === "CANCELLED" ? "RETURN_DUE" : "NOT_REQUIRED",
    cashReturnedAt: cashReturn?.occurredAt ?? null,
    instructions: order.paymentMethod !== PAYMENT_METHOD.COD
      ? "Online payment is processed through Stripe Checkout. Payment status is confirmed by the signed provider webhook."
      : collection
        ? collection.eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
          ? "Restaurant pickup cash collection is confirmed."
          : "Cash collection is recorded."
        : paymentStatus === "UNVERIFIED"
          ? "This order is stored as paid, but no cash collection audit record is available. Payment is unverified; contact support."
          : order.status === "CANCELLED"
            ? "This order is cancelled. No cash collection is due."
            : order.type === "DELIVERY" ? "Pay the exact cash amount to the assigned rider at delivery." : "Pay the exact cash amount at restaurant pickup.",
    collectionType: collection?.eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
      ? "PICKUP"
      : collection?.eventType === PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED ? "DELIVERY" : null,
    collectedAt: collection?.occurredAt ?? null,
    history: events.map((event) => ({
      eventType: event.eventType,
      amount: event.amount,
      currency: event.currency,
      paymentMethod: event.paymentMethod,
      previousStatus: event.previousStatus,
      newStatus: event.newStatus,
      occurredAt: event.occurredAt
    }))
  };
}

export async function getRiderPaymentSummary(delivery: any, order: any) {
  if (!order || delivery.assignmentStatus !== "ACCEPTED" || !delivery.assignedRiderId) return null;
  const collection = order.paymentMethod === PAYMENT_METHOD.COD
    ? await PaymentHistory.findOne({
        orderId: order._id,
        eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED
      }).select("amount occurredAt").lean()
    : null;
  const amount = payableAmount(order);
  const paymentStatus = collection ? PAYMENT_STATUS.PAID : order.paymentStatus ?? PAYMENT_STATUS.PENDING;
  const collectionStatus = order.paymentMethod !== PAYMENT_METHOD.COD
    ? "NOT_APPLICABLE"
    : collection ? "COLLECTED" : paymentStatus === PAYMENT_STATUS.PAID ? "UNVERIFIED" : "OUTSTANDING";
  return {
    paymentMethod: order.paymentMethod,
    paymentStatus,
    payableAmount: amount,
    currency: "USD",
    collectionStatus,
    collectedAt: collection?.occurredAt ?? null,
    instructions: order.paymentMethod === PAYMENT_METHOD.COD
      ? collection
        ? "Cash collection recorded."
        : paymentStatus === PAYMENT_STATUS.PAID
          ? "Stored as paid without a cash collection record; do not collect or complete until verified."
          : "Collect the exact cash amount before confirming delivery."
      : "Do not collect cash for this order."
  };
}

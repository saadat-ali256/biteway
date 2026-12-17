import mongoose from "mongoose";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { OrderCancellationHistory } from "../models/OrderCancellationHistory";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { User } from "../models/User";
import { payableAmount } from "./paymentService";
import { RiderError } from "../utils/riderErrors";
import { notifyCashReturn, notifySafely } from "./notificationEvents";

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function parseReturnInput(input: unknown) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const unsupported = Object.keys(body).filter((key) => !["returnedAmount", "reason", "confirmReturned"].includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  if (typeof body.returnedAmount !== "number" || !Number.isSafeInteger(body.returnedAmount) || body.returnedAmount < 0) {
    throw new RiderError(400, "VALIDATION_ERROR", "Returned amount must be a non-negative whole number of USD cents.", ["returnedAmount"]);
  }
  if (typeof body.reason !== "string" || body.reason.trim().length < 5 || body.reason.trim().length > 1000) {
    throw new RiderError(400, "VALIDATION_ERROR", "Cash return reason must contain 5–1000 characters.", ["reason"]);
  }
  if (body.confirmReturned !== true) {
    throw new RiderError(400, "VALIDATION_ERROR", "Confirm that the full cash amount was actually returned.", ["confirmReturned"]);
  }
  return { returnedAmount: body.returnedAmount, reason: body.reason.trim() };
}

async function markOrderRefunded(orderId: mongoose.Types.ObjectId) {
  const update = await Order.updateOne(
    { _id: orderId, status: "CANCELLED", paymentStatus: { $in: [PAYMENT_STATUS.PAID, PAYMENT_STATUS.REFUNDED] } },
    { $set: { paymentStatus: PAYMENT_STATUS.REFUNDED } }
  );
  if (update.matchedCount !== 1) {
    const current = await Order.findById(orderId).select("paymentStatus").lean();
    if (current?.paymentStatus !== PAYMENT_STATUS.REFUNDED) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Cash return is recorded, but the order payment status could not be finalized. Retry the same request.");
    }
  }
}

export async function confirmCashReturn(adminUserId: string, orderId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  const { returnedAmount, reason } = parseReturnInput(input);
  const admin = await User.findById(adminUserId).select("role status emailVerified").lean();
  if (!admin || admin.role !== "SUPER_ADMIN" || admin.status !== "ACTIVE" || admin.emailVerified !== true) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified Super Admin account is required.");
  }

  const order = await Order.findById(orderId).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  if (order.status !== "CANCELLED" || order.paymentMethod !== PAYMENT_METHOD.COD) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Cash can be returned only for a cancelled cash-on-delivery order.");
  }
  const cancellation = await OrderCancellationHistory.findOne({ orderId: order._id }).lean();
  if (!cancellation) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A cancellation audit record is required before recording a cash return.");

  const [pickupCollection, deliveryCollection] = await Promise.all([
    PaymentHistory.findOne({ orderId: order._id, eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED }).lean(),
    PaymentHistory.findOne({ orderId: order._id, eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED }).lean()
  ]);
  const collection = pickupCollection ?? deliveryCollection;
  if (!collection) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "No confirmed COD collection exists. Unverified payment records cannot be returned.");
  }
  if ((order.type === "PICKUP" && collection.eventType !== PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED) ||
    (order.type === "DELIVERY" && collection.eventType !== PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Cash collection history does not match the order fulfillment type.");
  }
  const expectedAmount = payableAmount(order);
  if (expectedAmount <= 0) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "There is no positive COD amount to return for this order.");
  }
  if (collection.amount !== expectedAmount || returnedAmount !== collection.amount) {
    throw new RiderError(400, "VALIDATION_ERROR", "Only the exact fully collected amount may be recorded as returned.", ["returnedAmount"]);
  }

  const existing = await PaymentHistory.findOne({
    orderId: order._id,
    eventType: PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED
  }).lean();
  if (existing) {
    if (existing.amount !== returnedAmount || existing.newStatus !== PAYMENT_STATUS.REFUNDED) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A conflicting cash return is already recorded.");
    }
    await markOrderRefunded(order._id);
    await notifySafely(`cash-return:${order._id}`, () => notifyCashReturn(order._id, admin._id.toString()));
    return {
      orderId: order._id.toString(),
      orderReference: order._id.toString().slice(-8).toUpperCase(),
      paymentStatus: PAYMENT_STATUS.REFUNDED,
      cashReturnStatus: "RETURNED" as const,
      returnedAmount: existing.amount,
      currency: existing.currency,
      returnedAt: existing.occurredAt,
      reason: existing.reason ?? null,
      actorId: existing.actorId.toString()
    };
  }
  if (order.paymentStatus !== PAYMENT_STATUS.PAID) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The order payment is not recorded as paid; reconcile its collection before returning cash.");
  }

  const idempotencyKey = `cash-return-${order._id.toString()}`;
  let event;
  try {
    event = await PaymentHistory.create({
      orderId: order._id,
      restaurantId: order.restaurantId,
      orderReference: order._id.toString().slice(-8).toUpperCase(),
      amount: returnedAmount,
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.COD,
      eventType: PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED,
      previousStatus: PAYMENT_STATUS.PAID,
      newStatus: PAYMENT_STATUS.REFUNDED,
      occurredAt: new Date(),
      actorId: admin._id,
      actorRole: "SUPER_ADMIN",
      reason,
      idempotencyKey
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    event = await PaymentHistory.findOne({
      orderId: order._id,
      eventType: PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED
    });
    if (!event || event.amount !== returnedAmount || event.newStatus !== PAYMENT_STATUS.REFUNDED) throw error;
  }

  await markOrderRefunded(order._id);
  await notifySafely(`cash-return:${order._id}`, () => notifyCashReturn(order._id, admin._id.toString()));
  return {
    orderId: order._id.toString(),
    orderReference: order._id.toString().slice(-8).toUpperCase(),
    paymentStatus: PAYMENT_STATUS.REFUNDED,
    cashReturnStatus: "RETURNED" as const,
    returnedAmount: event.amount,
    currency: event.currency,
    returnedAt: event.occurredAt,
    reason: event.reason,
    actorId: event.actorId.toString()
  };
}

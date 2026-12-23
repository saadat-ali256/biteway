import mongoose from "mongoose";
import type Stripe from "stripe";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { RefundRequest, REFUND_REQUEST_STATUS } from "../models/RefundRequest";
import { getStripeClient } from "./stripePaymentService";
import { RiderError } from "../utils/riderErrors";
import { payableAmount } from "./paymentService";
import { accrueCommissionForOrder, reverseCommissionForRefund } from "./commissionLedgerService";

type RefundDecision = "APPROVE" | "REJECT";
type StripeRefundUpdate = Pick<Stripe.Refund, "id" | "status" | "amount" | "payment_intent" | "failure_reason" | "metadata">;
type RefundRequestRecord = {
  _id: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  customerId: mongoose.Types.ObjectId;
  amount: number;
  reason: string;
  status: string;
  reviewedBy?: mongoose.Types.ObjectId | null;
  reviewedAt?: Date | null;
  reviewReason?: string | null;
  providerRefundId?: string | null;
  failureReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseReason(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length < 5 || value.trim().length > 1000) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must contain 5–1000 characters.`, [field]);
  }
  return value.trim();
}

function refundDto(request: RefundRequestRecord) {
  return {
    id: request._id.toString(),
    orderId: request.orderId.toString(),
    customerId: request.customerId.toString(),
    amount: request.amount,
    reason: request.reason,
    status: request.status,
    reviewedBy: request.reviewedBy?.toString() ?? null,
    reviewedAt: request.reviewedAt ?? null,
    reviewReason: request.reviewReason ?? null,
    providerRefundId: request.providerRefundId ?? null,
    failureReason: request.failureReason ?? null,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt
  };
}

async function getRefundedAmount(orderId: mongoose.Types.ObjectId | string): Promise<number> {
  const [result] = await PaymentHistory.aggregate<{ total: number }>([
    {
      $match: {
        orderId: new mongoose.Types.ObjectId(orderId.toString()),
        paymentMethod: PAYMENT_METHOD.STRIPE,
        eventType: {
          $in: [PAYMENT_EVENT_TYPE.PAYMENT_REFUNDED, PAYMENT_EVENT_TYPE.PAYMENT_PARTIALLY_REFUNDED]
        }
      }
    },
    { $group: { _id: null, total: { $sum: "$amount" } } }
  ]);
  return result?.total ?? 0;
}

export async function createCustomerRefundRequest(
  customerId: string,
  orderId: string,
  input: unknown
) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  }
  if (!isRecord(input)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  const unsupported = Object.keys(input).filter((key) => !["amount", "reason"].includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  const amount = input.amount;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 1) {
    throw new RiderError(400, "VALIDATION_ERROR", "Refund amount must be a positive whole number of USD cents.", ["amount"]);
  }
  const reason = parseReason(input.reason, "reason");
  const order = await Order.findOne({ _id: orderId, customerId }).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  if (order.paymentMethod !== PAYMENT_METHOD.STRIPE ||
    order.paymentStatus !== PAYMENT_STATUS.PAID && order.paymentStatus !== PAYMENT_STATUS.PARTIALLY_REFUNDED) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only paid online orders can be refunded.");
  }
  if (!["DELIVERED", "COMPLETED", "CANCELLED"].includes(order.status)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Refund requests are available after an order is delivered, completed, or cancelled.");
  }

  const existing = await RefundRequest.findOne({
    orderId: order._id,
    status: { $in: [REFUND_REQUEST_STATUS.PENDING, REFUND_REQUEST_STATUS.PROCESSING] }
  }).lean();
  if (existing) {
    if (existing.customerId.toString() === customerId && existing.amount === amount && existing.reason === reason) {
      return refundDto(existing);
    }
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A refund request for this order is already being reviewed.");
  }

  const remaining = payableAmount(order) - await getRefundedAmount(order._id);
  if (amount > remaining) {
    throw new RiderError(400, "VALIDATION_ERROR", "Refund amount exceeds the remaining refundable balance.", ["amount"]);
  }
  try {
    const request = await RefundRequest.create({
      orderId: order._id,
      customerId,
      amount,
      reason
    });
    return refundDto(request);
  } catch (error) {
    if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
    const openRequest = await RefundRequest.findOne({
      orderId: order._id,
      status: { $in: [REFUND_REQUEST_STATUS.PENDING, REFUND_REQUEST_STATUS.PROCESSING] }
    }).lean();
    if (!openRequest) throw error;
    if (openRequest.customerId.toString() === customerId && openRequest.amount === amount && openRequest.reason === reason) {
      return refundDto(openRequest);
    }
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A refund request for this order is already being reviewed.");
  }
}

export async function listCustomerRefundRequests(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  }
  const order = await Order.exists({ _id: orderId, customerId }).select("_id");
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  const requests = await RefundRequest.find({ orderId, customerId }).sort({ createdAt: -1 }).lean();
  return requests.map(refundDto);
}

export async function listRefundRequests() {
  const requests = await RefundRequest.find()
    .sort({ createdAt: -1, _id: -1 })
    .limit(100)
    .lean();
  const orderIds = [...new Set(requests.map((request) => request.orderId.toString()))];
  const orders = await Order.find({ _id: { $in: orderIds } }).select("restaurantId").lean();
  const restaurantsByOrder = new Map(orders.map((order) => [order._id.toString(), order.restaurantId.toString()]));
  return requests.map((request) => ({
    ...refundDto(request),
    restaurantId: restaurantsByOrder.get(request.orderId.toString()) ?? null,
    orderReference: request.orderId.toString().slice(-8).toUpperCase()
  }));
}

async function recordSuccessfulRefund(request: RefundRequestRecord, refund: StripeRefundUpdate): Promise<void> {
  const order = await Order.findById(request.orderId).lean();
  if (!order || order.paymentMethod !== PAYMENT_METHOD.STRIPE) {
    throw new Error("Refund request no longer references a Stripe order.");
  }
  if (refund.amount !== request.amount || refund.metadata?.bitewayOrderId !== request.orderId.toString()) {
    throw new Error("Stripe refund amount or order metadata does not match the refund request.");
  }
  const payment = await PaymentHistory.findOne({
    orderId: order._id,
    paymentMethod: PAYMENT_METHOD.STRIPE,
    eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED
  }).sort({ occurredAt: -1 }).lean();
  const paymentIntentId = typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id;
  const knownIntentMatches = Boolean(
    paymentIntentId &&
    (order.stripePaymentIntentId === paymentIntentId || payment?.providerReference === paymentIntentId)
  );
  const conflictingOrderIntent = Boolean(
    order.stripePaymentIntentId && paymentIntentId && order.stripePaymentIntentId !== paymentIntentId
  );
  const conflictingPaymentIntent = Boolean(
    payment?.providerReference?.startsWith("pi_") &&
    paymentIntentId &&
    payment.providerReference !== paymentIntentId
  );
  if (!payment || !paymentIntentId || !knownIntentMatches || conflictingOrderIntent || conflictingPaymentIntent) {
    throw new Error("Stripe refund does not match the confirmed payment intent.");
  }
  const previouslyRefunded = await getRefundedAmount(order._id);
  const eventType = previouslyRefunded + request.amount >= payableAmount(order)
    ? PAYMENT_EVENT_TYPE.PAYMENT_REFUNDED
    : PAYMENT_EVENT_TYPE.PAYMENT_PARTIALLY_REFUNDED;
  const previousStatus = order.paymentStatus ?? PAYMENT_STATUS.PAID;
  const idempotencyKey = `stripe-refund-${refund.id}`;
  const actorId = request.reviewedBy ?? request.customerId;
  const actorRole = request.reviewedBy ? "SUPER_ADMIN" : "SYSTEM";
  if (!(await PaymentHistory.exists({ idempotencyKey }))) {
    try {
      await PaymentHistory.create({
        orderId: order._id,
        restaurantId: order.restaurantId,
        orderReference: order._id.toString().slice(-8).toUpperCase(),
        amount: request.amount,
        currency: "USD",
        paymentMethod: PAYMENT_METHOD.STRIPE,
        eventType,
        previousStatus,
        newStatus: eventType === PAYMENT_EVENT_TYPE.PAYMENT_REFUNDED
          ? PAYMENT_STATUS.REFUNDED
          : PAYMENT_STATUS.PARTIALLY_REFUNDED,
        occurredAt: new Date(),
        actorId,
        actorRole,
        reason: request.reviewReason,
        idempotencyKey,
        providerReference: refund.id
      });
    } catch (error) {
      if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000) ||
        !(await PaymentHistory.exists({ idempotencyKey }))) throw error;
    }
  }
  const refunded = await getRefundedAmount(order._id);
  const status = refunded >= payableAmount(order) ? PAYMENT_STATUS.REFUNDED : PAYMENT_STATUS.PARTIALLY_REFUNDED;
  await Order.updateOne(
    { _id: order._id, paymentMethod: PAYMENT_METHOD.STRIPE, paymentStatus: { $in: [PAYMENT_STATUS.PAID, PAYMENT_STATUS.PARTIALLY_REFUNDED] } },
    { $set: { paymentStatus: status } }
  );
  const adjustedOrder = await Order.findById(order._id).lean();
  if (adjustedOrder) {
    await accrueCommissionForOrder({
      order: adjustedOrder,
      actorId,
      actorRole,
      providerReference: refund.id
    });
    await reverseCommissionForRefund({
      order: adjustedOrder,
      refundId: refund.id,
      refundAmountCents: request.amount,
      administratorId: actorId,
      actorRole,
      providerReference: refund.id
    });
  }
}

async function syncStripeRefund(request: RefundRequestRecord, stripe: Stripe, paymentIntentId: string) {
  const refund = await stripe.refunds.create({
    payment_intent: paymentIntentId,
    amount: request.amount,
    metadata: {
      bitewayRefundRequestId: request._id.toString(),
      bitewayOrderId: request.orderId.toString(),
      ...(request.reviewedBy ? {} : { bitewayCancellationRefund: "true" })
    }
  }, { idempotencyKey: `biteway-refund-request-${request._id}` });

  const status = refund.status === "succeeded"
    ? REFUND_REQUEST_STATUS.SUCCEEDED
    : refund.status === "failed" || refund.status === "canceled"
      ? REFUND_REQUEST_STATUS.FAILED
      : REFUND_REQUEST_STATUS.PROCESSING;
  if (status === REFUND_REQUEST_STATUS.SUCCEEDED) await recordSuccessfulRefund(request, refund);
  const updated = await RefundRequest.findByIdAndUpdate(request._id, {
    $set: {
      status,
      providerRefundId: refund.id,
      failureReason: status === REFUND_REQUEST_STATUS.FAILED ? refund.failure_reason ?? "Stripe could not complete the refund." : null
    }
  }, { new: true }).lean();
  return updated ? refundDto(updated) : refundDto(request);
}

export async function refundStripeOrderOnCancellation(orderId: string, reason: string) {
  const order = await Order.findById(orderId).lean();
  if (!order || order.paymentMethod !== PAYMENT_METHOD.STRIPE) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The online payment order is unavailable for refund.");
  }
  if (order.paymentStatus === PAYMENT_STATUS.REFUNDED) return { status: REFUND_REQUEST_STATUS.SUCCEEDED };
  if (order.paymentStatus !== PAYMENT_STATUS.PAID && order.paymentStatus !== PAYMENT_STATUS.PARTIALLY_REFUNDED) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only a completed online payment can be automatically refunded.");
  }

  const remaining = payableAmount(order) - await getRefundedAmount(order._id);
  if (remaining <= 0) {
    await Order.updateOne(
      { _id: order._id, paymentMethod: PAYMENT_METHOD.STRIPE },
      { $set: { paymentStatus: PAYMENT_STATUS.REFUNDED } }
    );
    return { status: REFUND_REQUEST_STATUS.SUCCEEDED };
  }

  const stripe = getStripeClient();
  const confirmedPayment = await PaymentHistory.findOne({
    orderId: order._id,
    paymentMethod: PAYMENT_METHOD.STRIPE,
    eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED
  }).sort({ occurredAt: -1 }).lean();
  let paymentIntentId = order.stripePaymentIntentId ?? confirmedPayment?.providerReference ?? null;
  if ((!paymentIntentId || !paymentIntentId.startsWith("pi_")) && order.stripeCheckoutSessionId) {
    const session = await stripe.checkout.sessions.retrieve(order.stripeCheckoutSessionId);
    const intent = session.payment_intent;
    paymentIntentId = typeof intent === "string" ? intent : intent?.id ?? null;
  }
  if (!paymentIntentId || !paymentIntentId.startsWith("pi_")) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A confirmed Stripe payment reference is unavailable for this order.");
  }
  if (confirmedPayment?.providerReference && confirmedPayment.providerReference !== paymentIntentId) {
    throw new Error("Stored Stripe payment reference does not match the order's payment intent.");
  }

  let request = await RefundRequest.findOne({
    orderId: order._id,
    status: { $in: [REFUND_REQUEST_STATUS.PENDING, REFUND_REQUEST_STATUS.PROCESSING] }
  }).lean();
  if (request?.status === REFUND_REQUEST_STATUS.PROCESSING && request.amount !== remaining) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Another refund is already processing. Retry cancellation after it completes.");
  }
  if (request?.status === REFUND_REQUEST_STATUS.PENDING && request.amount !== remaining) {
    await RefundRequest.findOneAndUpdate(
      { _id: request._id, status: REFUND_REQUEST_STATUS.PENDING },
      {
        $set: {
          status: REFUND_REQUEST_STATUS.REJECTED,
          reviewedAt: new Date(),
          reviewReason: "Superseded by the automatic full refund for this cancelled order."
        }
      }
    );
    request = null;
  }
  if (!request) {
    const created = await RefundRequest.create({
      orderId: order._id,
      customerId: order.customerId,
      amount: remaining,
      reason: `Automatic cancellation refund: ${reason}`.slice(0, 1000),
      status: REFUND_REQUEST_STATUS.PROCESSING,
      reviewedAt: new Date(),
      reviewReason: "Automatically submitted because the paid order was cancelled."
    });
    request = created.toObject();
  } else if (request.status === REFUND_REQUEST_STATUS.PENDING) {
    const approved = await RefundRequest.findOneAndUpdate(
      { _id: request._id, status: REFUND_REQUEST_STATUS.PENDING },
      {
        $set: {
          status: REFUND_REQUEST_STATUS.PROCESSING,
          reviewedAt: new Date(),
          reviewReason: "Automatically submitted because the paid order was cancelled."
        }
      },
      { new: true }
    ).lean();
    if (!approved) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The refund request changed while cancellation was being completed.");
    request = approved;
  }

  const result = await syncStripeRefund(request as RefundRequestRecord, stripe, paymentIntentId);
  if (result.status === REFUND_REQUEST_STATUS.FAILED) {
    throw new RiderError(502, "PAYMENT_PROVIDER_UNAVAILABLE", "Stripe could not start the cancellation refund. Retry cancellation or contact support.");
  }
  return { status: result.status };
}

export async function decideRefundRequest(
  administratorId: string,
  requestId: string,
  decision: RefundDecision,
  input: unknown
) {
  if (!mongoose.Types.ObjectId.isValid(requestId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Refund request ID is invalid.", ["requestId"]);
  }
  if (!isRecord(input)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  const unsupported = Object.keys(input).filter((key) => key !== "reason");
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  const reviewReason = parseReason(input.reason, "reason");
  const request = await RefundRequest.findById(requestId).lean();
  if (!request) throw new RiderError(404, "NOT_FOUND", "Refund request was not found.");
  if (request.status === REFUND_REQUEST_STATUS.SUCCEEDED || request.status === REFUND_REQUEST_STATUS.REJECTED) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This refund request has already been resolved.");
  }

  if (decision === "REJECT") {
    if (request.status !== REFUND_REQUEST_STATUS.PENDING) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A refund being processed by Stripe cannot be rejected.");
    }
    const rejected = await RefundRequest.findOneAndUpdate(
      { _id: request._id, status: REFUND_REQUEST_STATUS.PENDING },
      {
        $set: {
          status: REFUND_REQUEST_STATUS.REJECTED,
          reviewedBy: administratorId,
          reviewedAt: new Date(),
          reviewReason
        }
      },
      { new: true }
    ).lean();
    if (!rejected) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Refund request changed before it could be rejected.");
    await AdminAuditLog.create({
      administratorId,
      action: "REFUND_REJECT",
      entityType: "REFUND_REQUEST",
      entityId: request._id.toString(),
      at: rejected.reviewedAt ?? new Date(),
      reason: reviewReason,
      metadata: { orderId: request.orderId.toString(), amount: request.amount }
    });
    return refundDto(rejected);
  }

  const stripe = getStripeClient();
  const order = await Order.findById(request.orderId).lean();
  if (!order || order.paymentMethod !== PAYMENT_METHOD.STRIPE ||
    order.paymentStatus !== PAYMENT_STATUS.PAID && order.paymentStatus !== PAYMENT_STATUS.PARTIALLY_REFUNDED) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The order is no longer eligible for a Stripe refund.");
  }
  const payment = await PaymentHistory.findOne({
    orderId: order._id,
    paymentMethod: PAYMENT_METHOD.STRIPE,
    eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED
  }).sort({ occurredAt: -1 }).lean();
  let paymentIntentId = order.stripePaymentIntentId ?? payment?.providerReference ?? null;
  if ((!paymentIntentId || !paymentIntentId.startsWith("pi_")) && order.stripeCheckoutSessionId) {
    const session = await stripe.checkout.sessions.retrieve(order.stripeCheckoutSessionId);
    const intent = session.payment_intent;
    paymentIntentId = typeof intent === "string" ? intent : intent?.id ?? null;
  }
  if (!paymentIntentId || !paymentIntentId.startsWith("pi_")) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A confirmed Stripe payment reference is unavailable for this order.");
  }
  if (payment?.providerReference?.startsWith("pi_") && payment.providerReference !== paymentIntentId) {
    throw new Error("Stored Stripe payment reference does not match the order's payment intent.");
  }
  const previousRefundedAmount = await getRefundedAmount(order._id);
  if (request.amount > payableAmount(order) - previousRefundedAmount) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The requested refund exceeds the remaining refundable balance.");
  }

  let approved = request;
  if (request.status === REFUND_REQUEST_STATUS.PENDING) {
    const transitioned = await RefundRequest.findOneAndUpdate(
      { _id: request._id, status: REFUND_REQUEST_STATUS.PENDING },
      {
        $set: {
          status: REFUND_REQUEST_STATUS.PROCESSING,
          reviewedBy: administratorId,
          reviewedAt: new Date(),
          reviewReason
        }
      },
      { new: true }
    ).lean();
    if (!transitioned) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Refund request changed before approval.");
    approved = transitioned;
    await AdminAuditLog.create({
      administratorId,
      action: "REFUND_APPROVE",
      entityType: "REFUND_REQUEST",
      entityId: request._id.toString(),
      at: transitioned.reviewedAt ?? new Date(),
      reason: reviewReason,
      metadata: { orderId: request.orderId.toString(), amount: request.amount }
    });
  } else if (request.reviewedBy?.toString() !== administratorId) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only the approving administrator can retry this Stripe refund.");
  }
  return syncStripeRefund(approved, stripe, paymentIntentId);
}

export async function issueAdminOrderRefund(administratorId: string, orderId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  }
  if (!isRecord(input)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  const unsupported = Object.keys(input).filter((key) => !["amount", "reason"].includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  const amount = input.amount;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 1) {
    throw new RiderError(400, "VALIDATION_ERROR", "Refund amount must be a positive whole number of USD cents.", ["amount"]);
  }
  const reason = parseReason(input.reason, "reason");
  const order = await Order.findById(orderId).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  if (order.paymentMethod !== PAYMENT_METHOD.STRIPE ||
    order.paymentStatus !== PAYMENT_STATUS.PAID && order.paymentStatus !== PAYMENT_STATUS.PARTIALLY_REFUNDED) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only paid online orders can be refunded.");
  }
  if (!["DELIVERED", "COMPLETED", "CANCELLED"].includes(order.status)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Refunds are available after an order is delivered, completed, or cancelled.");
  }
  const remaining = payableAmount(order) - await getRefundedAmount(order._id);
  if (amount > remaining) {
    throw new RiderError(400, "VALIDATION_ERROR", "Refund amount exceeds the remaining refundable balance.", ["amount"]);
  }
  const openRequest = await RefundRequest.findOne({
    orderId: order._id,
    status: { $in: [REFUND_REQUEST_STATUS.PENDING, REFUND_REQUEST_STATUS.PROCESSING] }
  }).lean();
  if (openRequest) {
    if (openRequest.amount === amount &&
      (openRequest.status === REFUND_REQUEST_STATUS.PENDING ||
        openRequest.status === REFUND_REQUEST_STATUS.PROCESSING && openRequest.reviewedBy?.toString() === administratorId)) {
      return decideRefundRequest(administratorId, openRequest._id.toString(), "APPROVE", {
        reason: openRequest.status === REFUND_REQUEST_STATUS.PROCESSING
          ? openRequest.reviewReason ?? reason
          : reason
      });
    }
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A refund for this order is already being reviewed or processed.");
  }

  let request: { _id: mongoose.Types.ObjectId };
  try {
    request = await RefundRequest.create({
      orderId: order._id,
      customerId: order.customerId,
      amount,
      reason
    });
  } catch (error) {
    if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A refund for this order is already being reviewed or processed.");
  }
  return decideRefundRequest(administratorId, request._id.toString(), "APPROVE", { reason });
}

export async function handleStripeRefundUpdated(refund: StripeRefundUpdate): Promise<void> {
  const requestId = refund.metadata?.bitewayRefundRequestId;
  if (!requestId || !mongoose.Types.ObjectId.isValid(requestId)) return;
  const request = await RefundRequest.findById(requestId).lean();
  if (!request) throw new Error("Stripe refund references an unknown BiteWay refund request.");
  if (request.providerRefundId && request.providerRefundId !== refund.id) {
    throw new Error("Stripe refund ID does not match the approved refund request.");
  }
  if (refund.status === "succeeded") {
    if (request.status !== REFUND_REQUEST_STATUS.PROCESSING && request.status !== REFUND_REQUEST_STATUS.SUCCEEDED) {
      throw new Error("Stripe refund succeeded for a request that was not being processed.");
    }
    await recordSuccessfulRefund(request, refund);
    const updated = await RefundRequest.findOneAndUpdate(
      { _id: request._id, status: { $in: [REFUND_REQUEST_STATUS.PROCESSING, REFUND_REQUEST_STATUS.SUCCEEDED] } },
      { $set: { status: REFUND_REQUEST_STATUS.SUCCEEDED, providerRefundId: refund.id, failureReason: null } },
      { new: true }
    ).lean();
    if (!updated && request.status !== REFUND_REQUEST_STATUS.SUCCEEDED) {
      throw new Error("Refund request changed before the successful Stripe refund could be recorded.");
    }
  } else if (refund.status === "failed" || refund.status === "canceled") {
    await RefundRequest.updateOne(
      { _id: request._id, status: REFUND_REQUEST_STATUS.PROCESSING },
      { $set: { status: REFUND_REQUEST_STATUS.FAILED, providerRefundId: refund.id, failureReason: refund.failure_reason ?? "Stripe could not complete the refund." } }
    );
  }
}

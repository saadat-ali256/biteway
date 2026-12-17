import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import Stripe from "stripe";
import app from "../app";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { Delivery } from "../models/Delivery";
import { Notification } from "../models/Notification";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { RefundRequest, REFUND_REQUEST_STATUS } from "../models/RefundRequest";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function eventPayload(type: Stripe.Event.Type, object: Record<string, unknown>): string {
  return JSON.stringify({
    id: `evt_${randomBytes(12).toString("hex")}`,
    object: "event",
    api_version: null,
    created: Math.floor(Date.now() / 1000),
    data: { object },
    livemode: false,
    pending_webhooks: 1,
    request: null,
    type
  });
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Stripe webhook tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Stripe webhook tests require a local MongoDB host.");
  }

  const databaseName = `food_delivery_stripe_webhook_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  const previousStripeSecret = process.env.STRIPE_SECRET_KEY;
  const previousWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const stripeSecret = `sk_test_local_only_${randomBytes(24).toString("hex")}`;
  const webhookSecret = `whsec_${randomBytes(32).toString("base64url")}`;
  const stripe = new Stripe(stripeSecret);
  let server: Server | undefined;

  try {
    process.env.STRIPE_SECRET_KEY = stripeSecret;
    process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;
    await mongoose.connect(uri, { dbName: databaseName });
    await Promise.all([
      Delivery.init(),
      Notification.init(),
      Order.init(),
      PaymentHistory.init(),
      RefundRequest.init(),
      Restaurant.init(),
      User.init()
    ]);

    const suffix = randomBytes(6).toString("hex");
    const customer = await User.create({
      name: "Stripe Webhook Test Customer",
      email: `stripe-webhook-customer-${suffix}@example.test`,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true
    });
    const owner = await User.create({
      name: "Stripe Webhook Test Owner",
      email: `stripe-webhook-owner-${suffix}@example.test`,
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true
    });
    const administrator = await User.create({
      name: "Stripe Webhook Test Admin",
      email: `stripe-webhook-admin-${suffix}@example.test`,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      emailVerified: true
    });
    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: "Stripe Webhook Test Restaurant",
      address: "100 Test Road",
      status: "ACTIVE"
    });

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const address = server.address() as AddressInfo;
    const endpoint = `http://127.0.0.1:${address.port}/api/payments/stripe/webhook`;

    const postWebhook = async (payload: string, signature?: string): Promise<Response> => {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (signature) headers.set("stripe-signature", signature);
      return fetch(endpoint, { method: "POST", headers, body: payload });
    };
    const sign = (payload: string, secret = webhookSecret): string =>
      stripe.webhooks.generateTestHeaderString({ payload, secret });
    const makeOrder = (input: {
      type: "DELIVERY" | "PICKUP";
      paymentStatus: typeof PAYMENT_STATUS[keyof typeof PAYMENT_STATUS];
      sessionId: string;
      amount: number;
      status?: "PLACED" | "COMPLETED";
    }) => Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: input.type,
      status: input.status ?? "PLACED",
      items: [{ itemName: "Webhook test meal", unitPrice: input.amount, quantity: 1, lineTotal: input.amount }],
      subtotal: input.amount,
      deliveryFee: 0,
      paymentMethod: PAYMENT_METHOD.STRIPE,
      paymentStatus: input.paymentStatus,
      stripeCheckoutSessionId: input.sessionId
    });

    const paidSessionId = `cs_test_paid_${suffix}`;
    const paidOrder = await makeOrder({
      type: "DELIVERY",
      paymentStatus: PAYMENT_STATUS.PENDING,
      sessionId: paidSessionId,
      amount: 2500
    });
    const completedSession = {
      id: paidSessionId,
      object: "checkout.session",
      metadata: { orderId: paidOrder.id, customerId: customer.id },
      currency: "usd",
      amount_total: 2500,
      mode: "payment",
      payment_status: "paid",
      payment_intent: `pi_test_${suffix}`,
      status: "complete"
    };
    const completedPayload = eventPayload("checkout.session.completed", completedSession);
    const badSignature = sign(completedPayload, `whsec_invalid_${suffix}`);
    const invalidResponse = await postWebhook(completedPayload, badSignature);
    assert(invalidResponse.status === 400, "A webhook with an invalid Stripe signature was accepted.");
    assert((await Order.findById(paidOrder._id).lean())?.paymentStatus === PAYMENT_STATUS.PENDING, "Invalid signature changed payment state.");
    const missingSignatureResponse = await postWebhook(completedPayload);
    assert(missingSignatureResponse.status === 400, "A webhook without a signature was accepted.");

    const validSignature = sign(completedPayload);
    const paidResponse = await postWebhook(completedPayload, validSignature);
    assert(paidResponse.status === 200, "Valid test-signed Checkout completion was rejected.");
    assert((await Order.findById(paidOrder._id).lean())?.paymentStatus === PAYMENT_STATUS.PAID, "Valid completion did not mark the matching order paid.");
    assert(await Delivery.countDocuments({ orderId: paidOrder._id }) === 1, "Successful payment did not create exactly one delivery.");
    assert(await PaymentHistory.countDocuments({
      orderId: paidOrder._id,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED,
      idempotencyKey: `stripe-payment-captured-${paidSessionId}`
    }) === 1, "Successful payment ledger event is missing or duplicated.");

    const replayedCompletion = eventPayload("checkout.session.completed", completedSession);
    const duplicatePaidResponse = await postWebhook(replayedCompletion, sign(replayedCompletion));
    assert(duplicatePaidResponse.status === 200, "Duplicate successful webhook delivery was not acknowledged.");
    assert(await PaymentHistory.countDocuments({
      orderId: paidOrder._id,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED
    }) === 1, "Duplicate successful webhook created another payment event.");
    assert(await Delivery.countDocuments({ orderId: paidOrder._id }) === 1, "Duplicate successful webhook created another delivery.");

    const failedSessionId = `cs_test_failed_${suffix}`;
    const failedOrder = await makeOrder({
      type: "DELIVERY",
      paymentStatus: PAYMENT_STATUS.PENDING,
      sessionId: failedSessionId,
      amount: 1800
    });
    const failedSession = {
      id: failedSessionId,
      object: "checkout.session",
      metadata: { orderId: failedOrder.id, customerId: customer.id },
      currency: "usd",
      amount_total: 1800,
      mode: "payment",
      payment_status: "unpaid",
      payment_intent: null,
      status: "complete"
    };
    const failedPayload = eventPayload("checkout.session.async_payment_failed", failedSession);
    const failedResponse = await postWebhook(failedPayload, sign(failedPayload));
    assert(failedResponse.status === 200, "Valid test-signed payment failure was rejected.");
    assert((await Order.findById(failedOrder._id).lean())?.paymentStatus === PAYMENT_STATUS.FAILED, "Failed payment did not update the order.");
    assert(await Delivery.countDocuments({ orderId: failedOrder._id }) === 0, "Failed payment created a delivery.");
    const duplicateFailedPayload = eventPayload("checkout.session.async_payment_failed", failedSession);
    const duplicateFailedResponse = await postWebhook(duplicateFailedPayload, sign(duplicateFailedPayload));
    assert(duplicateFailedResponse.status === 200, "Duplicate payment failure webhook was not acknowledged.");
    assert(await PaymentHistory.countDocuments({
      orderId: failedOrder._id,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_FAILED
    }) === 1, "Duplicate failed-payment webhook created another payment event.");

    const partialRefundOrder = await makeOrder({
      type: "PICKUP",
      paymentStatus: PAYMENT_STATUS.PAID,
      sessionId: `cs_test_refund_${suffix}`,
      amount: 3000,
      status: "COMPLETED"
    });
    const paymentIntentId = `pi_test_refund_${suffix}`;
    await PaymentHistory.create({
      orderId: partialRefundOrder._id,
      restaurantId: restaurant._id,
      orderReference: partialRefundOrder.id.slice(-8).toUpperCase(),
      amount: 3000,
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.STRIPE,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED,
      previousStatus: PAYMENT_STATUS.PENDING,
      newStatus: PAYMENT_STATUS.PAID,
      occurredAt: new Date(),
      actorId: customer._id,
      actorRole: "SYSTEM",
      idempotencyKey: `stripe-webhook-test-payment-${suffix}`,
      providerReference: paymentIntentId
    });
    const refundId = `re_test_${suffix}`;
    const refundRequest = await RefundRequest.create({
      orderId: partialRefundOrder._id,
      customerId: customer._id,
      amount: 500,
      reason: "Synthetic partial-refund webhook test",
      status: REFUND_REQUEST_STATUS.PROCESSING,
      reviewedBy: administrator._id,
      reviewedAt: new Date(),
      reviewReason: "Approved for local webhook test.",
      providerRefundId: refundId
    });
    const successfulRefund = {
      id: refundId,
      object: "refund",
      amount: 500,
      status: "succeeded",
      payment_intent: paymentIntentId,
      failure_reason: null,
      metadata: { bitewayRefundRequestId: refundRequest.id, bitewayOrderId: partialRefundOrder.id }
    };
    const refundPayload = eventPayload("refund.updated", successfulRefund);
    const refundResponse = await postWebhook(refundPayload, sign(refundPayload));
    assert(refundResponse.status === 200, "Valid test-signed refund webhook was rejected.");
    assert((await RefundRequest.findById(refundRequest._id).lean())?.status === REFUND_REQUEST_STATUS.SUCCEEDED, "Successful refund did not resolve its request.");
    assert((await Order.findById(partialRefundOrder._id).lean())?.paymentStatus === PAYMENT_STATUS.PARTIALLY_REFUNDED, "Successful partial refund did not update payment status.");
    assert(await PaymentHistory.countDocuments({
      orderId: partialRefundOrder._id,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_PARTIALLY_REFUNDED,
      idempotencyKey: `stripe-refund-${refundId}`
    }) === 1, "Successful refund ledger entry is missing or duplicated.");

    const replayedRefundPayload = eventPayload("refund.updated", successfulRefund);
    const duplicateRefundResponse = await postWebhook(replayedRefundPayload, sign(replayedRefundPayload));
    assert(duplicateRefundResponse.status === 200, "Duplicate successful refund webhook was not acknowledged.");
    assert(await PaymentHistory.countDocuments({
      orderId: partialRefundOrder._id,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_PARTIALLY_REFUNDED
    }) === 1, "Duplicate refund webhook created another ledger entry.");

    const failedRefundOrder = await makeOrder({
      type: "PICKUP",
      paymentStatus: PAYMENT_STATUS.PAID,
      sessionId: `cs_test_refund_failed_${suffix}`,
      amount: 1200,
      status: "COMPLETED"
    });
    const failedRefundId = `re_test_failed_${suffix}`;
    const failedRefundRequest = await RefundRequest.create({
      orderId: failedRefundOrder._id,
      customerId: customer._id,
      amount: 300,
      reason: "Synthetic failed-refund webhook test",
      status: REFUND_REQUEST_STATUS.PROCESSING,
      reviewedBy: administrator._id,
      reviewedAt: new Date(),
      reviewReason: "Approved for local webhook test.",
      providerRefundId: failedRefundId
    });
    const failedRefund = {
      id: failedRefundId,
      object: "refund",
      amount: 300,
      status: "failed",
      payment_intent: `pi_test_refund_failed_${suffix}`,
      failure_reason: "insufficient_funds",
      metadata: { bitewayRefundRequestId: failedRefundRequest.id, bitewayOrderId: failedRefundOrder.id }
    };
    const failedRefundPayload = eventPayload("refund.updated", failedRefund);
    const failedRefundResponse = await postWebhook(failedRefundPayload, sign(failedRefundPayload));
    assert(failedRefundResponse.status === 200, "Valid test-signed failed refund webhook was rejected.");
    assert((await RefundRequest.findById(failedRefundRequest._id).lean())?.status === REFUND_REQUEST_STATUS.FAILED, "Failed refund webhook did not mark its request failed.");
    assert((await Order.findById(failedRefundOrder._id).lean())?.paymentStatus === PAYMENT_STATUS.PAID, "Failed refund changed the paid order status.");

    const cancelledPaidOrder = await makeOrder({
      type: "PICKUP",
      paymentStatus: PAYMENT_STATUS.PAID,
      sessionId: `cs_test_cancel_refund_${suffix}`,
      amount: 2400
    });
    await Order.updateOne({ _id: cancelledPaidOrder._id }, { $set: { status: "CANCELLED" } });
    const cancellationPaymentIntentId = `pi_test_cancel_refund_${suffix}`;
    await PaymentHistory.create({
      orderId: cancelledPaidOrder._id,
      restaurantId: restaurant._id,
      orderReference: cancelledPaidOrder.id.slice(-8).toUpperCase(),
      amount: 2400,
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.STRIPE,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED,
      previousStatus: PAYMENT_STATUS.PENDING,
      newStatus: PAYMENT_STATUS.PAID,
      occurredAt: new Date(),
      actorId: customer._id,
      actorRole: "SYSTEM",
      idempotencyKey: `stripe-webhook-cancel-payment-${suffix}`,
      providerReference: cancellationPaymentIntentId
    });
    const cancellationRefundRequest = await RefundRequest.create({
      orderId: cancelledPaidOrder._id,
      customerId: customer._id,
      amount: 2400,
      reason: "Automatic cancellation refund test",
      status: REFUND_REQUEST_STATUS.PROCESSING,
      reviewReason: "Automatically submitted because the paid order was cancelled."
    });
    const cancellationRefundId = `re_test_cancel_${suffix}`;
    const cancellationRefund = {
      id: cancellationRefundId,
      object: "refund",
      amount: 2400,
      status: "succeeded",
      payment_intent: cancellationPaymentIntentId,
      failure_reason: null,
      metadata: {
        bitewayRefundRequestId: cancellationRefundRequest.id,
        bitewayOrderId: cancelledPaidOrder.id,
        bitewayCancellationRefund: "true"
      }
    };
    const cancellationRefundPayload = eventPayload("refund.updated", cancellationRefund);
    const cancellationRefundResponse = await postWebhook(cancellationRefundPayload, sign(cancellationRefundPayload));
    assert(cancellationRefundResponse.status === 200, "Automatic cancellation-refund webhook was rejected.");
    assert((await RefundRequest.findById(cancellationRefundRequest._id).lean())?.status === REFUND_REQUEST_STATUS.SUCCEEDED, "Automatic cancellation refund did not resolve.");
    assert((await Order.findById(cancelledPaidOrder._id).lean())?.paymentStatus === PAYMENT_STATUS.REFUNDED, "Automatic cancellation refund did not update the cancelled order.");
    assert(await PaymentHistory.countDocuments({
      orderId: cancelledPaidOrder._id,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_REFUNDED,
      actorRole: "SYSTEM",
      idempotencyKey: `stripe-refund-${cancellationRefundId}`
    }) === 1, "Automatic cancellation refund was not recorded exactly once.");

    console.log("Stripe webhook integration checks passed: signature verification/rejection, payment events, duplicate delivery idempotency, partial and failed refunds, and automatic cancellation refunds.");
    console.log("No Stripe API requests were made; credentials and webhook signing secrets were synthetic, test-only values.");
  } finally {
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    }
    if (mongoose.connection.readyState !== 0) {
      try {
        await mongoose.connection.dropDatabase();
      } finally {
        await mongoose.disconnect();
      }
    }
    if (previousStripeSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousStripeSecret;
    if (previousWebhookSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = previousWebhookSecret;
  }
}

run().catch((error: unknown) => {
  console.error("Stripe webhook integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

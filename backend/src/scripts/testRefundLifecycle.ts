import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { RefundRequest, REFUND_REQUEST_STATUS } from "../models/RefundRequest";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { createCustomerRefundRequest, decideRefundRequest, handleStripeRefundUpdated, issueAdminOrderRefund, listCustomerRefundRequests } from "../services/refundService";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(operation: Promise<unknown>, message: string): Promise<void> {
  try { await operation; } catch { return; }
  throw new Error(message);
}

async function makePaidOrder(customerId: mongoose.Types.ObjectId, restaurantId: mongoose.Types.ObjectId, amount: number) {
  const order = await Order.create({
    customerId,
    restaurantId,
    type: "PICKUP",
    status: "COMPLETED",
    items: [{ itemName: "Refund test meal", unitPrice: amount, quantity: 1 }],
    subtotal: amount,
    deliveryFee: 0,
    paymentMethod: PAYMENT_METHOD.STRIPE,
    paymentStatus: PAYMENT_STATUS.PAID,
    stripeCheckoutSessionId: `cs_test_${randomBytes(8).toString("hex")}`
  });
  await PaymentHistory.create({
    orderId: order._id,
    restaurantId,
    orderReference: order.id.slice(-8).toUpperCase(),
    amount,
    currency: "USD",
    paymentMethod: PAYMENT_METHOD.STRIPE,
    eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED,
    previousStatus: PAYMENT_STATUS.PENDING,
    newStatus: PAYMENT_STATUS.PAID,
    occurredAt: new Date(),
    actorId: customerId,
    actorRole: "SYSTEM",
    idempotencyKey: `refund-test-payment-${order.id}`,
    providerReference: `pi_test_${randomBytes(8).toString("hex")}`
  });
  return order;
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Refund lifecycle tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  const dbName = `food_delivery_refund_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  const previousStripeSecret = process.env.STRIPE_SECRET_KEY;
  try {
    delete process.env.STRIPE_SECRET_KEY;
    await mongoose.connect(uri, { dbName });
    await Promise.all([Order.init(), PaymentHistory.init(), RefundRequest.init(), AdminAuditLog.init()]);
    const suffix = randomBytes(5).toString("hex");
    const customer = await User.create({ name: "Refund Customer", email: `refund-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const otherCustomer = await User.create({ name: "Other Refund Customer", email: `refund-other-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const admin = await User.create({ name: "Refund Admin", email: `refund-admin-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true });
    const owner = await User.create({ name: "Refund Owner", email: `refund-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true });
    const restaurant = await Restaurant.create({ ownerId: owner._id, name: "Refund Kitchen", address: "12 Refund Street", status: "ACTIVE" });
    const order = await makePaidOrder(customer._id, restaurant._id, 10000);

    await expectReject(
      createCustomerRefundRequest(otherCustomer.id, order.id, { amount: 1000, reason: "Wrong account request" }),
      "A different customer created a refund request."
    );
    await expectReject(
      createCustomerRefundRequest(customer.id, order.id, { amount: 10001, reason: "More than paid amount" }),
      "A refund larger than the order total was accepted."
    );

    const request = await createCustomerRefundRequest(customer.id, order.id, { amount: 4000, reason: "Meal arrived incomplete" });
    const duplicate = await createCustomerRefundRequest(customer.id, order.id, { amount: 4000, reason: "Meal arrived incomplete" });
    assert(request.id === duplicate.id, "An identical retried request created a duplicate.");
    await expectReject(
      createCustomerRefundRequest(customer.id, order.id, { amount: 5000, reason: "Different refund request" }),
      "A second open refund request was accepted."
    );
    assert((await listCustomerRefundRequests(customer.id, order.id)).length === 1, "Customer refund history is missing the submitted request.");
    await expectReject(
      listCustomerRefundRequests(otherCustomer.id, order.id),
      "Another customer viewed refund request history."
    );

    const rejected = await decideRefundRequest(admin.id, request.id, "REJECT", { reason: "Order records confirm full delivery." });
    assert(rejected.status === REFUND_REQUEST_STATUS.REJECTED, "Admin rejection did not resolve the refund request.");
    assert(await AdminAuditLog.exists({ action: "REFUND_REJECT", entityId: request.id }), "Refund rejection was not recorded in the admin audit log.");

    const partialRequest = await createCustomerRefundRequest(customer.id, order.id, { amount: 4000, reason: "Missing side item" });
    await RefundRequest.updateOne(
      { _id: partialRequest.id },
      { $set: { status: REFUND_REQUEST_STATUS.PROCESSING, reviewedBy: admin._id, reviewedAt: new Date(), reviewReason: "Approved for partial refund." } }
    );
    const confirmedPayment = await PaymentHistory.findOne({ orderId: order._id, eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED }).lean();
    assert(confirmedPayment?.providerReference, "Test payment intent reference is missing.");
    const partialRefund = {
      id: "re_test_partial",
      status: "succeeded",
      amount: 4000,
      payment_intent: confirmedPayment.providerReference,
      metadata: { bitewayRefundRequestId: partialRequest.id, bitewayOrderId: order.id }
    } as const;
    await handleStripeRefundUpdated(partialRefund);
    await handleStripeRefundUpdated(partialRefund);
    assert((await Order.findById(order.id).lean())?.paymentStatus === PAYMENT_STATUS.PARTIALLY_REFUNDED, "Successful partial refund did not update payment status.");
    assert(await PaymentHistory.countDocuments({ orderId: order._id, eventType: PAYMENT_EVENT_TYPE.PAYMENT_PARTIALLY_REFUNDED }) === 1, "Duplicate refund webhook created multiple ledger events.");

    const finalRequest = await createCustomerRefundRequest(customer.id, order.id, { amount: 6000, reason: "Remaining amount adjustment" });
    await RefundRequest.updateOne(
      { _id: finalRequest.id },
      { $set: { status: REFUND_REQUEST_STATUS.PROCESSING, reviewedBy: admin._id, reviewedAt: new Date(), reviewReason: "Approved for remaining balance." } }
    );
    await handleStripeRefundUpdated({
      ...partialRefund,
      id: "re_test_final",
      amount: 6000,
      metadata: { bitewayRefundRequestId: finalRequest.id, bitewayOrderId: order.id }
    });
    assert((await Order.findById(order.id).lean())?.paymentStatus === PAYMENT_STATUS.REFUNDED, "Full cumulative refunds did not finalize the payment status.");
    assert(await PaymentHistory.countDocuments({
      orderId: order._id,
      eventType: { $in: [PAYMENT_EVENT_TYPE.PAYMENT_REFUNDED, PAYMENT_EVENT_TYPE.PAYMENT_PARTIALLY_REFUNDED] }
    }) === 2, "Refund audit ledger did not record both successful refunds.");

    const unconfiguredOrder = await makePaidOrder(customer._id, restaurant._id, 5000);
    const unconfiguredRequest = await createCustomerRefundRequest(customer.id, unconfiguredOrder.id, { amount: 1000, reason: "Refund provider guard" });
    await expectReject(
      decideRefundRequest(admin.id, unconfiguredRequest.id, "APPROVE", { reason: "Approved pending Stripe configuration." }),
      "Refund approval proceeded without Stripe credentials."
    );
    assert((await RefundRequest.findById(unconfiguredRequest.id).lean())?.status === REFUND_REQUEST_STATUS.PENDING, "Missing Stripe configuration changed the refund request state.");
    await expectReject(
      issueAdminOrderRefund(admin.id, unconfiguredOrder.id, { amount: 1000, reason: "Approved after support review" }),
      "The order refund action proceeded without Stripe credentials."
    );
    assert(
      await RefundRequest.countDocuments({ orderId: unconfiguredOrder._id }) === 1,
      "The order refund action duplicated an existing support request."
    );

    const adminInitiatedOrder = await makePaidOrder(customer._id, restaurant._id, 8000);
    await expectReject(
      issueAdminOrderRefund(admin.id, adminInitiatedOrder.id, { amount: 8001, reason: "Amount exceeds paid total" }),
      "An admin issued a refund greater than the paid amount."
    );
    await expectReject(
      issueAdminOrderRefund(admin.id, adminInitiatedOrder.id, { amount: 6000, reason: "Approved after support review" }),
      "An admin refund proceeded without Stripe credentials."
    );
    const adminInitiatedRequest = await RefundRequest.findOne({ orderId: adminInitiatedOrder._id }).lean();
    assert(
      adminInitiatedRequest?.status === REFUND_REQUEST_STATUS.PENDING &&
      adminInitiatedRequest.amount === 6000 &&
      adminInitiatedRequest.reviewedBy == null,
      "A failed Stripe setup did not leave an auditable refund request for administrator review."
    );

    console.log("Refund lifecycle checks passed: ownership, amount limits, duplicate/open-request protection, admin audit, direct admin refunds, partial/full refunds, webhook idempotency, and missing-key behavior.");
  } finally {
    if (previousStripeSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousStripeSecret;
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Refund lifecycle checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

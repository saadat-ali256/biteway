import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { CLIENT_ORIGIN } from "../config/env";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { Delivery } from "../models/Delivery";
import { CustomerCart } from "../models/CustomerCart";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { User } from "../models/User";
import { RiderError } from "../utils/riderErrors";
import { notifyOrderPlaced, notifySafely, notifyStripePaymentStatus } from "./notificationEvents";
import { payableAmount } from "./paymentService";
import { handleStripeRefundUpdated } from "./refundService";
import { accrueCommissionForOrder } from "./commissionLedgerService";

let stripeClient: Stripe | undefined;
let stripeClientSecretKey: string | undefined;

export function getStripeClient(): Stripe {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    throw new RiderError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Online payments are not configured.");
  }
  if (!stripeClient || stripeClientSecretKey !== secretKey) {
    stripeClient = new Stripe(secretKey);
    stripeClientSecretKey = secretKey;
  }
  return stripeClient;
}

function isMissingStripeCustomerError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const err = error as { code?: unknown; param?: unknown; message?: unknown };
  return (
    err.code === "resource_missing" &&
    (err.param === "customer" || (typeof err.message === "string" && err.message.includes("No such customer")))
  );
}

async function ensureStripeCustomerId(stripe: Stripe, customerId: string): Promise<string> {
  const user = await User.findById(customerId).select("name email +stripeCustomerId").lean();
  if (!user) throw new RiderError(404, "NOT_FOUND", "Customer account was not found.");
  if (user.stripeCustomerId) {
    return user.stripeCustomerId;
  }

  const customer = await stripe.customers.create({
    email: user.email,
    name: user.name,
    metadata: { bitewayUserId: user._id.toString() }
  }, {
    idempotencyKey: `biteway-customer-${user._id}`
  });
  const updated = await User.findOneAndUpdate(
    { _id: user._id, stripeCustomerId: null },
    { $set: { stripeCustomerId: customer.id } },
    { new: true }
  ).select("stripeCustomerId").lean();
  const storedCustomerId = updated?.stripeCustomerId ??
    (await User.findById(user._id).select("+stripeCustomerId").lean())?.stripeCustomerId;
  return storedCustomerId || customer.id;
}

async function replaceMissingStripeCustomer(stripe: Stripe, customerId: string, staleStripeCustomerId: string): Promise<string> {
  const user = await User.findById(customerId).select("name email +stripeCustomerId").lean();
  if (!user) throw new RiderError(404, "NOT_FOUND", "Customer account was not found.");
  if (user.stripeCustomerId && user.stripeCustomerId !== staleStripeCustomerId) {
    return user.stripeCustomerId;
  }
  const customer = await stripe.customers.create({
    email: user.email,
    name: user.name,
    metadata: { bitewayUserId: user._id.toString() }
  }, {
    idempotencyKey: `biteway-customer-${user._id}-replacement-${randomUUID()}`
  });
  await User.updateOne(
    { _id: user._id, stripeCustomerId: staleStripeCustomerId },
    { $set: { stripeCustomerId: customer.id } }
  );
  return customer.id;
}

async function ensureStripeCustomer(stripe: Stripe, customerId: string): Promise<Stripe.Customer> {
  const user = await User.findById(customerId).select("name email +stripeCustomerId").lean();
  if (!user) throw new RiderError(404, "NOT_FOUND", "Customer account was not found.");
  if (user.stripeCustomerId) {
    const existing = await stripe.customers.retrieve(user.stripeCustomerId);
    if (!existing.deleted) return existing;
  }

  const idempotencyKey = user.stripeCustomerId
    ? `biteway-customer-${user._id}-replacement-${randomUUID()}`
    : `biteway-customer-${user._id}`;
  const customer = await stripe.customers.create({
    email: user.email,
    name: user.name,
    metadata: { bitewayUserId: user._id.toString() }
  }, {
    idempotencyKey
  });
  const updated = await User.findOneAndUpdate(
    { _id: user._id, stripeCustomerId: user.stripeCustomerId ?? null },
    { $set: { stripeCustomerId: customer.id } },
    { new: true }
  ).select("stripeCustomerId").lean();
  const storedCustomerId = updated?.stripeCustomerId ??
    (await User.findById(user._id).select("+stripeCustomerId").lean())?.stripeCustomerId;
  if (storedCustomerId) {
    if (storedCustomerId === customer.id) return customer;
    const current = await stripe.customers.retrieve(storedCustomerId);
    if (!current.deleted) return current;
  }
  return customer;
}

async function createCustomerSession(stripe: Stripe, customerId: string): Promise<string> {
  const session = await stripe.customerSessions.create({
    customer: customerId,
    components: {
      payment_element: {
        enabled: true,
        features: {
          payment_method_save: "enabled",
          payment_method_save_usage: "on_session",
          payment_method_redisplay: "enabled",
          payment_method_remove: "enabled"
        }
      }
    }
  });
  if (!session.client_secret) throw new Error("Stripe did not return a customer session secret.");
  return session.client_secret;
}

function getStripeReferenceId(reference: string | { id: string } | null): string | null {
  return typeof reference === "string" ? reference : reference?.id ?? null;
}

function getDefaultPaymentMethodId(customer: Stripe.Customer): string | null {
  return getStripeReferenceId(customer.invoice_settings.default_payment_method);
}

function toCustomerCard(paymentMethod: Stripe.PaymentMethod, defaultPaymentMethodId: string | null) {
  if (!paymentMethod.card) return null;
  return {
    id: paymentMethod.id,
    brand: paymentMethod.card.brand,
    last4: paymentMethod.card.last4,
    expMonth: paymentMethod.card.exp_month,
    expYear: paymentMethod.card.exp_year,
    isDefault: paymentMethod.id === defaultPaymentMethodId
  };
}

export async function listCustomerPaymentCards(customerId: string) {
  const stripe = getStripeClient();
  const customer = await ensureStripeCustomer(stripe, customerId);
  const paymentMethods = await stripe.paymentMethods.list({
    customer: customer.id,
    type: "card",
    limit: 100
  });
  const defaultPaymentMethodId = getDefaultPaymentMethodId(customer);
  return {
    cards: paymentMethods.data
      .map((paymentMethod) => toCustomerCard(paymentMethod, defaultPaymentMethodId))
      .filter((card): card is NonNullable<typeof card> => card !== null)
  };
}

export async function createCustomerCardSetupIntent(customerId: string) {
  const stripe = getStripeClient();
  const customer = await ensureStripeCustomer(stripe, customerId);
  const publishableKey = process.env.STRIPE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (!publishableKey) {
    throw new RiderError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Card payments are not fully configured.");
  }
  const setupIntent = await stripe.setupIntents.create({
    customer: customer.id,
    allowed_payment_method_types: ["card"],
    usage: "on_session",
    metadata: { bitewayUserId: customerId }
  });
  if (!setupIntent.client_secret) throw new Error("Stripe did not return a card setup secret.");
  return { clientSecret: setupIntent.client_secret, publishableKey };
}

export async function completeCustomerCardSetup(customerId: string, setupIntentId: string) {
  if (!/^seti_[A-Za-z0-9]+$/.test(setupIntentId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Setup intent ID is invalid.", ["setupIntentId"]);
  }
  const stripe = getStripeClient();
  const customer = await ensureStripeCustomer(stripe, customerId);
  const setupIntent = await stripe.setupIntents.retrieve(setupIntentId);
  if (getStripeReferenceId(setupIntent.customer) !== customer.id) {
    throw new RiderError(404, "NOT_FOUND", "Card setup was not found.");
  }
  if (setupIntent.status !== "succeeded") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Card verification has not completed.");
  }
  const paymentMethodId = getStripeReferenceId(setupIntent.payment_method);
  if (!paymentMethodId) throw new Error("Completed card setup is missing its payment method.");
  const paymentMethod = await stripe.paymentMethods.retrieve(paymentMethodId);
  if (
    getStripeReferenceId(paymentMethod.customer) !== customer.id ||
    paymentMethod.type !== "card" ||
    !paymentMethod.card
  ) {
    throw new RiderError(404, "NOT_FOUND", "Saved card was not found.");
  }
  await stripe.paymentMethods.update(paymentMethod.id, { allow_redisplay: "always" });
  const defaultPaymentMethodId = getDefaultPaymentMethodId(customer) ?? paymentMethod.id;
  if (!getDefaultPaymentMethodId(customer)) {
    await stripe.customers.update(customer.id, {
      invoice_settings: { default_payment_method: paymentMethod.id }
    });
  }
  return toCustomerCard(paymentMethod, defaultPaymentMethodId);
}

export async function setCustomerDefaultPaymentCard(customerId: string, paymentMethodId: string) {
  if (!/^pm_[A-Za-z0-9]+$/.test(paymentMethodId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Payment method ID is invalid.", ["paymentMethodId"]);
  }
  const stripe = getStripeClient();
  const customer = await ensureStripeCustomer(stripe, customerId);
  const paymentMethod = await stripe.paymentMethods.retrieve(paymentMethodId);
  if (
    getStripeReferenceId(paymentMethod.customer) !== customer.id ||
    paymentMethod.type !== "card" ||
    !paymentMethod.card
  ) {
    throw new RiderError(404, "NOT_FOUND", "Saved card was not found.");
  }
  await stripe.customers.update(customer.id, {
    invoice_settings: { default_payment_method: paymentMethod.id }
  });
}

export async function deleteCustomerPaymentCard(customerId: string, paymentMethodId: string) {
  if (!/^pm_[A-Za-z0-9]+$/.test(paymentMethodId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Payment method ID is invalid.", ["paymentMethodId"]);
  }
  const stripe = getStripeClient();
  const customer = await ensureStripeCustomer(stripe, customerId);
  const paymentMethod = await stripe.paymentMethods.retrieve(paymentMethodId);
  if (
    getStripeReferenceId(paymentMethod.customer) !== customer.id ||
    paymentMethod.type !== "card" ||
    !paymentMethod.card
  ) {
    throw new RiderError(404, "NOT_FOUND", "Saved card was not found.");
  }

  if (getDefaultPaymentMethodId(customer) === paymentMethod.id) {
    const remainingCards = await stripe.paymentMethods.list({
      customer: customer.id,
      type: "card",
      limit: 100
    });
    const replacementCard = remainingCards.data.find((item) => item.id !== paymentMethod.id);
    await stripe.customers.update(customer.id, {
      invoice_settings: { default_payment_method: replacementCard?.id ?? "" }
    });
  }
  await stripe.paymentMethods.detach(paymentMethod.id);
}

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function orderReference(orderId: mongoose.Types.ObjectId | string): string {
  return String(orderId).slice(-8).toUpperCase();
}

async function recordStripeEvent(input: {
  order: any;
  eventType: typeof PAYMENT_EVENT_TYPE[keyof typeof PAYMENT_EVENT_TYPE];
  previousStatus: typeof PAYMENT_STATUS[keyof typeof PAYMENT_STATUS] | null;
  newStatus: typeof PAYMENT_STATUS[keyof typeof PAYMENT_STATUS];
  idempotencyKey: string;
  providerReference: string;
}) {
  const existing = await PaymentHistory.findOne({ idempotencyKey: input.idempotencyKey }).lean();
  if (existing) return;
  try {
    await PaymentHistory.create({
      orderId: input.order._id,
      restaurantId: input.order.restaurantId,
      orderReference: orderReference(input.order._id),
      amount: payableAmount(input.order),
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.STRIPE,
      eventType: input.eventType,
      previousStatus: input.previousStatus,
      newStatus: input.newStatus,
      occurredAt: new Date(),
      actorId: input.order.customerId,
      actorRole: "SYSTEM",
      idempotencyKey: input.idempotencyKey,
      providerReference: input.providerReference
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    if (!(await PaymentHistory.exists({ idempotencyKey: input.idempotencyKey }))) throw error;
  }
}

async function ensureCheckoutStarted(order: any, sessionId: string): Promise<void> {
  const idempotencyKey = `stripe-payment-started-${sessionId}`;
  const previousEvent = await PaymentHistory.findOne({ orderId: order._id }).sort({ occurredAt: -1 }).lean();
  if (previousEvent?.idempotencyKey === idempotencyKey) return;
  try {
    await PaymentHistory.create({
      orderId: order._id,
      restaurantId: order.restaurantId,
      orderReference: orderReference(order._id),
      amount: payableAmount(order),
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.STRIPE,
      eventType: previousEvent ? PAYMENT_EVENT_TYPE.PAYMENT_PENDING : PAYMENT_EVENT_TYPE.PAYMENT_INITIATED,
      previousStatus: previousEvent?.newStatus ?? null,
      newStatus: PAYMENT_STATUS.PENDING,
      occurredAt: new Date(),
      actorId: order.customerId,
      actorRole: "SYSTEM",
      idempotencyKey,
      providerReference: sessionId
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }
}

async function ensureDelivery(order: any): Promise<void> {
  if (order.type !== "DELIVERY" || await Delivery.exists({ orderId: order._id })) return;
  try {
    await Delivery.create({
      orderId: order._id,
      restaurantId: order.restaurantId,
      customerId: order.customerId,
      deliveryStatus: "PENDING_ASSIGNMENT",
      assignmentStatus: "PENDING",
      isActive: true,
      deliveryAddressSnapshot: order.deliveryAddressSnapshot
    });
  } catch (error) {
    if (!isDuplicateKey(error) || !(await Delivery.exists({ orderId: order._id }))) throw error;
  }
}

function paymentIntentReference(session: Stripe.Checkout.Session): string | null {
  const intent = session.payment_intent;
  return typeof intent === "string" ? intent : intent?.id ?? null;
}

async function refundPaidSession(order: any, session: Stripe.Checkout.Session): Promise<void> {
  const paymentIntent = paymentIntentReference(session);
  if (!paymentIntent) throw new Error("Paid Stripe Checkout session has no payment intent.");
  const stripe = getStripeClient();
  const refund = await stripe.refunds.create(
    { payment_intent: paymentIntent, reason: "requested_by_customer" },
    { idempotencyKey: `biteway-cancelled-order-refund-${session.id}` }
  );
  await recordStripeEvent({
    order,
    eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED,
    previousStatus: order.paymentStatus ?? PAYMENT_STATUS.PENDING,
    newStatus: PAYMENT_STATUS.PAID,
    idempotencyKey: `stripe-payment-captured-${session.id}`,
    providerReference: paymentIntent
  });
  await recordStripeEvent({
    order,
    eventType: PAYMENT_EVENT_TYPE.PAYMENT_REFUNDED,
    previousStatus: PAYMENT_STATUS.PAID,
    newStatus: PAYMENT_STATUS.REFUNDED,
    idempotencyKey: `stripe-payment-refunded-${session.id}`,
    providerReference: refund.id
  });
  if (order.status === "CANCELLED" || order.stripeCheckoutSessionId === session.id) {
    await Order.updateOne(
      {
        _id: order._id,
        paymentMethod: PAYMENT_METHOD.STRIPE,
        ...(order.status === "CANCELLED" ? { status: "CANCELLED" } : { stripeCheckoutSessionId: session.id })
      },
      { $set: { paymentStatus: PAYMENT_STATUS.REFUNDED } }
    );
  }
}

async function finishPaidSession(session: Stripe.Checkout.Session): Promise<void> {
  const orderId = session.metadata?.orderId;
  const customerId = session.metadata?.customerId;
  if (!orderId || !customerId || !mongoose.Types.ObjectId.isValid(orderId)) {
    throw new Error("Stripe Checkout session is missing valid BiteWay order metadata.");
  }
  const order = await Order.findOne({ _id: orderId, customerId, paymentMethod: PAYMENT_METHOD.STRIPE }).lean();
  if (!order) throw new Error("Stripe Checkout session does not match an existing BiteWay order.");
  if (session.currency !== "usd" || session.amount_total !== payableAmount(order)) {
    throw new Error("Stripe Checkout amount does not match the stored order total.");
  }
  if (session.mode !== "payment" || session.payment_status !== "paid") return;
  if (order.stripeCheckoutSessionId !== session.id) {
    await refundPaidSession(order, session);
    return;
  }
  if (order.status === "CANCELLED") {
    await refundPaidSession(order, session);
    return;
  }

  if (order.paymentStatus === PAYMENT_STATUS.REFUNDED || order.paymentStatus === PAYMENT_STATUS.PARTIALLY_REFUNDED) {
    return;
  }
  const previousStatus = order.paymentStatus ?? PAYMENT_STATUS.PENDING;
  const updated = await Order.updateOne(
    {
      _id: order._id,
      paymentMethod: PAYMENT_METHOD.STRIPE,
      stripeCheckoutSessionId: session.id,
      status: { $ne: "CANCELLED" },
      paymentStatus: { $in: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED, PAYMENT_STATUS.PAID] }
    },
    { $set: { paymentStatus: PAYMENT_STATUS.PAID } }
  );
  if (updated.matchedCount !== 1) {
    const current = await Order.findById(order._id).lean();
    if (current?.status === "CANCELLED") {
      await refundPaidSession(current, session);
      return;
    }
    throw new Error("BiteWay order changed before Stripe payment could be confirmed.");
  }
  await recordStripeEvent({
    order,
    eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED,
    previousStatus,
    newStatus: PAYMENT_STATUS.PAID,
    idempotencyKey: `stripe-payment-captured-${session.id}`,
    providerReference: paymentIntentReference(session) ?? session.id
  });
  await ensureDelivery(order);
  const paidTerminalOrder = await Order.findById(order._id).lean();
  if (paidTerminalOrder) {
    await accrueCommissionForOrder({
      order: { ...paidTerminalOrder, paymentStatus: PAYMENT_STATUS.PAID },
      actorId: order.customerId,
      actorRole: "CUSTOMER",
      providerReference: paymentIntentReference(session) ?? session.id
    });
  }
  await notifySafely(`stripe-payment-confirmed:${order._id}:${session.id}`, () =>
    notifyStripePaymentStatus(order._id, PAYMENT_STATUS.PAID, session.id)
  );
  await notifySafely(`stripe-order-paid:${order._id}`, () => notifyOrderPlaced(order._id));
}

async function finishFailedSession(session: Stripe.Checkout.Session, reason: string): Promise<void> {
  const orderId = session.metadata?.orderId;
  const customerId = session.metadata?.customerId;
  if (!orderId || !customerId || !mongoose.Types.ObjectId.isValid(orderId)) {
    throw new Error("Stripe Checkout session is missing valid BiteWay order metadata.");
  }
  const order = await Order.findOne({
    _id: orderId,
    customerId,
    paymentMethod: PAYMENT_METHOD.STRIPE,
    stripeCheckoutSessionId: session.id
  }).lean();
  if (!order || order.paymentStatus === PAYMENT_STATUS.PAID || order.paymentStatus === PAYMENT_STATUS.REFUNDED) return;
  if (order.paymentStatus === PAYMENT_STATUS.PENDING) {
    const updated = await Order.updateOne(
      { _id: order._id, stripeCheckoutSessionId: session.id, paymentStatus: PAYMENT_STATUS.PENDING },
      { $set: { paymentStatus: PAYMENT_STATUS.FAILED } }
    );
    if (updated.modifiedCount !== 1) {
      const current = await Order.findById(order._id).lean();
      if (!current || current.paymentStatus !== PAYMENT_STATUS.FAILED) return;
    }
  } else if (order.paymentStatus !== PAYMENT_STATUS.FAILED) {
    return;
  }
  await CustomerDeliveryLocation.deleteOne({ orderId: order._id });
  await recordStripeEvent({
    order,
    eventType: PAYMENT_EVENT_TYPE.PAYMENT_FAILED,
    previousStatus: PAYMENT_STATUS.PENDING,
    newStatus: PAYMENT_STATUS.FAILED,
    idempotencyKey: `stripe-payment-failed-${session.id}`,
    providerReference: reason.slice(0, 200)
  });
  await notifySafely(`stripe-payment-failed:${order._id}:${session.id}`, () =>
    notifyStripePaymentStatus(order._id, PAYMENT_STATUS.FAILED, session.id)
  );
}

export async function createStripeCheckoutSession(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  }
  const order = await Order.findOne({ _id: orderId, customerId, paymentMethod: PAYMENT_METHOD.STRIPE }).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Online payment order was not found.");
  if (order.status === "CANCELLED") throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A cancelled order cannot be paid.");
  if (order.paymentStatus === PAYMENT_STATUS.PAID || order.paymentStatus === PAYMENT_STATUS.REFUNDED) {
    return { orderId: order._id.toString(), status: order.paymentStatus, url: null };
  }

  const stripe = getStripeClient();
  const stripeCustomer = await ensureStripeCustomer(stripe, customerId);
  if (order.stripeCheckoutSessionId) {
    const existing = await stripe.checkout.sessions.retrieve(order.stripeCheckoutSessionId);
    if (existing.status === "open" && existing.url) {
      await ensureCheckoutStarted(order, existing.id);
      await CustomerCart.deleteOne({ customerId });
      return { orderId: order._id.toString(), status: order.paymentStatus, url: existing.url };
    }
    if (existing.status === "complete") {
      if (existing.payment_status === "paid") await finishPaidSession(existing);
      await CustomerCart.deleteOne({ customerId });
      return { orderId: order._id.toString(), status: "PROCESSING", url: null };
    }
  }

  const configuredOrigins = CLIENT_ORIGIN.split(",").map((entry) => entry.trim()).filter(Boolean);
  const httpsOrigin =
    process.env.HTTPS_ENABLED?.trim().toLowerCase() === "true"
      ? configuredOrigins.find((entry) => entry.startsWith("https://"))
      : undefined;
  const origin = process.env.STRIPE_CLIENT_ORIGIN?.trim() || httpsOrigin || configuredOrigins[0] || "http://localhost:3000";
  const total = payableAmount(order);
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer: stripeCustomer.id,
    saved_payment_method_options: { payment_method_save: "enabled" },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: total,
        product_data: {
          name: `BiteWay order #${orderReference(order._id)}`,
          description: `${order.type === "DELIVERY" ? "Delivery" : "Pickup"} order`
        }
      }
    }],
    metadata: {
      orderId: order._id.toString(),
      customerId: order.customerId.toString()
    },
    payment_intent_data: {
      metadata: {
        orderId: order._id.toString(),
        customerId: order.customerId.toString()
      }
    },
    success_url: `${origin}/checkout/return?order_id=${encodeURIComponent(order._id.toString())}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/checkout?payment=cancelled&order_id=${encodeURIComponent(order._id.toString())}`
  }, {
    idempotencyKey: `biteway-checkout-${order._id}-${order.stripeCheckoutSessionId ?? "initial"}`
  });
  if (!session.url) throw new Error("Stripe did not return a hosted Checkout URL.");

  const updated = await Order.findOneAndUpdate(
    {
      _id: order._id,
      customerId,
      paymentMethod: PAYMENT_METHOD.STRIPE,
      status: { $ne: "CANCELLED" },
      paymentStatus: { $in: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED] }
    },
    { $set: { stripeCheckoutSessionId: session.id, paymentStatus: PAYMENT_STATUS.PENDING } },
    { new: true }
  ).lean();
  if (!updated) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Order changed before the secure payment session could be started.");
  await ensureCheckoutStarted(updated, session.id);
  await CustomerCart.deleteOne({ customerId });
  return { orderId: updated._id.toString(), status: PAYMENT_STATUS.PENDING, url: session.url };
}

async function finalizePaidOrder(order: any, referenceId: string, eventKey: string): Promise<void> {
  if (order.paymentStatus === PAYMENT_STATUS.REFUNDED || order.paymentStatus === PAYMENT_STATUS.PARTIALLY_REFUNDED) {
    return;
  }
  const previousStatus = order.paymentStatus ?? PAYMENT_STATUS.PENDING;
  const updated = await Order.updateOne(
    {
      _id: order._id,
      paymentMethod: PAYMENT_METHOD.STRIPE,
      status: { $ne: "CANCELLED" },
      paymentStatus: { $in: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED, PAYMENT_STATUS.PAID] }
    },
    { $set: { paymentStatus: PAYMENT_STATUS.PAID } }
  );
  if (updated.matchedCount !== 1) {
    throw new Error("BiteWay order changed before Stripe payment could be confirmed.");
  }
  await Promise.all([
    recordStripeEvent({
      order,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED,
      previousStatus,
      newStatus: PAYMENT_STATUS.PAID,
      idempotencyKey: `stripe-payment-captured-${eventKey}`,
      providerReference: referenceId
    }),
    ensureDelivery(order)
  ]);
  const paidTerminalOrder = await Order.findById(order._id).lean();
  await Promise.all([
    paidTerminalOrder
      ? accrueCommissionForOrder({
          order: { ...paidTerminalOrder, paymentStatus: PAYMENT_STATUS.PAID },
          actorId: order.customerId,
          actorRole: "CUSTOMER",
          providerReference: referenceId
        })
      : Promise.resolve(),
    notifySafely(`stripe-payment-confirmed:${order._id}:${eventKey}`, () =>
      notifyStripePaymentStatus(order._id, PAYMENT_STATUS.PAID, eventKey)
    ),
    notifySafely(`stripe-order-paid:${order._id}`, () => notifyOrderPlaced(order._id))
  ]);
}

async function finishPaidPaymentIntent(intent: Stripe.PaymentIntent, prefetchedOrder?: any): Promise<void> {
  const orderId = intent.metadata?.orderId;
  const customerId = intent.metadata?.customerId;
  if (!orderId || !customerId || !mongoose.Types.ObjectId.isValid(orderId)) {
    throw new Error("Stripe PaymentIntent is missing valid BiteWay order metadata.");
  }
  const order = prefetchedOrder ?? await Order.findOne({ _id: orderId, customerId, paymentMethod: PAYMENT_METHOD.STRIPE }).lean();
  if (!order) throw new Error("Stripe PaymentIntent does not match an existing BiteWay order.");
  if (intent.currency !== "usd" || intent.amount_received < payableAmount(order)) {
    throw new Error("Stripe PaymentIntent amount does not match the stored order total.");
  }
  if (intent.status !== "succeeded") return;
  if (order.stripePaymentIntentId !== intent.id || order.status === "CANCELLED") {
    const stripe = getStripeClient();
    const refund = await stripe.refunds.create(
      { payment_intent: intent.id, reason: "requested_by_customer" },
      { idempotencyKey: `biteway-cancelled-pi-refund-${intent.id}` }
    );
    await recordStripeEvent({
      order,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_CONFIRMED,
      previousStatus: order.paymentStatus ?? PAYMENT_STATUS.PENDING,
      newStatus: PAYMENT_STATUS.PAID,
      idempotencyKey: `stripe-payment-captured-${intent.id}`,
      providerReference: intent.id
    });
    await recordStripeEvent({
      order,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_REFUNDED,
      previousStatus: PAYMENT_STATUS.PAID,
      newStatus: PAYMENT_STATUS.REFUNDED,
      idempotencyKey: `stripe-payment-refunded-${intent.id}`,
      providerReference: refund.id
    });
    if (order.status === "CANCELLED" || order.stripePaymentIntentId === intent.id) {
      await Order.updateOne(
        {
          _id: order._id,
          paymentMethod: PAYMENT_METHOD.STRIPE,
          ...(order.status === "CANCELLED" ? { status: "CANCELLED" } : { stripePaymentIntentId: intent.id })
        },
        { $set: { paymentStatus: PAYMENT_STATUS.REFUNDED } }
      );
    }
    return;
  }
  await finalizePaidOrder(order, intent.id, intent.id);
}

async function finishFailedPaymentIntent(intent: Stripe.PaymentIntent, reason: string): Promise<void> {
  const orderId = intent.metadata?.orderId;
  const customerId = intent.metadata?.customerId;
  if (!orderId || !customerId || !mongoose.Types.ObjectId.isValid(orderId)) return;
  const order = await Order.findOne({
    _id: orderId,
    customerId,
    paymentMethod: PAYMENT_METHOD.STRIPE,
    stripePaymentIntentId: intent.id
  }).lean();
  if (!order || order.paymentStatus === PAYMENT_STATUS.PAID || order.paymentStatus === PAYMENT_STATUS.REFUNDED) return;
  if (order.paymentStatus === PAYMENT_STATUS.PENDING) {
    await Order.updateOne(
      { _id: order._id, stripePaymentIntentId: intent.id, paymentStatus: PAYMENT_STATUS.PENDING },
      { $set: { paymentStatus: PAYMENT_STATUS.FAILED } }
    );
  }
  await CustomerDeliveryLocation.deleteOne({ orderId: order._id });
  await recordStripeEvent({
    order,
    eventType: PAYMENT_EVENT_TYPE.PAYMENT_FAILED,
    previousStatus: PAYMENT_STATUS.PENDING,
    newStatus: PAYMENT_STATUS.FAILED,
    idempotencyKey: `stripe-payment-failed-${intent.id}`,
    providerReference: reason.slice(0, 200)
  });
  await notifySafely(`stripe-payment-failed:${order._id}:${intent.id}`, () =>
    notifyStripePaymentStatus(order._id, PAYMENT_STATUS.FAILED, intent.id)
  );
}

export async function createStripePaymentIntent(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  }
  const order = await Order.findOne({ _id: orderId, customerId, paymentMethod: PAYMENT_METHOD.STRIPE }).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Online payment order was not found.");
  if (order.status === "CANCELLED") throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A cancelled order cannot be paid.");
  const total = payableAmount(order);
  const publishableKey = process.env.STRIPE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || null;
  if (order.paymentStatus === PAYMENT_STATUS.PAID || order.paymentStatus === PAYMENT_STATUS.REFUNDED) {
    return {
      orderId: order._id.toString(),
      status: order.paymentStatus,
      clientSecret: null,
      customerSessionClientSecret: null,
      amount: total,
      currency: "USD",
      publishableKey
    };
  }

  const stripe = getStripeClient();
  let stripeCustomerId = await ensureStripeCustomerId(stripe, customerId);
  if (order.stripePaymentIntentId) {
    const [existing, sessionSecretResult] = await Promise.allSettled([
      stripe.paymentIntents.retrieve(order.stripePaymentIntentId),
      createCustomerSession(stripe, stripeCustomerId)
    ]);
    if (existing.status === "rejected") throw existing.reason;
    const retrievedIntent = existing.value;
    if (retrievedIntent.status === "succeeded") {
      await Promise.all([
        finishPaidPaymentIntent(retrievedIntent, order),
        CustomerCart.deleteOne({ customerId })
      ]);
      return {
        orderId: order._id.toString(),
        status: PAYMENT_STATUS.PAID,
        clientSecret: null,
        customerSessionClientSecret: null,
        amount: total,
        currency: "USD",
        publishableKey
      };
    }
    const existingCustomerId = typeof retrievedIntent.customer === "string"
      ? retrievedIntent.customer
      : retrievedIntent.customer?.id;
    if (retrievedIntent.status !== "canceled" && existingCustomerId === stripeCustomerId && retrievedIntent.client_secret) {
      const customerSessionClientSecret = sessionSecretResult.status === "fulfilled"
        ? sessionSecretResult.value
        : await createCustomerSession(stripe, stripeCustomerId);
      await Promise.all([
        ensureCheckoutStarted(order, retrievedIntent.id),
        CustomerCart.deleteOne({ customerId })
      ]);
      return {
        orderId: order._id.toString(),
        status: order.paymentStatus,
        clientSecret: retrievedIntent.client_secret,
        customerSessionClientSecret,
        amount: total,
        currency: "USD",
        publishableKey
      };
    }
    if (retrievedIntent.status !== "canceled") await stripe.paymentIntents.cancel(retrievedIntent.id);
  }

  const createIntentAndSession = async (targetStripeCustomerId: string) =>
    Promise.all([
      stripe.paymentIntents.create({
        amount: total,
        currency: "usd",
        customer: targetStripeCustomerId,
        automatic_payment_methods: { enabled: true },
        description: `BiteWay order #${orderReference(order._id)}`,
        metadata: {
          orderId: order._id.toString(),
          customerId: order.customerId.toString()
        }
      }, {
        idempotencyKey: `biteway-pi-${order._id}-${order.stripePaymentIntentId ?? "initial"}`
      }),
      createCustomerSession(stripe, targetStripeCustomerId)
    ]);

  let intent: Stripe.PaymentIntent;
  let customerSessionClientSecret: string;
  try {
    [intent, customerSessionClientSecret] = await createIntentAndSession(stripeCustomerId);
  } catch (stripeError) {
    if (!isMissingStripeCustomerError(stripeError)) throw stripeError;
    stripeCustomerId = await replaceMissingStripeCustomer(stripe, customerId, stripeCustomerId);
    [intent, customerSessionClientSecret] = await createIntentAndSession(stripeCustomerId);
  }
  if (!intent.client_secret) throw new Error("Stripe did not return a PaymentIntent client secret.");

  const [updated] = await Promise.all([
    Order.findOneAndUpdate(
      {
        _id: order._id,
        customerId,
        paymentMethod: PAYMENT_METHOD.STRIPE,
        status: { $ne: "CANCELLED" },
        paymentStatus: { $in: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED] }
      },
      { $set: { stripePaymentIntentId: intent.id, paymentStatus: PAYMENT_STATUS.PENDING } },
      { new: true }
    ).lean(),
    CustomerCart.deleteOne({ customerId })
  ]);
  if (!updated) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Order changed before the secure payment could be started.");
  await ensureCheckoutStarted(updated, intent.id);
  return {
    orderId: updated._id.toString(),
    status: PAYMENT_STATUS.PENDING,
    clientSecret: intent.client_secret,
    customerSessionClientSecret,
    amount: total,
    currency: "USD",
    publishableKey
  };
}

export async function confirmStripePayment(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  }
  const order = await Order.findOne({ _id: orderId, customerId, paymentMethod: PAYMENT_METHOD.STRIPE }).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Online payment order was not found.");
  if (order.paymentStatus === PAYMENT_STATUS.PAID) {
    return {
      orderId: order._id.toString(),
      orderReference: orderReference(order._id),
      status: order.status,
      paymentStatus: PAYMENT_STATUS.PAID,
      confirmed: true
    };
  }
  if (order.status === "CANCELLED") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This order was cancelled.");
  }

  const stripe = getStripeClient();
  if (order.stripePaymentIntentId) {
    const intent = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId);
    if (intent.status === "succeeded") {
      await Promise.all([
        finishPaidPaymentIntent(intent, order),
        CustomerCart.deleteOne({ customerId })
      ]);
      return {
        orderId: order._id.toString(),
        orderReference: orderReference(order._id),
        status: order.status,
        paymentStatus: PAYMENT_STATUS.PAID,
        confirmed: true
      };
    }
    return {
      orderId: order._id.toString(),
      orderReference: orderReference(order._id),
      status: order.status,
      paymentStatus: order.paymentStatus ?? PAYMENT_STATUS.PENDING,
      stripeStatus: intent.status,
      confirmed: false
    };
  }

  if (order.stripeCheckoutSessionId) {
    const session = await stripe.checkout.sessions.retrieve(order.stripeCheckoutSessionId);
    if (session.payment_status === "paid") {
      await finishPaidSession(session);
      await CustomerCart.deleteOne({ customerId });
      return {
        orderId: order._id.toString(),
        orderReference: orderReference(order._id),
        status: order.status,
        paymentStatus: PAYMENT_STATUS.PAID,
        confirmed: true
      };
    }
  }

  return {
    orderId: order._id.toString(),
    orderReference: orderReference(order._id),
    status: order.status,
    paymentStatus: order.paymentStatus ?? PAYMENT_STATUS.PENDING,
    confirmed: false
  };
}

export async function handleStripeWebhookEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "paid") {
        if (!session.metadata?.orderId && session.metadata?.dealId) {
          const dealId = session.metadata.dealId;
          const restaurantId = session.metadata.restaurantId;
          if (mongoose.Types.ObjectId.isValid(dealId) && restaurantId && mongoose.Types.ObjectId.isValid(restaurantId)) {
            const { PromotionalDeal } = await import("../models/PromotionalDeal");
            const deal = await PromotionalDeal.findOne({ _id: dealId, restaurantId, stripeCheckoutSessionId: session.id }).lean();
            if (deal && deal.paymentStatus !== "PAID" && session.currency === "usd" && session.amount_total === deal.budgetCents) {
              const now = new Date();
              const weeks = Math.max(1, Number(deal.durationWeeks ?? 1));
              const endsAt = new Date(now.getTime() + weeks * 7 * 24 * 60 * 60 * 1000);
              await PromotionalDeal.updateOne(
                { _id: deal._id, restaurantId, paymentStatus: "UNPAID" },
                { $set: { paymentStatus: "PAID", status: "ACTIVE", startsAt: now, endsAt } }
              );
            }
          }
          return;
        }
        await finishPaidSession(session);
      }
      return;
    }
    case "checkout.session.expired":
    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      await finishFailedSession(session, event.type);
      return;
    }
    case "payment_intent.succeeded": {
      await finishPaidPaymentIntent(event.data.object as Stripe.PaymentIntent);
      return;
    }
    case "payment_intent.payment_failed": {
      const intent = event.data.object as Stripe.PaymentIntent;
      await finishFailedPaymentIntent(intent, intent.last_payment_error?.message || event.type);
      return;
    }
    case "refund.created":
    case "refund.updated": {
      await handleStripeRefundUpdated(event.data.object as Stripe.Refund);
      return;
    }
    default:
      return;
  }
}

import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import app from "../app";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { CustomerCart } from "../models/CustomerCart";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { getAdminPaymentDetails, listAdminPayments } from "../services/adminPaymentService";
import { confirmPickupCashCollection, ensureCodPaymentInitiated, getCustomerPaymentDetails } from "../services/paymentService";
import { createOwnedCustomerOrder } from "../services/customerOrderCreationService";
import { listOwnedRestaurantOrders } from "../services/restaurantOrderService";
import { getCustomerOrderTracking } from "../services/customerTrackingService";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(operation: Promise<unknown>, message: string): Promise<void> {
  try { await operation; } catch { return; }
  throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Pickup payment tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  process.env.STRIPE_SECRET_KEY = "sk_test_synthetic_pickup_key";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_synthetic_pickup_secret";
  const dbName = `food_delivery_pickup_payment_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let server: Server | undefined;
  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([Order.init(), PaymentHistory.init(), Restaurant.init()]);

    const suffix = randomBytes(5).toString("hex");
    const customer = await User.create({
      name: "Pickup Payment Customer",
      email: `pickup-customer-${suffix}@example.test`,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const owner = await User.create({
      name: "Pickup Restaurant Owner",
      email: `pickup-owner-${suffix}@example.test`,
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const otherOwner = await User.create({
      name: "Other Pickup Owner",
      email: `pickup-owner-other-${suffix}@example.test`,
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const rider = await User.create({
      name: "Pickup Payment Rider",
      email: `pickup-rider-${suffix}@example.test`,
      role: "RIDER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: `Pickup Kitchen ${suffix}`,
      address: "100 Pickup Street",
      status: "ACTIVE"
    });
    const otherRestaurant = await Restaurant.create({
      ownerId: otherOwner._id,
      name: `Other Pickup Kitchen ${suffix}`,
      address: "200 Pickup Street",
      status: "ACTIVE"
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: "Pickup test meal",
      price: 1234,
      isAvailable: true
    });
    await CustomerCart.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      items: [{ menuItemId: menuItem._id, quantity: 2 }]
    });

    await expectReject(
      createOwnedCustomerOrder(customer.id, {
        type: "PICKUP",
        paymentMethod: PAYMENT_METHOD.COD,
        idempotencyKey: randomBytes(20).toString("hex")
      }),
      "Pickup checkout allowed COD instead of requiring advance card payment."
    );
    const stripePickup = await createOwnedCustomerOrder(customer.id, {
      type: "PICKUP",
      paymentMethod: PAYMENT_METHOD.STRIPE,
      idempotencyKey: randomBytes(20).toString("hex")
    });
    assert(stripePickup.type === "PICKUP" && stripePickup.paymentMethod === PAYMENT_METHOD.STRIPE && stripePickup.paymentStatus === PAYMENT_STATUS.PENDING, "Stripe pickup checkout order was not created in PENDING payment status.");

    const expectedAmount = 2468;
    const seededPickupOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "PLACED",
      items: [{ menuItemId: menuItem._id, itemName: menuItem.name, unitPrice: menuItem.price, quantity: 2, lineTotal: expectedAmount }],
      subtotal: expectedAmount,
      deliveryFee: 0,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.UNPAID
    });
    await ensureCodPaymentInitiated(seededPickupOrder);
    const orderId = seededPickupOrder.id;
    const order = await Order.findById(orderId).lean();
    assert(order?.type === "PICKUP" && order.paymentMethod === PAYMENT_METHOD.COD, "Customer pickup COD order was not created.");
    assert(order.paymentStatus === PAYMENT_STATUS.UNPAID && order.subtotal + order.deliveryFee === expectedAmount, "Pickup order did not start UNPAID at the server-calculated payable amount.");
    assert(await PaymentHistory.countDocuments({ orderId, eventType: PAYMENT_EVENT_TYPE.PAYMENT_INITIATED, amount: expectedAmount }) === 1, "Pickup payment initiation ledger event is missing or incorrect.");
    assert((await Restaurant.findById(restaurant.id).lean())?.commissionRate === 5, "Pickup payment changed the restaurant commission.");

    const csrf = randomBytes(32).toString("base64url");
    const cookieHeaders = (userId: string) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const endpoint = (id: string) => `${baseUrl}/api/restaurant-owner/orders/${encodeURIComponent(id)}/pickup-payment`;
    const postCollection = (id: string, headers: Record<string, string>, body: unknown) =>
      fetch(endpoint(id), { method: "POST", headers, body: JSON.stringify(body) });

    const customerAttempt = await postCollection(orderId, cookieHeaders(customer.id), { collectedAmount: expectedAmount });
    assert(customerAttempt.status === 403, "Customer was allowed to confirm restaurant pickup cash.");
    const riderAttempt = await postCollection(orderId, cookieHeaders(rider.id), { collectedAmount: expectedAmount });
    assert(riderAttempt.status === 403, "Rider was allowed to confirm restaurant pickup cash.");
    const missingCsrf = await fetch(endpoint(orderId), {
      method: "POST",
      headers: { Cookie: `${ACCESS_COOKIE}=${createAccessToken(owner.id, 0)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ collectedAmount: expectedAmount })
    });
    assert(missingCsrf.status === 403, "Pickup cash collection did not require CSRF protection.");

    const beforeReady = await postCollection(orderId, cookieHeaders(owner.id), { collectedAmount: expectedAmount });
    assert(beforeReady.status === 409, "Pickup cash was accepted before the order was ready.");
    await Order.updateOne({ _id: orderId }, { $set: { status: "READY" } });

    const wrongAmount = await postCollection(orderId, cookieHeaders(owner.id), { collectedAmount: expectedAmount - 1 });
    assert(wrongAmount.status === 400, "Incorrect pickup cash amount was accepted.");
    assert(await PaymentHistory.countDocuments({ orderId, eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED }) === 0, "Invalid amount created a collection event.");
    const unsupportedField = await postCollection(orderId, cookieHeaders(owner.id), { collectedAmount: expectedAmount, paymentStatus: "PAID" });
    assert(unsupportedField.status === 400, "Client-supplied payment status was accepted.");

    const collectedResponse = await postCollection(orderId, cookieHeaders(owner.id), { collectedAmount: expectedAmount });
    assert(collectedResponse.status === 200, "Authorized restaurant owner could not confirm a ready pickup order.");
    const collectedBody = await collectedResponse.json() as { data: { paymentStatus: string; payableAmount: number; collectionStatus: string; collectedAt: string } };
    assert(
      collectedBody.data.paymentStatus === PAYMENT_STATUS.PAID &&
      collectedBody.data.payableAmount === expectedAmount &&
      collectedBody.data.collectionStatus === "COLLECTED" &&
      Boolean(collectedBody.data.collectedAt),
      "Pickup cash confirmation response did not contain the actual payment result."
    );
    const ledger = await PaymentHistory.findOne({ orderId, eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED }).lean();
    assert(
      ledger?.amount === expectedAmount &&
      ledger.restaurantId?.toString() === restaurant.id &&
      ledger.actorId.toString() === owner.id &&
      ledger.actorRole === "RESTAURANT_OWNER" &&
      ledger.newStatus === PAYMENT_STATUS.PAID,
      "Pickup ledger event is missing its amount, restaurant, actor, or status transition."
    );
    const updatedOrder = await Order.findById(orderId).lean();
    assert(updatedOrder?.paymentStatus === PAYMENT_STATUS.PAID && updatedOrder.status === "READY", "Pickup cash collection changed order lifecycle status or failed to update payment status.");

    const duplicateResponse = await postCollection(orderId, cookieHeaders(owner.id), { collectedAmount: expectedAmount });
    assert(duplicateResponse.status === 200, "Idempotent pickup collection retry failed.");
    assert(await PaymentHistory.countDocuments({ orderId, eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED }) === 1, "Duplicate pickup collection created a second ledger event.");

    const ownerOrders = await listOwnedRestaurantOrders(owner.id);
    const ownerOrder = ownerOrders.find((entry) => entry.id === orderId);
    assert(ownerOrder?.collectionStatus === "COLLECTED" && ownerOrder.paymentStatus === PAYMENT_STATUS.PAID, "Owner dashboard does not show the ledger-confirmed pickup collection.");
    const customerPayment = await getCustomerPaymentDetails(customer.id, orderId);
    assert(
      customerPayment.paymentStatus === PAYMENT_STATUS.PAID &&
      customerPayment.collectionStatus === "COLLECTED" &&
      customerPayment.collectionType === "PICKUP" &&
      customerPayment.instructions.includes("confirmed"),
      "Customer payment details do not reflect confirmed restaurant cash."
    );
    const pickupTracking = await getCustomerOrderTracking(customer.id, orderId);
    assert(pickupTracking.orderType === "PICKUP" && pickupTracking.orderStatus === "READY" && pickupTracking.payment.collectionStatus === "COLLECTED", "Customer pickup tracking did not report pickup/payment status.");
    assert((await getAdminPaymentDetails(orderId)).history.some((event) =>
      event.eventType === PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED &&
      event.restaurantId === restaurant.id &&
      event.actorId === owner.id
    ), "Admin payment details omitted pickup cash audit references.");
    const pickupReport = await listAdminPayments({
      search: orderId.slice(-8),
      restaurantId: restaurant.id,
      collectionType: "PICKUP_CASH",
      paymentStatus: PAYMENT_STATUS.PAID
    });
    const pickupReportRecord = pickupReport.payments.find((record: {
      id: string;
      collectionType: string | null;
      restaurantStatus: string;
      cashReturnStatus: string;
    }) => record.id === orderId);
    assert(
      pickupReportRecord?.collectionType === "PICKUP_CASH" &&
      pickupReportRecord.restaurantStatus === "ACTIVE" &&
      pickupReportRecord.cashReturnStatus === "NOT_REQUIRED",
      "Admin reconciliation omitted pickup, restaurant, or cash-return statuses."
    );
    assert(pickupReport.summary.pickupCashCollected >= expectedAmount, "Admin pickup reconciliation did not include the collected amount.");

    const otherRestaurantOrder = await Order.create({
      customerId: customer._id,
      restaurantId: otherRestaurant._id,
      type: "PICKUP",
      status: "READY",
      items: [{ itemName: "Other restaurant meal", unitPrice: 300, quantity: 1 }],
      subtotal: 300,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.UNPAID
    });
    await expectReject(
      confirmPickupCashCollection(owner.id, otherRestaurantOrder.id, { collectedAmount: 300 }),
      "Restaurant owner collected another restaurant's pickup payment."
    );
    const crossRestaurantResponse = await postCollection(otherRestaurantOrder.id, cookieHeaders(owner.id), { collectedAmount: 300 });
    assert(crossRestaurantResponse.status === 404, "Restaurant owner accessed another restaurant's pickup order through the API.");

    const deliveryOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "DELIVERY",
      status: "READY",
      items: [{ itemName: "Delivery test meal", unitPrice: 300, quantity: 1 }],
      subtotal: 300,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.UNPAID
    });
    const deliveryAttempt = await postCollection(deliveryOrder.id, cookieHeaders(owner.id), { collectedAmount: 300 });
    assert(deliveryAttempt.status === 409, "Delivery order was accepted by restaurant pickup collection endpoint.");
    const outstandingBeforeCancellation = (await listAdminPayments({})).summary.totalCodOutstanding;

    const cancelledOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "CANCELLED",
      items: [{ itemName: "Cancelled pickup meal", unitPrice: 300, quantity: 1 }],
      subtotal: 300,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.UNPAID
    });
    await expectReject(
      confirmPickupCashCollection(owner.id, cancelledOrder.id, { collectedAmount: 300 }),
      "Cancelled pickup order was allowed to collect cash."
    );
    const cancelledResponse = await postCollection(cancelledOrder.id, cookieHeaders(owner.id), { collectedAmount: 300 });
    assert(cancelledResponse.status === 409, "Cancelled pickup order was accepted through the API.");
    const cancelledPaymentReport = await listAdminPayments({ search: cancelledOrder.id.slice(-8) });
    assert(
      cancelledPaymentReport.payments[0]?.collectionStatus === "NOT_APPLICABLE" &&
      cancelledPaymentReport.payments[0]?.collectionType === null &&
      cancelledPaymentReport.summary.totalCodOutstanding === outstandingBeforeCancellation,
      "Cancelled pickup order was reported as cash outstanding."
    );
    const cancelledCustomerPayment = await getCustomerPaymentDetails(customer.id, cancelledOrder.id);
    assert(
      cancelledCustomerPayment.collectionStatus === "NOT_APPLICABLE" &&
      cancelledCustomerPayment.instructions.includes("No cash collection is due"),
      "Customer was told to pay cash for a cancelled pickup order."
    );

    await expectReject(
      PaymentHistory.updateOne({ _id: ledger?._id }, { $set: { amount: 1 } }),
      "Pickup payment ledger could be modified."
    );
    await expectReject(
      PaymentHistory.deleteOne({ _id: ledger?._id }),
      "Pickup payment ledger could be deleted."
    );
    await expectReject(
      listAdminPayments({ fromDate: "2026-02-31" }),
      "Invalid reconciliation date was accepted."
    );

    console.log("Pickup payment integration checks passed: COD order initialization, owner authorization, ready-state and exact-amount validation, idempotency, ledger integrity, customer tracking, admin reconciliation, and delivery/pickup separation.");
  } finally {
    if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Pickup payment integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

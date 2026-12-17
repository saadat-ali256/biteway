import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { Delivery } from "../models/Delivery";
import { CustomerCart } from "../models/CustomerCart";
import { CustomerAddress } from "../models/CustomerAddress";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { failDelivery, completeDelivery } from "../services/deliveryExecutionService";
import { getCustomerPaymentDetails, confirmCodCollection, ensureCodPaymentInitiated, canTransitionPaymentStatus } from "../services/paymentService";
import { createOwnedCustomerOrder } from "../services/customerOrderCreationService";
import { getAdminPaymentDetails, listAdminPayments } from "../services/adminPaymentService";
import { getOwnedRestaurantSales, listOwnedRestaurantOrders } from "../services/restaurantOrderService";
import { cancelOrder } from "../services/orderCancellationService";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(operation: Promise<unknown>, message: string): Promise<void> {
  try { await operation; } catch { return; }
  throw new Error(message);
}

async function makeRider(name: string, suffix: string) {
  const user = await User.create({ name, email: `${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true });
  const document = (kind: string) => ({
    documentId: randomBytes(16).toString("hex"),
    kind,
    storagePath: `private/${randomBytes(8).toString("hex")}`,
    originalName: "verified.png",
    mimeType: "image/png",
    size: 12,
    uploadedAt: new Date()
  });
  const profile = await RiderProfile.create({
    userId: user._id,
    name,
    email: user.email,
    phone: "+15550001234",
    status: "APPROVED",
    availabilityStatus: "BUSY",
    profilePhoto: document("PROFILE_PHOTO") as any,
    cnicFront: document("CNIC_FRONT") as any,
    cnicBack: document("CNIC_BACK") as any,
    drivingLicenseImage: document("LICENSE") as any,
    vehicleRegistrationDocument: document("VEHICLE_REGISTRATION") as any,
    licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
  });
  return { user, profile };
}

async function makeCodDelivery(
  customerId: mongoose.Types.ObjectId,
  restaurantId: mongoose.Types.ObjectId,
  riderId: mongoose.Types.ObjectId,
  name: string,
  deliveryStatus: typeof DELIVERY_STATUS[keyof typeof DELIVERY_STATUS] = DELIVERY_STATUS.OUT_FOR_DELIVERY
) {
  const order = await Order.create({
    customerId,
    restaurantId,
    type: "DELIVERY",
    status: "PLACED",
    items: [{ itemName: name, unitPrice: 1250, quantity: 2 }],
    subtotal: 2500,
    deliveryFee: 350,
    paymentMethod: PAYMENT_METHOD.COD,
    paymentStatus: PAYMENT_STATUS.UNPAID
  });
  const delivery = await Delivery.create({
    orderId: order._id,
    restaurantId,
    customerId,
    assignedRiderId: riderId,
    deliveryStatus,
    assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
    isActive: true,
    acceptedAt: new Date(),
    startedAt: new Date()
  });
  return { order, delivery };
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Payment lifecycle tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  const dbName = `food_delivery_payment_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([Order.init(), Delivery.init(), PaymentHistory.init()]);
    const suffix = randomBytes(5).toString("hex");
    const customer = await User.create({ name: "Payment Customer", email: `payment-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const otherCustomer = await User.create({ name: "Other Payment Customer", email: `payment-other-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const owner = await User.create({ name: "Payment Owner", email: `payment-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true });
    const restaurant = await Restaurant.create({ ownerId: owner._id, name: "Payment Kitchen", address: "12 Payment Street", status: "ACTIVE" });
    const { user: riderUser, profile: rider } = await makeRider("Payment Rider", `payment-rider-${suffix}`);
    const { user: otherRider } = await makeRider("Other Payment Rider", `payment-rider-other-${suffix}`);
    const first = await makeCodDelivery(customer._id, restaurant._id, rider._id, "COD test meal");
    const amount = 2850;

    await ensureCodPaymentInitiated(first.order);
    const initiated = await PaymentHistory.findOne({ orderId: first.order._id, eventType: PAYMENT_EVENT_TYPE.PAYMENT_INITIATED }).lean();
    assert(initiated?.amount === amount && initiated.newStatus === PAYMENT_STATUS.UNPAID, "COD initiation was not recorded with the payable amount and unpaid status.");
    assert((await Order.findById(first.order.id).lean())?.paymentStatus === PAYMENT_STATUS.UNPAID, "New COD order did not remain unpaid.");
    await expectReject(completeDelivery(riderUser.id, first.delivery.id), "COD delivery completed before cash collection.");
    await expectReject(confirmCodCollection(riderUser.id, first.delivery.id, { collectedAmount: amount - 1 }), "Mismatched cash amount was accepted.");
    await expectReject(confirmCodCollection(otherRider.id, first.delivery.id, { collectedAmount: amount }), "A different rider collected cash for this delivery.");

    const collected = await confirmCodCollection(riderUser.id, first.delivery.id, { collectedAmount: amount });
    assert(collected.collectionStatus === "COLLECTED" && collected.paymentStatus === PAYMENT_STATUS.PAID && collected.payableAmount === amount, "COD collection response did not confirm the exact amount.");
    assert(collected.collectedAt instanceof Date, "Cash collection timestamp was not recorded.");
    assert((await Order.findById(first.order.id).lean())?.paymentStatus === PAYMENT_STATUS.PAID, "Successful COD collection did not update the order payment state.");
    const collectionEvents = await PaymentHistory.find({ orderId: first.order._id, eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED }).lean();
    assert(collectionEvents.length === 1 && collectionEvents[0].actorId.toString() === riderUser.id, "Collection ledger is missing, duplicated, or attributed to the wrong rider.");
    const duplicate = await confirmCodCollection(riderUser.id, first.delivery.id, { collectedAmount: amount });
    assert(duplicate.collectedAt.getTime() === collected.collectedAt.getTime(), "Repeated collection request was not idempotent.");
    assert(await PaymentHistory.countDocuments({ orderId: first.order._id, eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED }) === 1, "Duplicate request created another collection event.");
    const completed = await completeDelivery(riderUser.id, first.delivery.id);
    assert(completed.deliveryStatus === DELIVERY_STATUS.DELIVERED && completed.payment?.collectionStatus === "COLLECTED", "Paid COD delivery could not be completed.");

    await expectReject(
      PaymentHistory.updateOne({ _id: collectionEvents[0]._id }, { $set: { amount: 1 } }),
      "Payment ledger update was allowed."
    );
    await expectReject(
      PaymentHistory.deleteOne({ _id: collectionEvents[0]._id }),
      "Payment ledger deletion was allowed."
    );

    const failed = await makeCodDelivery(otherCustomer._id, restaurant._id, rider._id, "Failed COD meal", DELIVERY_STATUS.ACCEPTED);
    await expectReject(confirmCodCollection(riderUser.id, failed.delivery.id, { collectedAmount: 2850 }), "Collection was allowed before delivery started.");
    const failedResult = await failDelivery(riderUser.id, failed.delivery.id, "The customer could not be reached at the delivery address.");
    assert(failedResult.deliveryStatus === DELIVERY_STATUS.FAILED, "Delivery failure was not recorded.");
    assert((await Order.findById(failed.order.id).lean())?.paymentStatus === PAYMENT_STATUS.UNPAID, "Failed delivery incorrectly marked COD as paid.");
    assert(await PaymentHistory.countDocuments({ orderId: failed.order._id, eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED }) === 0, "Failed delivery generated a cash collection record.");

    const ownedPayment = await getCustomerPaymentDetails(customer.id, first.order.id);
    assert(ownedPayment.paymentStatus === PAYMENT_STATUS.PAID && ownedPayment.collectionStatus === "COLLECTED", "Customer payment details did not reflect the recorded collection.");
    assert(!("actorId" in ownedPayment.history[1]), "Customer payment history exposed an internal actor identifier.");
    await expectReject(getCustomerPaymentDetails(otherCustomer.id, first.order.id), "Another customer accessed payment history.");
    const stripeItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: "Stripe test meal",
      price: 1800,
      isAvailable: true,
      approvalStatus: "APPROVED",
      priceStatus: "VERIFIED",
      priceApprovalStatus: "APPROVED"
    });
    const stripeAddress = await CustomerAddress.create({
      customerId: customer._id,
      label: "HOME",
      recipientName: "Payment Customer",
      phone: "+15550001234",
      country: "United States",
      city: "Test City",
      streetAddress: "1 Stripe Street",
      isDefault: true
    });
    await CustomerCart.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      items: [{ menuItemId: stripeItem._id, quantity: 1 }]
    });
    const previousStripeSecret = process.env.STRIPE_SECRET_KEY;
    const previousStripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    const stripeOrderInput = {
      type: "DELIVERY",
      addressId: stripeAddress.id,
      paymentMethod: PAYMENT_METHOD.STRIPE,
      idempotencyKey: randomBytes(16).toString("hex")
    } as const;
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    await expectReject(
      createOwnedCustomerOrder(customer.id, stripeOrderInput),
      "A Stripe order was created without configured provider secrets."
    );
    assert(await CustomerCart.exists({ customerId: customer._id }), "A missing Stripe configuration cleared the customer's cart.");
    process.env.STRIPE_SECRET_KEY = "sk_test_offline_placeholder";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_offline_placeholder";
    const onlineOrder = await createOwnedCustomerOrder(customer.id, stripeOrderInput);
    if (previousStripeSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousStripeSecret;
    if (previousStripeWebhookSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = previousStripeWebhookSecret;
    const storedOnlineOrder = await Order.findById(onlineOrder.id).lean();
    assert(
      storedOnlineOrder?.paymentMethod === PAYMENT_METHOD.STRIPE &&
      storedOnlineOrder.paymentStatus === PAYMENT_STATUS.PENDING &&
      storedOnlineOrder.subtotal === 1800,
      "Stripe checkout order did not preserve the server-calculated amount and pending payment state."
    );
    assert(storedOnlineOrder?.deliveryAddressSnapshot?.streetAddress === "1 Stripe Street", "Stripe order did not retain the validated delivery-address snapshot.");
    assert(!(await Delivery.exists({ orderId: onlineOrder.id })), "Unpaid Stripe order created a delivery before payment confirmation.");
    assert(await CustomerCart.exists({ customerId: customer._id }), "Stripe order cleared the cart before a secure payment session was created.");
    await expectReject(
      cancelOrder(customer.id, "CUSTOMER", onlineOrder.id, { reason: "Please cancel before card payment." }),
      "A pending Stripe order was cancelled while its payment session could still complete."
    );
    assert(canTransitionPaymentStatus(PAYMENT_STATUS.UNPAID, PAYMENT_STATUS.PAID), "COD payment transition was rejected.");
    assert(canTransitionPaymentStatus(PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED), "Failed Stripe session transition was rejected.");
    assert(canTransitionPaymentStatus(PAYMENT_STATUS.FAILED, PAYMENT_STATUS.PENDING), "Stripe retry transition was rejected.");
    assert(canTransitionPaymentStatus(PAYMENT_STATUS.FAILED, PAYMENT_STATUS.PAID), "Late provider confirmation transition was rejected.");
    assert(!canTransitionPaymentStatus(PAYMENT_STATUS.PAID, PAYMENT_STATUS.UNPAID), "Payment reversal was allowed.");
    const legacyPaidOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      items: [{ itemName: "Legacy paid meal", unitPrice: 500, quantity: 1 }],
      subtotal: 500,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.PAID
    });
    const legacyPayment = await getCustomerPaymentDetails(customer.id, legacyPaidOrder.id);
    assert(legacyPayment.paymentStatus === "UNVERIFIED" && legacyPayment.collectionStatus === "UNVERIFIED", "Legacy paid COD without a collection record was not marked unverified.");
    const ownerOrders = await listOwnedRestaurantOrders(owner.id);
    assert(!ownerOrders.some((record) => record.id === onlineOrder.id), "Restaurant was shown an unpaid Stripe order.");
    const ownerPayment = ownerOrders.find((record) => record.id === first.order.id);
    assert(ownerPayment?.paymentMethod === PAYMENT_METHOD.COD && ownerPayment.paymentStatus === PAYMENT_STATUS.PAID && ownerPayment.total === amount, "Owner order view omitted actual payment details or total.");
    const ownerSales = await getOwnedRestaurantSales(owner.id, 7);
    assert(ownerSales.totals.codCollectedCents >= amount && ownerSales.series.length === 7, "Owner sales summary omitted a verified COD collection or daily buckets.");
    assert(ownerSales.paymentBreakdown.some((entry) => entry.method === PAYMENT_METHOD.COD), "Owner sales summary omitted the COD payment breakdown.");
    assert(ownerSales.paymentBreakdown.reduce((count, entry) => count + entry.orderCount, 0) === ownerSales.totals.orderCount, "Payment breakdown order counts did not match the summary.");
    assert(ownerSales.orderTypeBreakdown.reduce((count, entry) => count + entry.orderCount, 0) === ownerSales.totals.orderCount, "Order type breakdown counts did not match the summary.");
    assert(ownerSales.series.every((entry) => Number.isSafeInteger(entry.cashReturnedCents) && entry.cashReturnedCents >= 0), "Owner sales summary omitted confirmed cash return totals.");
    assert(ownerSales.salesByCategory.length > 0 && ownerSales.topProducts.length > 0, "Owner sales summary omitted category and top-product breakdowns.");
    assert(ownerSales.recentOrders.some((order: { id: string }) => order.id === first.order.id), "Owner sales summary omitted a recent restaurant order.");
    await expectReject(listOwnedRestaurantOrders(customer.id), "A customer accessed the restaurant owner's payment view.");

    const adminList = await listAdminPayments({ paymentMethod: PAYMENT_METHOD.COD, paymentStatus: PAYMENT_STATUS.PAID, search: first.order.id.slice(-8) });
    assert(adminList.payments.some((record: { id: string; collectionStatus: string }) => record.id === first.order.id && record.collectionStatus === "COLLECTED"), "Admin payment filtering did not return the collected order.");
    assert(adminList.summary.totalCodCollected >= amount, "Admin COD collection summary omitted the actual collection.");
    assert(adminList.summary.unverifiedPaidCodCount === 1, "Admin COD summary did not flag a paid order without collection audit.");
    const adminDetails = await getAdminPaymentDetails(first.order.id);
    assert(adminDetails.history.some((event) => event.eventType === PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED && event.actorRole === "RIDER"), "Admin audit details omitted the rider collection event.");

    console.log("Payment lifecycle checks passed: COD collection, Stripe pending-order isolation, ownership, idempotency, ledger immutability, delivery gating, customer/admin visibility, and payment transitions.");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Payment lifecycle checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import app from "../app";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";
import { CustomerAddress } from "../models/CustomerAddress";
import { CustomerCart } from "../models/CustomerCart";
import { Delivery } from "../models/Delivery";
import { DeliveryHistory } from "../models/DeliveryHistory";
import { MenuItem } from "../models/MenuItem";
import { Notification } from "../models/Notification";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { DELIVERY_STATUS } from "../constants/deliveryStatus";
import { initiateAssignment } from "../services/assignmentOfferService";
import { getCustomerCart } from "../services/customerCartService";
import { payableAmount } from "../services/paymentService";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function json(response: Response): Promise<Record<string, any>> {
  return response.json() as Promise<Record<string, any>>;
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("COD workflow tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("COD workflow tests require a local MongoDB host.");
  }

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_cod_workflow_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  const suffix = randomBytes(5).toString("hex");
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([
      CustomerAddress.init(),
      CustomerCart.init(),
      Delivery.init(),
      DeliveryHistory.init(),
      MenuItem.init(),
      Notification.init(),
      Order.init(),
      PaymentHistory.init(),
      Restaurant.init(),
      RiderProfile.init()
    ]);

    const [customer, otherCustomer, owner, otherOwner, admin, riderUser, otherRiderUser] = await Promise.all([
      User.create({ name: "COD Workflow Customer", email: `cod-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Other COD Customer", email: `cod-other-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "COD Workflow Owner", email: `cod-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Other COD Owner", email: `cod-other-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "COD Workflow Admin", email: `cod-admin-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "COD Workflow Rider", email: `cod-rider-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Other COD Rider", email: `cod-other-rider-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 })
    ]);

    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: `COD Workflow Kitchen ${suffix}`,
      address: "100 Isolated Test Street",
      status: "APPROVED"
    });
    const item = await MenuItem.create({
      restaurantId: restaurant._id,
      name: "COD workflow test meal",
      category: "Test meals",
      description: "Disposable integration-test fixture.",
      price: 900,
      discountPercent: 10,
      isAvailable: true
    });
    const fullPriceItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: "COD full-price test meal",
      category: "Test meals",
      description: "Disposable integration-test fixture.",
      price: 1200,
      isAvailable: true
    });
    const address = await CustomerAddress.create({
      customerId: customer._id,
      label: "HOME",
      recipientName: "COD Workflow Customer",
      phone: "+15551112222",
      country: "United States",
      city: "Test City",
      streetAddress: "1 Disposable Lane",
      isDefault: true
    });
    await CustomerCart.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      items: [
        { menuItemId: item._id, quantity: 1 },
        { menuItemId: fullPriceItem._id, quantity: 1 }
      ]
    });
    const cart = await getCustomerCart(customer.id);
    const discountedCartItem = cart.items.find((entry) => entry.menuItemId === item.id);
    const fullPriceCartItem = cart.items.find((entry) => entry.menuItemId === fullPriceItem.id);
    assert(
      cart.subtotal === 2010 &&
      discountedCartItem?.originalUnitPrice === 900 &&
      discountedCartItem.unitPrice === 810 &&
      discountedCartItem.itemDiscountCents === 90 &&
      fullPriceCartItem?.unitPrice === 1200 &&
      fullPriceCartItem.itemDiscountCents === 0,
      "Cart did not discount only the configured $9 item and report its $0.90 saving."
    );

    const makeDocument = (kind: "PROFILE_PHOTO" | "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION") => ({
      documentId: randomBytes(16).toString("hex"),
      kind,
      storagePath: `private/${randomBytes(8).toString("hex")}`,
      originalName: "verified.png",
      mimeType: "image/png",
      size: 12,
      uploadedAt: new Date()
    });
    const createRiderProfile = (user: typeof riderUser, phone: string) => RiderProfile.create({
      userId: user._id,
      name: user.name,
      email: user.email,
      phone,
      status: "APPROVED",
      availabilityStatus: "ONLINE",
      profilePhoto: makeDocument("PROFILE_PHOTO"),
      cnicFront: makeDocument("CNIC_FRONT"),
      cnicBack: makeDocument("CNIC_BACK"),
      drivingLicenseImage: makeDocument("LICENSE"),
      vehicleRegistrationDocument: makeDocument("VEHICLE_REGISTRATION"),
      licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    });
    const [riderProfile, otherRiderProfile] = await Promise.all([
      createRiderProfile(riderUser, "+15550001111"),
      createRiderProfile(otherRiderUser, "+15550002222")
    ]);
    await RiderProfile.updateOne({ _id: otherRiderProfile._id }, { $set: { availabilityStatus: "OFFLINE" } });

    await Restaurant.create({
      ownerId: otherOwner._id,
      name: `Other COD Workflow Kitchen ${suffix}`,
      address: "200 Isolated Test Street",
      status: "APPROVED"
    });

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const credentials = (userId: string) => {
      const csrf = randomBytes(32).toString("base64url");
      return {
        Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
        "X-CSRF-Token": csrf,
        "Content-Type": "application/json"
      };
    };
    const customerHeaders = credentials(customer.id);
    const ownerHeaders = credentials(owner.id);
    const otherOwnerHeaders = credentials(otherOwner.id);
    const adminHeaders = credentials(admin.id);
    const riderHeaders = credentials(riderUser.id);
    const otherRiderHeaders = credentials(otherRiderUser.id);
    const request = (path: string, method: string, headers: Record<string, string>, body?: unknown) =>
      fetch(`${baseUrl}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
    const orderCountBefore = await Order.countDocuments();

    const unauthenticated = await request("/api/orders", "POST", { "Content-Type": "application/json" }, {
      type: "DELIVERY",
      addressId: address.id,
      paymentMethod: PAYMENT_METHOD.COD,
      idempotencyKey: `cod-unauth-${suffix}-123456`
    });
    assert(unauthenticated.status === 401, "Unauthenticated COD order creation was not rejected.");
    const missingCsrf = await request("/api/orders", "POST", {
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(customer.id, 0)}`,
      "Content-Type": "application/json"
    }, {
      type: "DELIVERY",
      addressId: address.id,
      paymentMethod: PAYMENT_METHOD.COD,
      idempotencyKey: `cod-csrf-${suffix}-123456`
    });
    assert(missingCsrf.status === 403, "COD order creation without CSRF protection was not rejected.");
    const invalidBody = await request("/api/orders", "POST", customerHeaders, {
      type: "DELIVERY",
      addressId: address.id,
      paymentMethod: PAYMENT_METHOD.COD,
      idempotencyKey: `cod-invalid-${suffix}-123456`,
      paymentStatus: PAYMENT_STATUS.PAID
    });
    assert(invalidBody.status === 400, "Client-supplied payment status was accepted.");
    assert(await Order.countDocuments() === orderCountBefore, "Rejected COD submissions left partial orders.");
    assert(await PaymentHistory.countDocuments() === 0, "Rejected COD submissions left payment events.");
    assert(await Delivery.countDocuments() === 0, "Rejected COD submissions left delivery records.");

    const idempotencyKey = `cod-workflow-${suffix}-123456`;
    const orderBody = {
      type: "DELIVERY",
      addressId: address.id,
      paymentMethod: PAYMENT_METHOD.COD,
      idempotencyKey
    };
    const createdResponse = await request("/api/orders", "POST", customerHeaders, orderBody);
    assert(createdResponse.status === 201, `Authenticated COD order API returned HTTP ${createdResponse.status}.`);
    const createdPayload = await json(createdResponse);
    const orderId = createdPayload.data?.id as string | undefined;
    assert(typeof orderId === "string", "COD order API did not return the persisted order ID.");

    let order = await Order.findById(orderId).lean();
    assert(
      order?.paymentMethod === PAYMENT_METHOD.COD &&
      order.paymentStatus === PAYMENT_STATUS.UNPAID &&
      order.status === "PLACED" &&
      order.subtotal === 2010 &&
      order.items.find((entry) => entry.menuItemId?.toString() === item.id)?.itemDiscountCents === 90 &&
      order.items.find((entry) => entry.menuItemId?.toString() === item.id)?.originalUnitPrice === 900 &&
      order.items.find((entry) => entry.menuItemId?.toString() === fullPriceItem.id)?.itemDiscountCents === 0,
      "COD order was not persisted at the server-calculated total with unpaid/placed state."
    );
    const expectedPaymentAmount = order ? payableAmount(order) : 0;
    assert(await PaymentHistory.countDocuments({
      orderId,
      eventType: PAYMENT_EVENT_TYPE.PAYMENT_INITIATED,
      newStatus: PAYMENT_STATUS.UNPAID,
      amount: expectedPaymentAmount
    }) === 1, "COD payment initiation was missing, duplicated, or marked paid.");
    assert(await Delivery.countDocuments({ orderId }) === 1, "Successful COD delivery order did not create exactly one delivery.");
    assert(await CustomerCart.exists({ customerId: customer._id }) === null, "Successful order did not clear the customer's cart.");

    const duplicateResponse = await request("/api/orders", "POST", customerHeaders, orderBody);
    assert(duplicateResponse.status === 201, "Idempotent COD order retry did not return success.");
    const duplicatePayload = await json(duplicateResponse);
    assert(duplicatePayload.data?.id === orderId, "Idempotent COD retry returned a different order.");
    assert(await Order.countDocuments({ customerId: customer._id }) === 1, "Idempotent COD retry created a duplicate order.");
    assert(await PaymentHistory.countDocuments({ orderId }) === 1, "Idempotent COD retry duplicated payment history.");
    assert(await Delivery.countDocuments({ orderId }) === 1, "Idempotent COD retry duplicated the delivery.");

    const otherOwnerList = await request("/api/restaurant-owner/orders", "GET", otherOwnerHeaders);
    assert(otherOwnerList.status === 200, "Other active restaurant owner could not load their isolated order list.");
    assert((await json(otherOwnerList)).data.length === 0, "Unrelated restaurant owner received another restaurant's order.");
    const ownerList = await request("/api/restaurant-owner/orders", "GET", ownerHeaders);
    assert(ownerList.status === 200, "Owning restaurant could not receive its COD order.");
    const ownerOrders = await json(ownerList);
    assert(ownerOrders.data.some((entry: any) => entry.id === orderId && entry.paymentStatus === PAYMENT_STATUS.UNPAID), "Restaurant did not receive the COD order as unpaid.");

    const wrongOwnerTransition = await request(`/api/restaurant-owner/orders/${orderId}/status`, "PATCH", otherOwnerHeaders, { status: "ACCEPTED" });
    assert(wrongOwnerTransition.status === 404, "Unrelated restaurant owner modified the COD order.");
    for (const status of ["ACCEPTED", "PREPARING", "READY"]) {
      const response = await request(`/api/restaurant-owner/orders/${orderId}/status`, "PATCH", ownerHeaders, { status });
      assert(response.status === 200, `Owning restaurant could not transition its order to ${status}.`);
      assert((await Order.findById(orderId).lean())?.status === status, `Restaurant status ${status} was not persisted.`);
    }

    const delivery = await Delivery.findOne({ orderId });
    assert(delivery, "COD delivery record was not found after restaurant preparation.");
    const offer = await initiateAssignment(delivery.id);
    assert(offer.assignmentStatus === "OFFERED" && offer.assignmentId, "Ready order did not produce a rider offer.");
    const wrongRiderAccept = await request(`/api/rider/assignments/${offer.assignmentId}/accept`, "POST", otherRiderHeaders, {});
    assert(wrongRiderAccept.status === 403, "Unassigned rider accepted the COD delivery.");
    const acceptedResponse = await request(`/api/rider/assignments/${offer.assignmentId}/accept`, "POST", riderHeaders, {});
    assert(acceptedResponse.status === 200, "Offered rider could not accept the COD delivery.");
    assert((await Delivery.findById(delivery.id).lean())?.assignedRiderId?.toString() === riderProfile.id, "Accepted delivery was not scoped to the selected rider.");

    const wrongRiderPickup = await request(`/api/rider/deliveries/${delivery.id}/pickup`, "POST", otherRiderHeaders, {});
    assert(wrongRiderPickup.status === 403, "Unassigned rider picked up the COD delivery.");
    for (const [action, expectedStatus] of [
      ["pickup", DELIVERY_STATUS.PICKED_UP],
      ["start", DELIVERY_STATUS.OUT_FOR_DELIVERY]
    ] as const) {
      const response = await request(`/api/rider/deliveries/${delivery.id}/${action}`, "POST", riderHeaders, {});
      assert(response.status === 200, `Assigned rider could not ${action} the COD delivery.`);
      assert((await Delivery.findById(delivery.id).lean())?.deliveryStatus === expectedStatus, `Delivery did not persist ${expectedStatus}.`);
    }

    const foreignTracking = await request(`/api/orders/${orderId}/delivery`, "GET", credentials(otherCustomer.id));
    assert(foreignTracking.status === 404, "Another customer accessed delivery tracking.");
    const tracking = await request(`/api/orders/${orderId}/delivery`, "GET", customerHeaders);
    assert(tracking.status === 200, "Customer could not track their own active delivery.");
    assert((await json(tracking)).data?.deliveryStatus === DELIVERY_STATUS.OUT_FOR_DELIVERY, "Customer tracking did not reflect the active delivery state.");
    assert((await Order.findById(orderId).lean())?.paymentStatus === PAYMENT_STATUS.UNPAID, "COD order was marked paid before cash collection.");

    const collection = await request(`/api/rider/deliveries/${delivery.id}/cod-collection`, "POST", riderHeaders, { collectedAmount: expectedPaymentAmount });
    assert(collection.status === 200, "Assigned rider could not confirm the exact COD collection.");
    order = await Order.findById(orderId).lean();
    assert(order?.paymentStatus === PAYMENT_STATUS.PAID, "Confirmed COD cash collection did not update payment status.");
    assert(await PaymentHistory.countDocuments({ orderId, eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED, amount: expectedPaymentAmount }) === 1, "COD collection ledger event was not persisted exactly once.");
    const duplicateCollection = await request(`/api/rider/deliveries/${delivery.id}/cod-collection`, "POST", riderHeaders, { collectedAmount: expectedPaymentAmount });
    assert(duplicateCollection.status === 200, "Repeated COD collection did not return the existing idempotent result.");
    assert(await PaymentHistory.countDocuments({ orderId, eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED }) === 1, "Repeated COD collection created a duplicate ledger event.");

    const completed = await request(`/api/rider/deliveries/${delivery.id}/complete`, "POST", riderHeaders, {});
    assert(completed.status === 200, "Assigned rider could not complete the collected COD delivery.");
    order = await Order.findById(orderId).lean();
    assert(order?.status === "DELIVERED" && order.paymentStatus === PAYMENT_STATUS.PAID, "Delivery completion did not persist the delivered/paid order state.");
    const finalDelivery = await Delivery.findById(delivery.id).lean();
    assert(finalDelivery?.deliveryStatus === DELIVERY_STATUS.DELIVERED && finalDelivery.isActive === false, "Delivery completion did not persist terminal delivery state.");
    assert(await DeliveryHistory.countDocuments({ deliveryId: delivery._id }) === 4, "Assignment acceptance, pickup, out-for-delivery, and completion transitions were not fully audited.");

    const duplicateCompletion = await request(`/api/rider/deliveries/${delivery.id}/complete`, "POST", riderHeaders, {});
    assert(duplicateCompletion.status === 409, "Repeated delivery completion was not rejected as an invalid transition.");
    assert(await PaymentHistory.countDocuments({ orderId, eventType: PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED }) === 1, "Repeated delivery completion created a duplicate COD ledger event.");
    const riderLedgerResponse = await request("/api/rider/cash-ledger", "GET", riderHeaders);
    assert(riderLedgerResponse.status === 200, "Rider could not reload the completed COD cash ledger.");
    const riderLedger = await json(riderLedgerResponse);
    const completedOrderCollections = riderLedger.data?.collections?.filter((entry: any) => entry.orderId === orderId) ?? [];
    assert(completedOrderCollections.length === 1, "Completed delivery did not have exactly one rider cash-ledger entry.");
    assert(
      completedOrderCollections[0].deliveryStatus === DELIVERY_STATUS.DELIVERED
        && completedOrderCollections[0].collectedAmount === expectedPaymentAmount,
      "Rider cash ledger did not reflect the delivered status and exact collected amount."
    );
    const riderHistoryResponse = await request("/api/rider/deliveries", "GET", riderHeaders);
    assert(riderHistoryResponse.status === 200, "Assigned rider could not load delivery history.");
    const riderHistory = await json(riderHistoryResponse);
    assert(
      riderHistory.data?.deliveries?.some((entry: any) =>
        entry.deliveryId === delivery.id &&
        entry.orderId === orderId &&
        entry.deliveryStatus === DELIVERY_STATUS.DELIVERED &&
        entry.orderStatus === "DELIVERED"
      ),
      "Rider delivery history did not include the completed delivery."
    );
    const otherRiderHistoryResponse = await request("/api/rider/deliveries", "GET", otherRiderHeaders);
    assert(otherRiderHistoryResponse.status === 200, "Unassigned rider could not load their isolated delivery history.");
    assert(
      !(await json(otherRiderHistoryResponse)).data?.deliveries?.some((entry: any) => entry.deliveryId === delivery.id),
      "Rider delivery history exposed another rider's delivery."
    );

    const adminOrder = await request(`/api/admin/orders/${orderId}`, "GET", adminHeaders);
    assert(adminOrder.status === 200, "Admin could not monitor the completed COD order.");
    const adminPayload = await json(adminOrder);
    assert(adminPayload.data?.status === "DELIVERED" && adminPayload.data?.delivery?.deliveryStatus === DELIVERY_STATUS.DELIVERED, "Admin view did not reflect the final order lifecycle.");
    const adminPayment = await request(`/api/admin/payments/${orderId}`, "GET", adminHeaders);
    assert(adminPayment.status === 200, "Admin could not retrieve the completed COD transaction.");
    const adminPaymentPayload = await json(adminPayment);
    assert(
      adminPaymentPayload.data?.paymentMethod === PAYMENT_METHOD.COD
        && adminPaymentPayload.data?.paymentStatus === PAYMENT_STATUS.PAID
        && adminPaymentPayload.data?.collectionStatus === "COLLECTED",
      "Admin transaction record did not reflect the confirmed COD collection."
    );
    const customerFinalTracking = await request(`/api/orders/${orderId}/delivery`, "GET", customerHeaders);
    assert(customerFinalTracking.status === 200 && (await json(customerFinalTracking)).data?.orderStatus === "DELIVERED", "Customer tracking did not report completed delivery.");

    const placedNotifications = await Notification.countDocuments({
      relatedOrderId: order._id,
      type: "ORDER_PLACED"
    });
    assert(placedNotifications >= 3, "Order placement was not notified to the customer, restaurant, and administrator.");
    assert(await Notification.countDocuments({ relatedOrderId: order._id, type: "ORDER_PLACED", dedupeKey: `order:${orderId}:placed` }) >= 3, "Order placement notification deduplication records are missing.");
    assert(await User.exists({ _id: riderProfile.userId, role: "RIDER" }), "Rider fixture ownership changed during the workflow.");

    console.log("COD order workflow checks passed: authenticated/CSRF-protected creation, unpaid persistence, duplicate idempotency, restaurant isolation and status transitions, rider assignment authorization, pickup, live customer tracking, exact cash collection, delivery completion, admin monitoring, notifications, and audit history.");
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
  }
}

run().catch((error: unknown) => {
  console.error("COD order workflow checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

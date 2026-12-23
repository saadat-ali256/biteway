import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import app from "../app";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { PAYMENT_EVENT_TYPE, PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { Delivery } from "../models/Delivery";
import { DeliveryHistory } from "../models/DeliveryHistory";
import { OrderCancellationHistory } from "../models/OrderCancellationHistory";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { confirmCashReturn } from "../services/cashReturnService";
import { initiateAssignment, acceptAssignment } from "../services/assignmentOfferService";
import { failDelivery, pickupDelivery } from "../services/deliveryExecutionService";
import { cancelOrder, releaseCancellationLockForRequest } from "../services/orderCancellationService";
import { confirmPickupCashCollection, getCustomerPaymentDetails } from "../services/paymentService";
import { listAdminPayments } from "../services/adminPaymentService";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function responseJson<T>(response: Response): Promise<T> {
  return response.json() as Promise<T>;
}

async function expectReject(operation: Promise<unknown>, message: string): Promise<void> {
  try { await operation; } catch { return; }
  throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Order cancellation tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_cancellation_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let server: Server | undefined;
  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([
      Order.init(), Delivery.init(), AssignmentHistory.init(), DeliveryHistory.init(),
      PaymentHistory.init(), OrderCancellationHistory.init(), AdminAuditLog.init()
    ]);

    const suffix = randomBytes(5).toString("hex");
    const customer = await User.create({ name: "Cancellation Customer", email: `cancel-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const otherCustomer = await User.create({ name: "Other Cancellation Customer", email: `cancel-other-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const owner = await User.create({ name: "Cancellation Owner", email: `cancel-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const otherOwner = await User.create({ name: "Other Cancellation Owner", email: `cancel-owner-other-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const admin = await User.create({ name: "Cancellation Admin", email: `cancel-admin-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const riderUser = await User.create({ name: "Cancellation Rider", email: `cancel-rider-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 });
    const restaurant = await Restaurant.create({ ownerId: owner._id, name: `Cancellation Kitchen ${suffix}`, address: "10 Cancellation Way", status: "ACTIVE" });
    const otherRestaurant = await Restaurant.create({ ownerId: otherOwner._id, name: `Other Kitchen ${suffix}`, address: "20 Cancellation Way", status: "ACTIVE" });

    const document = (kind: "PROFILE_PHOTO" | "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION") => ({
      documentId: randomBytes(16).toString("hex"),
      kind,
      storagePath: `private/${randomBytes(8).toString("hex")}`,
      originalName: "verified.png",
      mimeType: "image/png",
      size: 12,
      uploadedAt: new Date()
    });
    const rider = await RiderProfile.create({
      userId: riderUser._id,
      name: riderUser.name,
      email: riderUser.email,
      phone: "+15551112222",
      status: "APPROVED",
      availabilityStatus: "ONLINE",
      profilePhoto: document("PROFILE_PHOTO"),
      cnicFront: document("CNIC_FRONT"),
      cnicBack: document("CNIC_BACK"),
      drivingLicenseImage: document("LICENSE"),
      vehicleRegistrationDocument: document("VEHICLE_REGISTRATION"),
      licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    });

    const makeOrder = (options: {
      customerId?: mongoose.Types.ObjectId;
      restaurantId?: mongoose.Types.ObjectId;
      type?: "PICKUP" | "DELIVERY";
      status?: "PLACED" | "ACCEPTED" | "PREPARING" | "READY" | "DELIVERED" | "COMPLETED" | "CANCELLED";
      paymentStatus?: "UNPAID" | "PAID" | "PENDING" | "FAILED" | "REFUNDED" | "PARTIALLY_REFUNDED";
      subtotal?: number;
    } = {}) => Order.create({
      customerId: options.customerId ?? customer._id,
      restaurantId: options.restaurantId ?? restaurant._id,
      type: options.type ?? "PICKUP",
      status: options.status ?? "PLACED",
      items: [{ itemName: "Cancellation meal", unitPrice: options.subtotal ?? 1250, quantity: 1 }],
      subtotal: options.subtotal ?? 1250,
      deliveryFee: 0,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: options.paymentStatus ?? PAYMENT_STATUS.UNPAID
    });
    const csrf = randomBytes(32).toString("base64url");
    const headers = (userId: string) => ({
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
    const apiPost = (path: string, userId: string, body: unknown) =>
      fetch(`${baseUrl}${path}`, { method: "POST", headers: headers(userId), body: JSON.stringify(body) });

    const beforeOutstanding = (await listAdminPayments({})).summary.totalCodOutstanding;
    const customerOrder = await makeOrder();
    const customerCancelPath = `/api/orders/${customerOrder.id}/cancel`;
    const missingReason = await apiPost(customerCancelPath, customer.id, {});
    assert(missingReason.status === 400, "Cancellation without a reason was accepted.");
    const crossCustomer = await apiPost(`/api/orders/${customerOrder.id}/cancel`, otherCustomer.id, { reason: "Wrong account cancellation" });
    assert(crossCustomer.status === 404, "Another customer cancelled this order.");

    const customerCancelled = await apiPost(customerCancelPath, customer.id, { reason: "Customer changed their mind" });
    assert(customerCancelled.status === 200, "Customer could not cancel their own PLACED order.");
    const customerCancellation = await responseJson<{ data: { actorRole: string; occurredAt: string; reason: string } }>(customerCancelled);
    assert(customerCancellation.data.actorRole === "CUSTOMER" && customerCancellation.data.reason === "Customer changed their mind" && Boolean(customerCancellation.data.occurredAt), "Customer cancellation audit details are incorrect.");
    assert((await OrderCancellationHistory.findOne({ orderId: customerOrder._id }).lean())?.cashReturnStatusAtCancellation === "NOT_REQUIRED", "Unpaid cancellation recorded an incorrect cash-return state.");
    assert((await Order.findById(customerOrder.id).lean())?.status === "CANCELLED", "Customer cancellation did not update the order.");
    assert(await PaymentHistory.countDocuments({ orderId: customerOrder._id, eventType: { $in: [PAYMENT_EVENT_TYPE.COD_COLLECTION_CONFIRMED, PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED] } }) === 0, "Unpaid cancellation created a cash collection event.");
    assert((await listAdminPayments({})).summary.totalCodOutstanding === beforeOutstanding, "Cancelled unpaid COD was counted as outstanding.");
    const duplicateCancel = await apiPost(customerCancelPath, customer.id, { reason: "Customer changed their mind" });
    assert(duplicateCancel.status === 409, "Duplicate cancellation was accepted.");
    const customerHistoryResponse = await fetch(`${baseUrl}/api/orders/${customerOrder.id}/cancellation`, { headers: headers(customer.id) });
    assert(customerHistoryResponse.status === 200, "Customer could not read their own cancellation record.");
    const customerHistory = await responseJson<{ data: Record<string, unknown> }>(customerHistoryResponse);
    assert(customerHistory.data.actorRole === "CUSTOMER", "Customer cancellation history returned the wrong actor.");
    assert(!("actorId" in customerHistory.data) && !("assignedRiderId" in customerHistory.data), "Customer cancellation history exposed internal actor or rider identifiers.");
    const hiddenHistory = await fetch(`${baseUrl}/api/orders/${customerOrder.id}/cancellation`, { headers: headers(otherCustomer.id) });
    assert(hiddenHistory.status === 404, "Another customer read private cancellation history.");
    await expectReject(
      OrderCancellationHistory.updateOne({ orderId: customerOrder._id }, { $set: { reason: "tampered" } }),
      "Cancellation history could be modified."
    );
    await expectReject(
      OrderCancellationHistory.deleteOne({ orderId: customerOrder._id }),
      "Cancellation history could be deleted."
    );

    const acceptedOrder = await makeOrder({ status: "ACCEPTED" });
    const acceptedCustomerAttempt = await apiPost(`/api/orders/${acceptedOrder.id}/cancel`, customer.id, { reason: "Too late to cancel now" });
    assert(acceptedCustomerAttempt.status === 409, "Customer cancelled after restaurant acceptance.");
    const deliveredOrder = await makeOrder({ status: "DELIVERED", type: "DELIVERY" });
    const deliveredAttempt = await apiPost(`/api/orders/${deliveredOrder.id}/cancel`, customer.id, { reason: "Cancel delivered order" });
    assert(deliveredAttempt.status === 409, "Delivered order cancellation was accepted.");

    const ownerOrder = await makeOrder({ status: "PREPARING" });
    const ownerCancelPath = `/api/restaurant-owner/orders/${ownerOrder.id}/cancel`;
    const ownerCancelled = await apiPost(ownerCancelPath, owner.id, { reason: "Restaurant ingredient unavailable" });
    assert(ownerCancelled.status === 200, "Verified restaurant owner could not cancel an eligible owned order.");
    const ownerRecord = await OrderCancellationHistory.findOne({ orderId: ownerOrder._id }).lean();
    assert(ownerRecord?.actorRole === "RESTAURANT_OWNER" && ownerRecord.restaurantId.toString() === restaurant.id, "Restaurant cancellation did not preserve owner and restaurant audit data.");
    const crossRestaurantOrder = await makeOrder({ restaurantId: otherRestaurant._id });
    const crossRestaurantAttempt = await apiPost(`/api/restaurant-owner/orders/${crossRestaurantOrder.id}/cancel`, owner.id, { reason: "Attempt cross restaurant" });
    assert(crossRestaurantAttempt.status === 404, "Owner cancelled a different restaurant's order.");
    const readyPickup = await makeOrder({ type: "PICKUP", status: "READY" });
    const ownerReadyPickup = await apiPost(`/api/restaurant-owner/orders/${readyPickup.id}/cancel`, owner.id, { reason: "Pickup already ready" });
    assert(ownerReadyPickup.status === 409, "Restaurant owner cancelled a pickup order after it was READY.");

    const pendingAssignmentOrder = await makeOrder({ type: "DELIVERY", status: "READY" });
    const pendingDelivery = await Delivery.create({ orderId: pendingAssignmentOrder._id, restaurantId: restaurant._id, customerId: customer._id });
    const offer = await initiateAssignment(pendingDelivery.id);
    assert(offer.assignmentStatus === ASSIGNMENT_STATUS.OFFERED && offer.riderId, "Test delivery did not receive a rider offer.");
    assert((await RiderProfile.findById(rider.id).lean())?.availabilityStatus === "BUSY", "Offered rider was not marked BUSY.");
    const offeredAttempt = await AssignmentHistory.findById(offer.assignmentId).lean();
    assert(offeredAttempt?.status === ASSIGNMENT_STATUS.OFFERED, "Offer history was not created.");
    const ownerCancelledDelivery = await apiPost(`/api/restaurant-owner/orders/${pendingAssignmentOrder.id}/cancel`, owner.id, { reason: "Restaurant cannot fulfill order" });
    assert(ownerCancelledDelivery.status === 200, "Owner could not cancel an offered delivery before rider pickup.");
    const cancelledDelivery = await Delivery.findById(pendingDelivery.id).lean();
    assert(cancelledDelivery?.isActive === false && cancelledDelivery.deliveryStatus === DELIVERY_STATUS.CANCELLED && cancelledDelivery.assignmentStatus === ASSIGNMENT_STATUS.CANCELLED && !cancelledDelivery.assignedRiderId, "Cancellation did not close the active delivery and clear its rider.");
    const cancelledOffer = await AssignmentHistory.findById(offer.assignmentId).lean();
    assert(cancelledOffer?.status === ASSIGNMENT_STATUS.CANCELLED && Boolean(cancelledOffer.cancelledAt), "Pending rider offer was not invalidated in assignment history.");
    assert((await RiderProfile.findById(rider.id).lean())?.availabilityStatus === "ONLINE", "Cancellation did not release rider capacity.");
    await expectReject(acceptAssignment(riderUser.id, offer.assignmentId!), "Rider accepted an invalidated offer.");
    await expectReject(initiateAssignment(pendingDelivery.id), "Cancelled order was assigned again.");
    await expectReject(pickupDelivery(riderUser.id, pendingDelivery.id), "Rider executed a cancelled delivery.");

    const acceptedDeliveryOrder = await makeOrder({ type: "DELIVERY", status: "READY" });
    const acceptedDelivery = await Delivery.create({ orderId: acceptedDeliveryOrder._id, restaurantId: restaurant._id, customerId: customer._id });
    const acceptedOffer = await initiateAssignment(acceptedDelivery.id);
    await acceptAssignment(riderUser.id, acceptedOffer.assignmentId!);
    assert((await RiderProfile.findById(rider.id).lean())?.availabilityStatus === "BUSY", "Accepted rider was not marked BUSY.");
    await Delivery.updateOne(
      { _id: acceptedDelivery._id },
      {
        $set: {
          riderLocationSharingEnabled: true,
          riderLocationConsentAt: new Date(),
          riderLocation: { type: "Point", coordinates: [-73.986, 40.7485], updatedAt: new Date() }
        }
      }
    );
    const acceptedCancel = await apiPost(`/api/restaurant-owner/orders/${acceptedDeliveryOrder.id}/cancel`, owner.id, { reason: "Restaurant closing early" });
    assert(acceptedCancel.status === 200, "Owner could not cancel an accepted but not picked-up delivery.");
    const cancelledAcceptedDelivery = await Delivery.findById(acceptedDelivery.id).select("+riderLocation").lean();
    assert(
      cancelledAcceptedDelivery?.isActive === false
      && !cancelledAcceptedDelivery.riderLocation
      && cancelledAcceptedDelivery.riderLocationSharingEnabled === false
      && cancelledAcceptedDelivery.riderLocationConsentAt === null,
      "Cancelling an accepted delivery did not clear its order-scoped rider location and consent."
    );
    assert((await AssignmentHistory.findById(acceptedOffer.assignmentId).lean())?.status === ASSIGNMENT_STATUS.CANCELLED, "Accepted assignment was not marked cancelled.");
    assert((await RiderProfile.findById(rider.id).lean())?.availabilityStatus === "ONLINE", "Accepted rider capacity was not released.");
    await expectReject(pickupDelivery(riderUser.id, acceptedDelivery.id), "Rider picked up a cancelled accepted delivery.");

    const acceptanceRaceOrder = await makeOrder({ type: "DELIVERY", status: "READY" });
    const acceptanceRaceDelivery = await Delivery.create({ orderId: acceptanceRaceOrder._id, restaurantId: restaurant._id, customerId: customer._id });
    const acceptanceRaceOffer = await initiateAssignment(acceptanceRaceDelivery.id);
    const [acceptanceRace, cancellationRace] = await Promise.allSettled([
      acceptAssignment(riderUser.id, acceptanceRaceOffer.assignmentId!),
      cancelOrder(owner.id, "RESTAURANT_OWNER", acceptanceRaceOrder.id, { reason: "Restaurant closed during assignment" })
    ]);
    assert(cancellationRace.status === "fulfilled", "Cancellation lost a race with rider acceptance.");
    assert((await Order.findById(acceptanceRaceOrder.id).lean())?.status === "CANCELLED", "Rider acceptance race left the order active.");
    assert((await Delivery.findById(acceptanceRaceDelivery.id).lean())?.isActive === false, "Rider acceptance race left an active delivery.");
    assert((await AssignmentHistory.findById(acceptanceRaceOffer.assignmentId).lean())?.status === ASSIGNMENT_STATUS.CANCELLED, "Rider acceptance race left an actionable assignment.");
    assert((await RiderProfile.findById(rider.id).lean())?.availabilityStatus === "ONLINE", "Rider acceptance race leaked rider capacity.");
    void acceptanceRace;

    const pickedUpOrder = await makeOrder({ type: "DELIVERY", status: "READY" });
    const pickedUpDelivery = await Delivery.create({
      orderId: pickedUpOrder._id,
      restaurantId: restaurant._id,
      customerId: customer._id,
      assignedRiderId: rider._id,
      deliveryStatus: DELIVERY_STATUS.OUT_FOR_DELIVERY,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      pickedUpAt: new Date(),
      startedAt: new Date()
    });
    const postPickupCancel = await apiPost(`/api/admin/orders/${pickedUpOrder.id}/cancel`, admin.id, { reason: "Attempt after pickup" });
    assert(postPickupCancel.status === 409 && (await Order.findById(pickedUpOrder.id).lean())?.status === "READY", "Admin cancelled a delivery after rider pickup.");
    const failed = await failDelivery(riderUser.id, pickedUpDelivery.id, "The delivery could not safely be completed.");
    assert(failed.deliveryStatus === DELIVERY_STATUS.FAILED, "Rider failure workflow was not available after pickup.");

    const pickupCashOrder = await makeOrder({ type: "PICKUP", status: "READY", subtotal: 2400 });
    await PaymentHistory.create({
      orderId: pickupCashOrder._id,
      restaurantId: restaurant._id,
      orderReference: pickupCashOrder.id.slice(-8).toUpperCase(),
      amount: 2400,
      currency: "USD",
      paymentMethod: PAYMENT_METHOD.COD,
      eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED,
      previousStatus: PAYMENT_STATUS.UNPAID,
      newStatus: PAYMENT_STATUS.PAID,
      occurredAt: new Date(),
      actorId: owner._id,
      actorRole: "RESTAURANT_OWNER",
      idempotencyKey: `cancel-pickup-collection-${pickupCashOrder.id}`
    });
    await Order.updateOne({ _id: pickupCashOrder._id }, { $set: { paymentStatus: PAYMENT_STATUS.PAID } });
    const adminOrderPath = `/api/admin/orders/${pickupCashOrder.id}/cancel`;
    const missingAttestation = await apiPost(adminOrderPath, admin.id, { reason: "Support handled issue" });
    assert(missingAttestation.status === 400, "Admin cancelled a READY pickup without handoff confirmation.");
    const unauthorizedAdminAction = await apiPost(adminOrderPath, customer.id, { reason: "Customer admin access" });
    assert(unauthorizedAdminAction.status === 403, "Customer accessed Super Admin cancellation.");
    const adminCancelled = await apiPost(adminOrderPath, admin.id, { reason: "Support confirmed order not collected", confirmNotHandedOff: true });
    assert(adminCancelled.status === 200, "Super Admin could not exceptionally cancel a READY pickup with explicit handoff attestation.");
    const adminCancellation = await OrderCancellationHistory.findOne({ orderId: pickupCashOrder._id }).lean();
    assert(adminCancellation?.actorRole === "SUPER_ADMIN" && adminCancellation.confirmNotHandedOff && adminCancellation.paymentStatusAtCancellation === PAYMENT_STATUS.PAID && adminCancellation.cashReturnStatusAtCancellation === "RETURN_DUE", "Super Admin cancellation audit omitted its attestation, payment state, or cash-return state.");
    assert((await Order.findById(pickupCashOrder.id).lean())?.paymentStatus === PAYMENT_STATUS.PAID, "Cancellation automatically marked a collected payment refunded.");
    assert(await AdminAuditLog.countDocuments({ action: "ORDER_CANCEL", entityId: pickupCashOrder.id }) === 1, "Super Admin cancellation was not written to the admin audit log.");

    const collectionRaceOrder = await makeOrder({ type: "PICKUP", status: "READY", subtotal: 1800 });
    const [collectionRace, pickupCancellationRace] = await Promise.allSettled([
      confirmPickupCashCollection(owner.id, collectionRaceOrder.id, { collectedAmount: 1800 }),
      cancelOrder(admin.id, "SUPER_ADMIN", collectionRaceOrder.id, {
        reason: "Admin resolved concurrent pickup cancellation",
        confirmNotHandedOff: true
      })
    ]);
    if (pickupCancellationRace.status === "rejected") {
      await cancelOrder(admin.id, "SUPER_ADMIN", collectionRaceOrder.id, {
        reason: "Admin resolved concurrent pickup cancellation",
        confirmNotHandedOff: true
      });
    }
    assert((await Order.findById(collectionRaceOrder.id).lean())?.status === "CANCELLED", "Pickup payment race left the order active.");
    const raceCollectionExists = await PaymentHistory.exists({
      orderId: collectionRaceOrder._id,
      eventType: PAYMENT_EVENT_TYPE.PICKUP_CASH_COLLECTION_CONFIRMED
    });
    assert((collectionRace.status === "fulfilled") === Boolean(raceCollectionExists), "Pickup collection race returned inconsistent payment results.");
    const collectionRaceCancellation = await OrderCancellationHistory.findOne({ orderId: collectionRaceOrder._id }).lean();
    assert(
      collectionRaceCancellation?.cashReturnStatusAtCancellation === (raceCollectionExists ? "RETURN_DUE" : "NOT_REQUIRED"),
      "Cancellation snapshot did not serialize correctly with pickup cash collection."
    );

    const missingReturnConfirmation = await apiPost(`/api/admin/payments/${pickupCashOrder.id}/cash-return`, admin.id, {
      returnedAmount: 2400, reason: "Return to customer", confirmReturned: false
    });
    assert(missingReturnConfirmation.status === 400, "Cash return was recorded without explicit actual-return confirmation.");
    const amountMismatch = await apiPost(`/api/admin/payments/${pickupCashOrder.id}/cash-return`, admin.id, {
      returnedAmount: 2399, reason: "Return to customer", confirmReturned: true
    });
    assert(amountMismatch.status === 400, "A partial or mismatched cash return was accepted.");
    const unauthorizedReturn = await apiPost(`/api/admin/payments/${pickupCashOrder.id}/cash-return`, owner.id, {
      returnedAmount: 2400, reason: "Owner return attempt", confirmReturned: true
    });
    assert(unauthorizedReturn.status === 403, "Restaurant owner recorded an unauthorized cash return.");
    const cashReturn = await apiPost(`/api/admin/payments/${pickupCashOrder.id}/cash-return`, admin.id, {
      returnedAmount: 2400, reason: "Full amount physically returned", confirmReturned: true
    });
    assert(cashReturn.status === 200, "Super Admin could not record a confirmed full cash return.");
    const returnedData = await responseJson<{ data: { paymentStatus: string; returnedAmount: number; cashReturnStatus: string } }>(cashReturn);
    assert(returnedData.data.paymentStatus === PAYMENT_STATUS.REFUNDED && returnedData.data.returnedAmount === 2400 && returnedData.data.cashReturnStatus === "RETURNED", "Cash return response did not confirm the exact returned amount.");
    const duplicateReturn = await apiPost(`/api/admin/payments/${pickupCashOrder.id}/cash-return`, admin.id, {
      returnedAmount: 2400, reason: "Retry after response loss", confirmReturned: true
    });
    assert(duplicateReturn.status === 200, "Idempotent cash return retry failed.");
    assert(await PaymentHistory.countDocuments({ orderId: pickupCashOrder._id, eventType: PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED }) === 1, "Duplicate cash return created another ledger event.");
    assert((await Order.findById(pickupCashOrder.id).lean())?.paymentStatus === PAYMENT_STATUS.REFUNDED, "Cash return did not update payment status.");
    const customerPayment = await getCustomerPaymentDetails(customer.id, pickupCashOrder.id);
    assert(customerPayment.paymentStatus === PAYMENT_STATUS.REFUNDED && customerPayment.cashReturnStatus === "RETURNED" && customerPayment.cashReturnedAt, "Customer payment view did not report ledger-confirmed cash return.");
    await expectReject(
      PaymentHistory.updateOne({ orderId: pickupCashOrder._id, eventType: PAYMENT_EVENT_TYPE.CASH_RETURN_CONFIRMED }, { $set: { reason: "altered" } }),
      "Cash return ledger event could be modified."
    );

    const unverifiedPaidOrder = await makeOrder({ type: "PICKUP", status: "READY", paymentStatus: PAYMENT_STATUS.PAID });
    const unverifiedCancelled = await apiPost(`/api/admin/orders/${unverifiedPaidOrder.id}/cancel`, admin.id, { reason: "Historical order cleanup", confirmNotHandedOff: true });
    assert(unverifiedCancelled.status === 200, "Super Admin could not cancel an unverified paid historical pickup.");
    assert((await OrderCancellationHistory.findOne({ orderId: unverifiedPaidOrder._id }).lean())?.cashReturnStatusAtCancellation === "UNVERIFIED", "Unverified historic payment was recorded as a return due.");
    await expectReject(
      confirmCashReturn(admin.id, unverifiedPaidOrder.id, { returnedAmount: 1250, reason: "No audit record", confirmReturned: true }),
      "Unverified historical payment was treated as collectible cash."
    );

    const adminList = await fetch(`${baseUrl}/api/admin/orders?search=${pickupCashOrder.id.slice(-8)}`, { headers: headers(admin.id) });
    assert(adminList.status === 200, "Super Admin order search endpoint failed.");
    const adminListBody = await responseJson<{ orders: Array<{ id: string; status: string }> }>(adminList);
    assert(adminListBody.orders.some((item) => item.id === pickupCashOrder.id && item.status === "CANCELLED"), "Admin search did not return the cancelled order.");
    const adminDetails = await fetch(`${baseUrl}/api/admin/orders/${pickupCashOrder.id}`, { headers: headers(admin.id) });
    assert(adminDetails.status === 200, "Super Admin order details endpoint failed.");
    const adminDetailsBody = await responseJson<{ data: { cancellation: { actorRole: string }; payment: { cashReturnStatus: string } } }>(adminDetails);
    assert(adminDetailsBody.data.cancellation.actorRole === "SUPER_ADMIN" && adminDetailsBody.data.payment.cashReturnStatus === "RETURNED", "Admin order details omitted cancellation or return audit data.");

    const paidStripeOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "PLACED",
      items: [{ itemName: "Paid cancellation meal", unitPrice: 1250, quantity: 1 }],
      subtotal: 1250,
      paymentMethod: PAYMENT_METHOD.STRIPE,
      paymentStatus: PAYMENT_STATUS.PAID,
      stripePaymentIntentId: `pi_test_cancel_${suffix}`
    });
    const previousStripeSecret = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    try {
      await expectReject(
        cancelOrder(customer.id, "CUSTOMER", paidStripeOrder.id, { reason: "Cancel paid online order" }),
        "A paid online order was cancelled without a configured refund provider."
      );
    } finally {
      if (previousStripeSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previousStripeSecret;
    }
    assert((await Order.findById(paidStripeOrder._id).lean())?.status === "PLACED", "Paid online order cancellation completed without starting a Stripe refund.");
    assert(!(await OrderCancellationHistory.exists({ orderId: paidStripeOrder._id })), "Paid online cancellation history was recorded before its Stripe refund could start.");
    assert(!(await Order.findById(paidStripeOrder._id).select("+cancellationLock").lean())?.cancellationLock, "Failed Stripe cancellation left an order cancellation lock.");

    const ownershipOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "PLACED",
      items: [{ itemName: "Lock ownership meal", unitPrice: 500, quantity: 1 }],
      subtotal: 500,
      paymentMethod: PAYMENT_METHOD.COD,
      paymentStatus: PAYMENT_STATUS.UNPAID
    });
    const ownershipRequestedAt = new Date();
    await Order.updateOne(
      { _id: ownershipOrder._id },
      {
        $set: {
          cancellationLock: {
            actorId: customer._id,
            actorRole: "CUSTOMER",
            reason: "Ownership-protected cancellation",
            requestedAt: ownershipRequestedAt,
            previousOrderStatus: "PLACED",
            restaurantId: restaurant._id,
            paymentMethod: PAYMENT_METHOD.COD,
            confirmNotHandedOff: false
          }
        }
      }
    );
    const wrongOwnerReleased = await releaseCancellationLockForRequest(ownershipOrder.id, {
      actorId: otherCustomer._id,
      actorRole: "CUSTOMER",
      reason: "Ownership-protected cancellation",
      requestedAt: ownershipRequestedAt,
      confirmNotHandedOff: false
    });
    assert(wrongOwnerReleased === false, "Cancellation lock cleanup released a lock belonging to another actor.");
    assert(Boolean((await Order.findById(ownershipOrder.id).select("+cancellationLock").lean())?.cancellationLock), "Wrong-owner cleanup removed the cancellation lock.");
    await Order.updateOne({ _id: ownershipOrder._id }, { $unset: { cancellationLock: "" } });

    const missingRefundReferenceOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "PLACED",
      items: [{ itemName: "Missing refund reference meal", unitPrice: 1500, quantity: 1 }],
      subtotal: 1500,
      paymentMethod: PAYMENT_METHOD.STRIPE,
      paymentStatus: PAYMENT_STATUS.PAID
    });
    process.env.STRIPE_SECRET_KEY = "sk_test_cancellation_lock_cleanup";
    try {
      await expectReject(
        cancelOrder(customer.id, "CUSTOMER", missingRefundReferenceOrder.id, { reason: "Cancel missing Stripe reference" }),
        "A paid Stripe order with no refund reference unexpectedly cancelled."
      );
    } finally {
      if (previousStripeSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previousStripeSecret;
    }
    const missingReferenceState = await Order.findById(missingRefundReferenceOrder.id).select("+cancellationLock").lean();
    assert(missingReferenceState?.status === "PLACED", "Unexpected Stripe refund-reference failure cancelled the order.");
    assert(!missingReferenceState?.cancellationLock, "Unexpected Stripe refund-reference failure left a cancellation lock.");

    console.log("Order cancellation integration checks passed: customer ownership and policy, restaurant scope, admin exception/audit, offer invalidation, capacity release, pickup restrictions, COD return confirmation, duplicate protection, and online-refund fail-closed behavior.");
  } finally {
    if (server?.listening) await new Promise<void>((resolve) => server!.close(() => resolve()));
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Order cancellation integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

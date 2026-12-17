import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS, canTransitionDelivery } from "../constants/deliveryStatus";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { Delivery } from "../models/Delivery";
import { DeliveryHistory } from "../models/DeliveryHistory";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { completeDelivery, failDelivery, getCurrentRiderDelivery, pickupDelivery, startDelivery } from "../services/deliveryExecutionService";
import { getCustomerOrderTracking } from "../services/customerTrackingService";
import { removeCustomerDeliveryLocation } from "../services/customerDeliveryLocationService";
import { setRiderDeliveryLocationConsent, updateRiderDeliveryLocation } from "../services/riderLocationService";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(operation: Promise<unknown>, message: string): Promise<void> {
  try {
    await operation;
  } catch {
    return;
  }
  throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Delivery execution tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  const dbName = `food_delivery_execution_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([Delivery.init(), DeliveryHistory.init(), AssignmentHistory.init(), CustomerDeliveryLocation.init()]);
    const suffix = randomBytes(5).toString("hex");
    const customer = await User.create({ name: "Execution Customer", email: `execution-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const customerTwo = await User.create({ name: "Other Customer", email: `execution-other-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const owner = await User.create({ name: "Execution Owner", email: `execution-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true });
    const riderUser = await User.create({ name: "Execution Rider", email: `execution-rider-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true });
    const otherRiderUser = await User.create({ name: "Other Execution Rider", email: `execution-rider-two-${suffix}@example.test`, role: "RIDER", status: "ACTIVE", emailVerified: true });
    const restaurant = await Restaurant.create({ ownerId: owner._id, name: "Execution Kitchen", address: "20 Pickup Road", status: "ACTIVE" });

    const document = (kind: "PROFILE_PHOTO" | "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION") => ({
      documentId: randomBytes(16).toString("hex"), kind, storagePath: `private/${randomBytes(8).toString("hex")}`,
      originalName: "verified.png", mimeType: "image/png", size: 12, uploadedAt: new Date()
    });
    const rider = await RiderProfile.create({
      userId: riderUser._id, name: riderUser.name, email: riderUser.email, phone: "+15550008888",
      status: "APPROVED", availabilityStatus: "BUSY",
      profilePhoto: document("PROFILE_PHOTO"), cnicFront: document("CNIC_FRONT"), cnicBack: document("CNIC_BACK"),
      drivingLicenseImage: document("LICENSE"), vehicleRegistrationDocument: document("VEHICLE_REGISTRATION"),
      licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    });
    const otherRider = await RiderProfile.create({
      userId: otherRiderUser._id, name: otherRiderUser.name, email: otherRiderUser.email, phone: "+15550009999",
      status: "APPROVED", availabilityStatus: "ONLINE",
      profilePhoto: document("PROFILE_PHOTO"), cnicFront: document("CNIC_FRONT"), cnicBack: document("CNIC_BACK"),
      drivingLicenseImage: document("LICENSE"), vehicleRegistrationDocument: document("VEHICLE_REGISTRATION"),
      licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    });

    const order = await Order.create({
      customerId: customer._id, restaurantId: restaurant._id, type: "DELIVERY",
      items: [{ itemName: "Execution meal", unitPrice: 100, quantity: 1 }],
      subtotal: 100, deliveryFee: 0, paymentMethod: "STRIPE", paymentStatus: "PENDING"
    });
    const delivery = await Delivery.create({
      orderId: order._id, restaurantId: restaurant._id, customerId: customer._id,
      assignedRiderId: rider._id,
      deliveryStatus: DELIVERY_STATUS.ACCEPTED,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      acceptedAt: new Date()
    });
    await setRiderDeliveryLocationConsent(riderUser.id, delivery.id, true);
    await expectReject(
      setRiderDeliveryLocationConsent(otherRiderUser.id, delivery.id, true),
      "A different rider consented to another rider's delivery location."
    );
    await expectReject(updateRiderDeliveryLocation(riderUser.id, delivery.id, { latitude: 91, longitude: 0 }), "Out-of-range rider location was accepted.");
    const firstLocationUpdate = await updateRiderDeliveryLocation(riderUser.id, delivery.id, { latitude: 40.7128, longitude: -74.006 });
    const throttledLocationUpdate = await updateRiderDeliveryLocation(riderUser.id, delivery.id, { latitude: 41, longitude: -75 });
    assert(firstLocationUpdate.updatedAt.getTime() === throttledLocationUpdate.updatedAt.getTime(), "Rider location updates were not throttled.");
    await CustomerDeliveryLocation.create({
      orderId: order._id,
      customerId: customer._id,
      location: { type: "Point", coordinates: [-73.9857, 40.7484] },
      consentedAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    });
    await RiderProfile.updateOne({ _id: rider._id }, {
      $set: {
        currentLocation: { type: "Point", coordinates: [-122.4194, 37.7749], updatedAt: new Date() },
        availabilityLocationSharingEnabled: true,
        availabilityLocationConsentAt: new Date(),
        availabilityLocation: { type: "Point", coordinates: [-87.6298, 41.8781], updatedAt: new Date() }
      }
    });
    const liveTracking = await getCustomerOrderTracking(customer.id, order.id);
    assert(
      liveTracking.riderLocation?.latitude === 40.7128
        && liveTracking.riderLocation.longitude === -74.006
        && liveTracking.deliveryLocation?.longitude === -73.9857,
      "Customer tracking fell back to the rider's legacy or availability location instead of the matching delivery location."
    );
    await Delivery.updateOne({ _id: delivery._id }, { $unset: { riderLocation: "" } });
    const trackingWithoutDeliveryLocation = await getCustomerOrderTracking(customer.id, order.id);
    assert(
      trackingWithoutDeliveryLocation.riderLocation === null,
      "Customer tracking fell back to legacy or availability coordinates when the delivery location was absent."
    );
    await Delivery.updateOne(
      { _id: delivery._id },
      { $set: { riderLocation: { type: "Point", coordinates: [-74.006, 40.7128], updatedAt: new Date() } } }
    );
    const parallelOrder = await Order.create({
      customerId: customerTwo._id, restaurantId: restaurant._id, type: "DELIVERY",
      items: [{ itemName: "Parallel execution meal", unitPrice: 100, quantity: 1 }],
      subtotal: 100, deliveryFee: 0, paymentMethod: "STRIPE", paymentStatus: "PENDING"
    });
    await RiderProfile.updateOne({ _id: otherRider._id }, { $set: { availabilityStatus: "BUSY" } });
    const parallelDelivery = await Delivery.create({
      orderId: parallelOrder._id,
      restaurantId: restaurant._id,
      customerId: customerTwo._id,
      assignedRiderId: otherRider._id,
      deliveryStatus: DELIVERY_STATUS.ACCEPTED,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      acceptedAt: new Date()
    });
    await setRiderDeliveryLocationConsent(otherRiderUser.id, parallelDelivery.id, true);
    await updateRiderDeliveryLocation(otherRiderUser.id, parallelDelivery.id, { latitude: 34.0522, longitude: -118.2437 });
    const parallelTracking = await getCustomerOrderTracking(customerTwo.id, parallelOrder.id);
    assert(parallelTracking.riderLocation?.latitude === 34.0522, "Second active customer's tracking did not use its own assigned rider location.");
    assert((await getCustomerOrderTracking(customer.id, order.id)).riderLocation?.latitude === 40.7128, "Parallel order update leaked into the first customer's tracking.");
    await expectReject(
      getCustomerOrderTracking(customer.id, parallelOrder.id),
      "First customer accessed another customer's active order location."
    );
    await Delivery.deleteOne({ _id: parallelDelivery._id });
    await Order.deleteOne({ _id: parallelOrder._id });
    await RiderProfile.updateOne({ _id: otherRider._id }, { $set: { availabilityStatus: "ONLINE" }, $unset: { availabilityLocation: "" } });
    await expectReject(
      removeCustomerDeliveryLocation(customerTwo.id, order.id),
      "Another customer removed a customer's shared delivery location."
    );

    assert(canTransitionDelivery(DELIVERY_STATUS.ACCEPTED, DELIVERY_STATUS.PICKED_UP), "Accepted-to-picked-up transition was rejected.");
    assert(canTransitionDelivery(DELIVERY_STATUS.PICKED_UP, DELIVERY_STATUS.OUT_FOR_DELIVERY), "Picked-up-to-out transition was rejected.");
    assert(canTransitionDelivery(DELIVERY_STATUS.OUT_FOR_DELIVERY, DELIVERY_STATUS.DELIVERED), "Out-to-delivered transition was rejected.");
    assert(!canTransitionDelivery(DELIVERY_STATUS.ACCEPTED, DELIVERY_STATUS.DELIVERED), "Invalid accepted-to-delivered transition was allowed.");

    await expectReject(
      pickupDelivery(otherRiderUser.id, delivery.id),
      "Different rider picked up another rider's delivery."
    );
    await expectReject(
      pickupDelivery(riderUser.id, new mongoose.Types.ObjectId().toString()),
      "Invalid delivery ID was accepted."
    );
    const picked = await pickupDelivery(riderUser.id, delivery.id);
    assert(picked.deliveryStatus === DELIVERY_STATUS.PICKED_UP && picked.pickedUpAt instanceof Date, "Pickup transition did not persist.");
    const pickedRecord = await Delivery.findById(delivery.id).lean();
    const pickupHistory = await DeliveryHistory.findOne({ deliveryId: delivery._id, newStatus: DELIVERY_STATUS.PICKED_UP }).lean();
    assert(pickedRecord?.pickedUpAt && pickupHistory?.at &&
      pickedRecord.pickedUpAt.toISOString() === pickupHistory.at.toISOString(), "Pickup field and delivery history did not share the actual transition timestamp.");
    await expectReject(pickupDelivery(riderUser.id, delivery.id), "Duplicate pickup transition was allowed.");

    const started = await startDelivery(riderUser.id, delivery.id);
    assert(started.deliveryStatus === DELIVERY_STATUS.OUT_FOR_DELIVERY && started.startedAt instanceof Date, "Start transition did not persist.");
    await expectReject(startDelivery(riderUser.id, delivery.id), "Duplicate start transition was allowed.");

    const completed = await completeDelivery(riderUser.id, delivery.id);
    assert(completed.deliveryStatus === DELIVERY_STATUS.DELIVERED && completed.deliveredAt instanceof Date, "Completion transition did not persist.");
    await expectReject(completeDelivery(riderUser.id, delivery.id), "Duplicate completion transition was allowed.");
    const terminal = await Delivery.findById(delivery.id).lean();
    assert(terminal?.isActive === false, "Completed delivery remained active.");
    assert((await Order.findById(order.id).lean())?.status === "DELIVERED", "Order status was not synchronized with delivery completion.");
    assert((await Order.findById(order.id).lean())?.paymentStatus === "PENDING", "Delivery completion falsely marked an unprocessed legacy online payment as paid.");
    assert((await RiderProfile.findById(rider.id).lean())?.availabilityStatus === "ONLINE", "Rider capacity was not released after completion.");
    assert(!(await CustomerDeliveryLocation.exists({ orderId: order._id })), "Customer delivery coordinates remained after delivery completion.");
    const clearedDelivery = await Delivery.findById(delivery.id).select("+riderLocation").lean();
    assert(!clearedDelivery?.riderLocation && clearedDelivery?.riderLocationSharingEnabled === false, "Order-scoped rider coordinates or consent remained after delivery completion.");
    assert(!(await RiderProfile.findById(rider.id).select("+availabilityLocation").lean())?.availabilityLocation, "Availability coordinates remained after delivery completion.");
    assert(await DeliveryHistory.countDocuments({ deliveryId: delivery._id }) >= 3, "Delivery transition history was not persisted.");

    const secondOrder = await Order.create({
      customerId: customerTwo._id, restaurantId: restaurant._id, type: "DELIVERY",
      items: [{ itemName: "Other execution meal", unitPrice: 100, quantity: 1 }],
      subtotal: 100, deliveryFee: 0, paymentMethod: "COD"
    });
    await RiderProfile.updateOne({ _id: otherRider._id }, { $set: { availabilityStatus: "BUSY" } });
    const failedDelivery = await Delivery.create({
      orderId: secondOrder._id, restaurantId: restaurant._id, customerId: customerTwo._id,
      assignedRiderId: otherRider._id,
      deliveryStatus: DELIVERY_STATUS.ACCEPTED,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      acceptedAt: new Date()
    });
    await setRiderDeliveryLocationConsent(otherRiderUser.id, failedDelivery.id, true);
    await updateRiderDeliveryLocation(otherRiderUser.id, failedDelivery.id, { latitude: 34.0522, longitude: -118.2437 });
    await CustomerDeliveryLocation.create({
      orderId: secondOrder._id,
      customerId: customerTwo._id,
      location: { type: "Point", coordinates: [-73.9857, 40.7484] },
      consentedAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    });
    await expectReject(failDelivery(riderUser.id, failedDelivery.id, "Wrong rider failure"), "Different rider reported failure.");
    await expectReject(failDelivery(otherRiderUser.id, failedDelivery.id, "bad"), "Short failure reason was accepted.");
    const failed = await failDelivery(otherRiderUser.id, failedDelivery.id, "The rider could not safely complete the route.");
    assert(failed.deliveryStatus === DELIVERY_STATUS.FAILED && failed.failureReason, "Failure state was not persisted.");
    assert((await Order.findById(secondOrder.id).lean())?.paymentStatus === "PENDING", "Failed delivery incorrectly changed the COD payment state.");
    assert((await Delivery.findById(failedDelivery.id).lean())?.isActive === false, "Failed delivery remained active.");
    assert(!(await CustomerDeliveryLocation.exists({ orderId: secondOrder._id })), "Customer delivery coordinates remained after delivery failure.");
    assert(!(await Delivery.findById(failedDelivery.id).select("+riderLocation").lean())?.riderLocation, "Failed delivery retained its order-scoped rider location.");
    assert(await DeliveryHistory.countDocuments({ deliveryId: failedDelivery._id, newStatus: DELIVERY_STATUS.FAILED }) === 1, "Failure history was duplicated or missing.");

    const tracking = await getCustomerOrderTracking(customer.id, order.id);
    assert(tracking.orderReference === order.id.toString().slice(-8).toUpperCase(), "Customer tracking did not use the owned order.");
    assert(tracking.deliveryAddress === null, "Missing address was fabricated.");
    await expectReject(
      getCustomerOrderTracking(customerTwo.id, order.id),
      "Customer accessed another customer's order."
    );

    const otherTracking = await getCustomerOrderTracking(customerTwo.id, secondOrder.id);
    assert(otherTracking.deliveryStatus === DELIVERY_STATUS.FAILED, "Customer tracking did not expose the real failed state.");

    const suspendedRiderUser = await User.create({
      name: "Suspended Execution Rider",
      email: `execution-suspended-rider-${suffix}@example.test`,
      role: "RIDER",
      status: "ACTIVE",
      emailVerified: true
    });
    const suspendedRider = await RiderProfile.create({
      userId: suspendedRiderUser._id,
      name: suspendedRiderUser.name,
      email: suspendedRiderUser.email,
      phone: "+15550006666",
      status: "APPROVED",
      availabilityStatus: "BUSY",
      profilePhoto: document("PROFILE_PHOTO"),
      cnicFront: document("CNIC_FRONT"),
      cnicBack: document("CNIC_BACK"),
      drivingLicenseImage: document("LICENSE"),
      vehicleRegistrationDocument: document("VEHICLE_REGISTRATION"),
      licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    });
    const suspendedOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "DELIVERY",
      items: [{ itemName: "Suspension security meal", unitPrice: 100, quantity: 1 }],
      subtotal: 100,
      deliveryFee: 0,
      paymentMethod: "STRIPE",
      paymentStatus: "PENDING"
    });
    const suspendedDelivery = await Delivery.create({
      orderId: suspendedOrder._id,
      restaurantId: restaurant._id,
      customerId: customer._id,
      assignedRiderId: suspendedRider._id,
      deliveryStatus: DELIVERY_STATUS.ACCEPTED,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      deliveryAddressSnapshot: {
        recipientName: "Synthetic Recipient",
        phone: "+15550001111",
        streetAddress: "Disposable Test Address"
      }
    });
    await User.updateOne({ _id: suspendedRiderUser._id }, { $set: { status: "SUSPENDED" }, $inc: { tokenVersion: 1 } });
    await RiderProfile.updateOne({ _id: suspendedRider._id }, { $set: { status: "SUSPENDED", availabilityStatus: "OFFLINE" } });
    await expectReject(
      getCurrentRiderDelivery(suspendedRiderUser.id),
      "Suspended rider retrieved an active delivery and customer details."
    );
    await expectReject(
      pickupDelivery(suspendedRiderUser.id, suspendedDelivery.id),
      "Suspended rider changed an active delivery state."
    );
    const suspendedDeliveryAfter = await Delivery.findById(suspendedDelivery._id).lean();
    assert(suspendedDeliveryAfter?.deliveryStatus === DELIVERY_STATUS.ACCEPTED, "Suspended rider delivery state changed.");

    console.log("Delivery execution integration checks passed: lifecycle transitions, ownership, timestamps, audit history, terminal capacity, order synchronization, failure, and customer isolation.");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Delivery execution integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

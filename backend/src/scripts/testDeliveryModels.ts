import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS, canTransitionAssignment, canTransitionDelivery } from "../constants/deliveryStatus";
import { ASSIGNMENT_ACCEPTANCE_TIMEOUT_SECONDS, MAX_AUTOMATIC_ASSIGNMENT_ATTEMPTS } from "../config/delivery";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { transitionAssignmentAttempt } from "../services/assignmentHistoryService";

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
  if (process.env.NODE_ENV === "production") throw new Error("Delivery model tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Delivery model tests require a local MongoDB host.");
  }

  const dbName = `food_delivery_models_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let session: mongoose.ClientSession | undefined;
  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([Delivery.init(), AssignmentHistory.init(), Order.init(), RiderProfile.init()]);

    const suffix = randomBytes(5).toString("hex");
    const customer = await User.create({
      name: "Delivery Model Test Customer",
      email: `delivery-customer-${suffix}@example.test`,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true
    });
    const owner = await User.create({
      name: "Delivery Model Test Restaurant Owner",
      email: `delivery-owner-${suffix}@example.test`,
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true
    });
    const riderUser = await User.create({
      name: "Delivery Model Test Rider",
      email: `delivery-rider-${suffix}@example.test`,
      role: "RIDER",
      status: "ACTIVE",
      emailVerified: true
    });
    const restaurant = await Restaurant.create({
      ownerId: owner._id,
      name: "Delivery Model Test Restaurant",
      address: "100 Test Avenue",
      status: "ACTIVE"
    });
    const makeDocument = (kind: "PROFILE_PHOTO" | "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION") => ({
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
      phone: "+15550002222",
      status: "APPROVED",
      availabilityStatus: "ONLINE",
      profilePhoto: makeDocument("PROFILE_PHOTO"),
      cnicFront: makeDocument("CNIC_FRONT"),
      cnicBack: makeDocument("CNIC_BACK"),
      drivingLicenseImage: makeDocument("LICENSE"),
      vehicleRegistrationDocument: makeDocument("VEHICLE_REGISTRATION"),
      licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    });

    const createOrder = () => Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "DELIVERY",
      items: [{ itemName: "Test item", unitPrice: 100, quantity: 1 }],
      subtotal: 100,
      deliveryFee: 0,
      paymentMethod: "COD"
    });
    const order = await createOrder();
    const createDelivery = (targetOrder: typeof order, overrides: Record<string, unknown> = {}) => Delivery.create({
      orderId: targetOrder._id,
      restaurantId: restaurant._id,
      customerId: customer._id,
      ...overrides
    });

    const delivery = await createDelivery(order);
    assert(delivery.deliveryStatus === DELIVERY_STATUS.PENDING_ASSIGNMENT, "Delivery default status was incorrect.");
    assert(delivery.assignmentStatus === ASSIGNMENT_STATUS.PENDING, "Assignment default status was incorrect.");
    assert(delivery.assignmentAttemptCount === 0, "Assignment attempt count did not default to zero.");
    assert(delivery.assignmentExpiresAt === null && delivery.acceptedAt === null, "Optional assignment timestamps did not default to null.");
    assert(delivery.version === 0, "Delivery version did not default to zero.");
    assert(delivery.isActive, "New delivery was not marked active.");
    assert(ASSIGNMENT_ACCEPTANCE_TIMEOUT_SECONDS === 60, "Default assignment acceptance timeout is not 60 seconds.");
    assert(MAX_AUTOMATIC_ASSIGNMENT_ATTEMPTS === 3, "Default maximum automatic assignment attempts is not three.");

    await expectReject(Delivery.create({}), "Delivery accepted missing required fields.");
    const invalidReferenceId = new mongoose.Types.ObjectId();
    await expectReject(
      Delivery.create({ orderId: invalidReferenceId, restaurantId: invalidReferenceId, customerId: invalidReferenceId }),
      "Delivery accepted invalid references."
    );
    const pickupOrder = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      items: [{ itemName: "Pickup item", unitPrice: 100, quantity: 1 }],
      subtotal: 100,
      paymentMethod: "COD"
    });
    await expectReject(createDelivery(pickupOrder), "Delivery accepted a pickup order.");
    const unrelatedRestaurant = await Restaurant.create({
      ownerId: owner._id,
      name: "Unrelated Test Restaurant",
      address: "200 Test Avenue",
      status: "ACTIVE"
    });
    await expectReject(
      Delivery.create({ orderId: order._id, restaurantId: unrelatedRestaurant._id, customerId: customer._id }),
      "Delivery accepted restaurant/customer references that do not match its order."
    );
    const pendingRiderUser = await User.create({
      name: "Pending Delivery Test Rider",
      email: `pending-rider-${suffix}@example.test`,
      role: "RIDER",
      status: "PENDING",
      emailVerified: true
    });
    const pendingRider = await RiderProfile.create({
      userId: pendingRiderUser._id,
      name: pendingRiderUser.name,
      email: pendingRiderUser.email,
      phone: "+15550005555",
      status: "PENDING",
      availabilityStatus: "OFFLINE"
    });
    const ineligibleOrder = await createOrder();
    await expectReject(
      createDelivery(ineligibleOrder, { assignedRiderId: pendingRider._id }),
      "Delivery accepted an ineligible rider."
    );

    const attempt = await AssignmentHistory.create({
      deliveryId: delivery._id,
      orderId: order._id,
      riderId: rider._id,
      attemptNumber: 1,
      expiresAt: new Date(Date.now() + 60_000),
      assignmentSource: "AUTO"
    });
    assert(attempt.status === ASSIGNMENT_STATUS.OFFERED, "Assignment history default status was incorrect.");
    assert(attempt.attemptNumber === 1 && attempt.offeredAt instanceof Date, "Assignment history attempt fields were not populated.");
    const acceptedAttempt = await transitionAssignmentAttempt(attempt._id, ASSIGNMENT_STATUS.OFFERED, ASSIGNMENT_STATUS.ACCEPTED);
    assert(acceptedAttempt?.status === ASSIGNMENT_STATUS.ACCEPTED && acceptedAttempt.acceptedAt instanceof Date, "Guarded assignment history acceptance did not record its timestamp.");
    await expectReject(
      transitionAssignmentAttempt(attempt._id, ASSIGNMENT_STATUS.ACCEPTED, ASSIGNMENT_STATUS.OFFERED),
      "Assignment history accepted an invalid state transition."
    );
    await expectReject(
      AssignmentHistory.create({
        deliveryId: delivery._id,
        orderId: order._id,
        riderId: rider._id,
        attemptNumber: 1,
        expiresAt: new Date(Date.now() + 60_000),
        assignmentSource: "AUTO"
      }),
      "Duplicate assignment attempt was accepted."
    );
    await expectReject(
      AssignmentHistory.create({
        deliveryId: new mongoose.Types.ObjectId(),
        orderId: order._id,
        riderId: rider._id,
        attemptNumber: 2,
        expiresAt: new Date(Date.now() + 60_000),
        assignmentSource: "AUTO"
      }),
      "Assignment history accepted an invalid delivery reference."
    );
    await expectReject(
      AssignmentHistory.updateOne({ _id: attempt._id }, { $set: { riderId: new mongoose.Types.ObjectId() } }),
      "Assignment history update was not blocked."
    );
    await expectReject(
      AssignmentHistory.deleteOne({ _id: attempt._id }),
      "Assignment history deletion was not blocked."
    );

    await expectReject(createDelivery(order), "Duplicate active delivery for an order was accepted.");
    const secondOrder = await createOrder();
    await Delivery.create({
      orderId: secondOrder._id,
      restaurantId: restaurant._id,
      customerId: customer._id,
      assignedRiderId: rider._id,
      deliveryStatus: DELIVERY_STATUS.ASSIGNED,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED
    });
    const thirdOrder = await createOrder();
    await expectReject(
      Delivery.create({
        orderId: thirdOrder._id,
        restaurantId: restaurant._id,
        customerId: customer._id,
        assignedRiderId: rider._id,
        deliveryStatus: DELIVERY_STATUS.ASSIGNED,
        assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED
      }),
      "Unique active rider index allowed a rider to exceed capacity."
    );
    const deliveryIndexes = await Delivery.collection.indexes();
    const historyIndexes = await AssignmentHistory.collection.indexes();
    assert(deliveryIndexes.some((index) => index.name === "unique_active_delivery_per_order" && index.unique), "Unique active-order index was not created.");
    assert(deliveryIndexes.some((index) => index.name === "one_active_delivery_per_rider" && index.unique), "Unique active-rider capacity index was not created.");
    assert(historyIndexes.some((index) => index.name === "unique_assignment_attempt_per_delivery" && index.unique), "Unique assignment-attempt index was not created.");

    assert(!canTransitionDelivery(DELIVERY_STATUS.PENDING_ASSIGNMENT, DELIVERY_STATUS.DELIVERED), "Invalid delivery transition was allowed.");
    assert(canTransitionDelivery(DELIVERY_STATUS.OUT_FOR_DELIVERY, DELIVERY_STATUS.DELIVERED), "Valid delivery completion transition was rejected.");
    assert(!canTransitionAssignment(ASSIGNMENT_STATUS.ACCEPTED, ASSIGNMENT_STATUS.OFFERED), "Invalid assignment transition was allowed.");
    assert(canTransitionAssignment(ASSIGNMENT_STATUS.OFFERED, ASSIGNMENT_STATUS.ACCEPTED), "Valid assignment acceptance transition was rejected.");
    assert(canTransitionAssignment(ASSIGNMENT_STATUS.ACCEPTED, ASSIGNMENT_STATUS.RELEASED), "Valid rider release transition was rejected.");
    assert(canTransitionDelivery(DELIVERY_STATUS.ACCEPTED, DELIVERY_STATUS.PENDING_ASSIGNMENT), "Valid pre-pickup reassignment transition was rejected.");

    const casOrder = await createOrder();
    const casDelivery = await createDelivery(casOrder);
    const concurrentUpdates = await Promise.all([
      Delivery.updateOne({ _id: casDelivery._id, version: 0 }, { $set: { deliveryStatus: DELIVERY_STATUS.ASSIGNED }, $inc: { version: 1 } }),
      Delivery.updateOne({ _id: casDelivery._id, version: 0 }, { $set: { deliveryStatus: DELIVERY_STATUS.CANCELLED }, $inc: { version: 1 } })
    ]);
    assert(concurrentUpdates.filter((result) => result.modifiedCount === 1).length === 1, "Version compare-and-swap did not resolve concurrent updates to one winner.");
    assert((await Delivery.findById(casDelivery._id))?.get("version") === 1, "Concurrent compare-and-swap incremented version incorrectly.");

    const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
    const transactionsSupported = Boolean(hello.setName || hello.msg === "isdbgrid");
    if (transactionsSupported) {
      session = await mongoose.startSession();
      const rollbackOrder = await createOrder();
      try {
        await session.withTransaction(async () => {
          await Delivery.create([{
            orderId: rollbackOrder._id,
            restaurantId: restaurant._id,
            customerId: customer._id
          }], { session });
          throw new Error("Intentional transaction rollback.");
        });
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "Intentional transaction rollback.") throw error;
      }
      assert(await Delivery.countDocuments({ orderId: rollbackOrder._id }) === 0, "Transaction rollback left a delivery record behind.");
    } else {
      console.log("Transaction rollback check skipped: configured local MongoDB is standalone (replica set/sharded deployment required).");
    }

    const legacyOrder = await createOrder();
    assert(legacyOrder.status === "PLACED", "Existing order default status changed.");
    const legacyRider = await RiderProfile.create({
      userId: (await User.create({
        name: "Legacy Rider Model Test",
        email: `legacy-rider-${suffix}@example.test`,
        role: "RIDER",
        status: "PENDING",
        emailVerified: true
      }))._id,
      name: "Legacy Rider Model Test",
      email: `legacy-rider-profile-${suffix}@example.test`,
      phone: "+15550003333",
      status: "PENDING"
    });
    assert(legacyRider.availabilityStatus === "OFFLINE", "Existing rider model default availability changed.");
    await expectReject(
      RiderProfile.create({
        userId: new mongoose.Types.ObjectId(),
        name: "Invalid Availability Model Test",
        email: `invalid-rider-${suffix}@example.test`,
        phone: "+15550004444",
        status: "APPROVED",
        availabilityStatus: "INVALID" as any
      }),
      "Rider model accepted an invalid availability status."
    );

    console.log("Delivery model integration checks passed: references, defaults, indexes, append-only attempts, guarded attempt transitions, rider capacity, version concurrency, and order/rider regressions.");
  } finally {
    await session?.endSession();
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Delivery model integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

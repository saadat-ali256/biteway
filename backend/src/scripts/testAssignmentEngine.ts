import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { Delivery } from "../models/Delivery";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { getRiderEligibility } from "../services/riderEligibilityService";
import { selectEligibleRider } from "../services/riderSelectionService";
import {
  acceptAssignment,
  acceptOpenDeliveryRequest,
  getCurrentAssignmentForUser,
  initiateAssignment,
  listOpenDeliveryRequestsForUser,
  processExpiredAssignments,
  rejectAssignment,
  rejectOpenDeliveryRequest,
  releaseAcceptedAssignment,
  releaseDeliveryCapacity
} from "../services/assignmentOfferService";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";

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
  if (process.env.NODE_ENV === "production") throw new Error("Assignment engine tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  const dbName = `food_delivery_assignment_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([Delivery.init(), AssignmentHistory.init(), RiderProfile.init(), Restaurant.init()]);
    const suffix = randomBytes(5).toString("hex");
    const customer = await User.create({ name: "Assignment Customer", email: `assignment-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const owner = await User.create({ name: "Assignment Owner", email: `assignment-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true });
    const restaurant = await Restaurant.create({ ownerId: owner._id, name: "Assignment Test Kitchen", address: "10 Pickup Street", status: "ACTIVE" });

    const makeDocument = (kind: "PROFILE_PHOTO" | "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION") => ({
      documentId: randomBytes(16).toString("hex"), kind, storagePath: `private/${randomBytes(8).toString("hex")}`,
      originalName: "verified.png", mimeType: "image/png", size: 12, uploadedAt: new Date()
    });
    const createRider = async (options: {
      availability?: "OFFLINE" | "ONLINE" | "BUSY";
      profileStatus?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
      accountStatus?: "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";
      verified?: boolean;
      documents?: boolean;
      expiredLicense?: boolean;
    } = {}) => {
      const user = await User.create({
        name: `Assignment Rider ${suffix}`, email: `assignment-rider-${randomBytes(5).toString("hex")}-${suffix}@example.test`,
        role: "RIDER", status: options.accountStatus ?? "ACTIVE", emailVerified: options.verified ?? true
      });
      const profile = await RiderProfile.create({
        userId: user._id, name: user.name, email: user.email, phone: "+15550007777",
        status: options.profileStatus ?? "APPROVED",
        availabilityStatus: options.availability ?? "ONLINE",
        ...(options.documents === false ? {} : {
          profilePhoto: makeDocument("PROFILE_PHOTO"), cnicFront: makeDocument("CNIC_FRONT"), cnicBack: makeDocument("CNIC_BACK"),
          drivingLicenseImage: makeDocument("LICENSE"), vehicleRegistrationDocument: makeDocument("VEHICLE_REGISTRATION")
        }),
        licenseExpiryDate: options.expiredLicense ? new Date(Date.now() - 1000) : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      });
      return { user, profile };
    };
    const createOrderDelivery = async () => {
      const order = await Order.create({
        customerId: customer._id, restaurantId: restaurant._id, type: "DELIVERY",
        status: "READY",
        items: [{ itemName: "Test meal", unitPrice: 100, quantity: 1 }], subtotal: 100, deliveryFee: 0, paymentMethod: "COD"
      });
      const delivery = await Delivery.create({ orderId: order._id, restaurantId: restaurant._id, customerId: customer._id });
      return { order, delivery };
    };

    const eligible = await createRider();
    const offline = await createRider({ availability: "OFFLINE" });
    const busy = await createRider({ availability: "BUSY" });
    const pending = await createRider({ profileStatus: "PENDING", accountStatus: "PENDING", availability: "OFFLINE" });
    const rejected = await createRider({ profileStatus: "REJECTED", accountStatus: "REJECTED", availability: "OFFLINE" });
    const suspended = await createRider({ profileStatus: "SUSPENDED", accountStatus: "SUSPENDED", availability: "OFFLINE" });
    const inactive = await createRider({ accountStatus: "SUSPENDED" });
    const unverified = await createRider({ verified: false });
    const missingDocuments = await createRider({ documents: false });
    const expiredLicense = await createRider({ expiredLicense: true });

    assert((await getRiderEligibility(eligible.profile.id)).eligible, "Eligible rider was rejected.");
    assert(!(await getRiderEligibility(offline.profile.id)).eligible, "Offline rider was eligible.");
    assert(!(await getRiderEligibility(busy.profile.id)).eligible, "Busy rider was eligible.");
    assert(!(await getRiderEligibility(pending.profile.id)).eligible, "Pending rider was eligible.");
    assert(!(await getRiderEligibility(rejected.profile.id)).eligible, "Rejected rider was eligible.");
    assert(!(await getRiderEligibility(suspended.profile.id)).eligible, "Suspended rider was eligible.");
    assert(!(await getRiderEligibility(inactive.profile.id)).eligible, "Inactive rider was eligible.");
    assert(!(await getRiderEligibility(unverified.profile.id)).eligible, "Unverified rider was eligible.");
    assert(!(await getRiderEligibility(missingDocuments.profile.id)).eligible, "Rider with missing documents was eligible.");
    assert(!(await getRiderEligibility(expiredLicense.profile.id)).eligible, "Rider with expired license was eligible.");

    await Restaurant.updateOne({
      _id: restaurant._id
    }, {
      $set: { location: { type: "Point", coordinates: [-73.9857, 40.7484] } }
    });
    const nearRider = await createRider();
    const farRider = await createRider();
    const noConsentRider = await createRider();
    await RiderProfile.updateOne({ _id: nearRider.profile._id }, {
      $set: {
        availabilityLocationSharingEnabled: true,
        availabilityLocationConsentAt: new Date(),
        availabilityLocation: { type: "Point", coordinates: [-73.986, 40.7485], updatedAt: new Date() },
        currentLocation: { type: "Point", coordinates: [-74.01, 40.76], updatedAt: new Date() }
      }
    });
    await RiderProfile.updateOne({ _id: farRider.profile._id }, {
      $set: {
        availabilityLocationSharingEnabled: true,
        availabilityLocationConsentAt: new Date(),
        availabilityLocation: { type: "Point", coordinates: [-74.01, 40.76], updatedAt: new Date() },
        currentLocation: { type: "Point", coordinates: [-73.98571, 40.74841], updatedAt: new Date() }
      }
    });
    await RiderProfile.updateOne({ _id: noConsentRider.profile._id }, {
      $set: {
        availabilityLocationSharingEnabled: true,
        availabilityLocation: { type: "Point", coordinates: [-73.98571, 40.74841], updatedAt: new Date() }
      }
    });
    const nearest = await selectEligibleRider([], restaurant.id);
    assert(nearest !== null, "No eligible rider was returned for the location-isolation fixture.");
    assert(nearest?.profileId === nearRider.profile.id, "Assignment selection did not choose the nearest fresh, consenting rider.");
    await RiderProfile.updateOne({ _id: nearRider.profile._id }, {
      $set: { currentLocation: { type: "Point", coordinates: [-73.98571, 40.74841], updatedAt: new Date() } }
    });
    await RiderProfile.updateOne({ _id: farRider.profile._id }, {
      $set: { currentLocation: { type: "Point", coordinates: [-74.02, 40.77], updatedAt: new Date() } }
    });
    const nearestAfterLegacyLocationChange = await selectEligibleRider([], restaurant.id);
    assert(
      nearestAfterLegacyLocationChange?.profileId === nearest.profileId
        && nearestAfterLegacyLocationChange.distanceMeters === nearest.distanceMeters,
      "Changing legacy currentLocation changed proximity-based rider selection."
    );
    const nextNearest = await selectEligibleRider([nearRider.profile.id], restaurant.id);
    assert(nextNearest?.profileId === farRider.profile.id, "Assignment selection did not skip previously attempted riders while ranking by distance.");
    await Restaurant.updateOne({ _id: restaurant._id }, { $unset: { location: "" } });
    const withoutRestaurantLocation = await selectEligibleRider([], restaurant.id);
    assert(withoutRestaurantLocation && withoutRestaurantLocation.distanceMeters === null, "Selection did not fall back when verified restaurant coordinates were unavailable.");
    await RiderProfile.updateMany(
      { _id: { $in: [eligible.profile._id, nearRider.profile._id, farRider.profile._id, noConsentRider.profile._id] } },
      { $set: { availabilityStatus: "OFFLINE" } }
    );

    const atCapacity = await createRider();
    const { delivery: capacityDelivery } = await createOrderDelivery();
    await Delivery.findByIdAndUpdate(capacityDelivery._id, {
      $set: { assignedRiderId: atCapacity.profile._id, deliveryStatus: DELIVERY_STATUS.ASSIGNED, assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED, isActive: true },
      $inc: { version: 1 }
    });
    assert(!(await getRiderEligibility(atCapacity.profile.id)).eligible, "Rider at active delivery capacity was eligible.");

    const offerRider = await createRider();
    const offerCase = await createOrderDelivery();
    const concurrentOffers = await Promise.all(
      Array.from({ length: 8 }, () => initiateAssignment(offerCase.delivery.id))
    );
    const offered = concurrentOffers[0];
    assert(offered.assignmentStatus === ASSIGNMENT_STATUS.OFFERED, "Valid delivery did not receive an offer.");
    assert(offered.assignmentAttemptCount === 1, "Assignment attempt count did not increment exactly once.");
    assert(offered.assignmentExpiresAt instanceof Date, "Offer expiry was not server-generated.");
    const expiryDelta = offered.assignmentExpiresAt.getTime() - Date.now();
    assert(expiryDelta > 55_000 && expiryDelta <= 60_000, "Offer expiry was not exactly 60 seconds.");
    assert(new Set(concurrentOffers.map((item) => item.assignmentId)).size === 1, "Duplicate worker created more than one offer.");
    assert(await RiderProfile.findById(offered.riderId).then((profile) => profile?.availabilityStatus === "BUSY"), "Rider was not reserved BUSY.");
    assert(await AssignmentHistory.countDocuments({ deliveryId: offerCase.delivery._id, attemptNumber: 1 }) === 1, "Assignment history was duplicated.");

    await expectReject(
      acceptAssignment(customer.id, offered.assignmentId!),
      "Wrong rider accepted the assignment."
    );
    await expectReject(
      acceptAssignment(offerRider.user.id, new mongoose.Types.ObjectId().toString()),
      "Invalid assignment ID was accepted."
    );
    const offeredProfile = await RiderProfile.findById(offered.riderId).lean();
    assert(offeredProfile, "Offered rider profile was not persisted.");
    await User.updateOne({ _id: offeredProfile.userId }, { $set: { status: "SUSPENDED" } });
    await RiderProfile.updateOne({ _id: offeredProfile._id }, { $set: { status: "SUSPENDED", availabilityStatus: "OFFLINE" } });
    await expectReject(
      getCurrentAssignmentForUser(offeredProfile.userId.toString()),
      "Suspended rider retrieved an assignment and its delivery details."
    );
    await expectReject(
      acceptAssignment(offeredProfile.userId.toString(), offered.assignmentId!),
      "Suspended rider accepted an assignment."
    );
    await User.updateOne({ _id: offeredProfile.userId }, { $set: { status: "ACTIVE" } });
    await RiderProfile.updateOne({ _id: offeredProfile._id }, { $set: { status: "APPROVED", availabilityStatus: "BUSY" } });
    const accepted = await acceptAssignment(offeredProfile!.userId.toString(), offered.assignmentId!);
    assert(accepted.assignmentStatus === ASSIGNMENT_STATUS.ACCEPTED, "Correct rider could not accept assignment.");
    await expectReject(
      acceptAssignment(offeredProfile!.userId.toString(), offered.assignmentId!),
      "Duplicate acceptance was allowed."
    );
    await releaseDeliveryCapacity(offerCase.delivery.id, "DELIVERED");
    assert((await RiderProfile.findById(offerRider.profile.id))?.availabilityStatus === "ONLINE", "Terminal delivery did not release rider capacity.");

    const rejectRider = await createRider();
    const rejectCase = await createOrderDelivery();
    const rejectOffer = await initiateAssignment(rejectCase.delivery.id);
    const rejectWrong = await expectReject(
      rejectAssignment(customer.id, rejectOffer.assignmentId!, "Wrong rider"),
      "Wrong rider should not be able to reject assignment."
    );
    void rejectWrong;
    const rejectProfile = await RiderProfile.findById(rejectOffer.riderId).lean();
    assert(rejectProfile, "Rejected rider profile was not persisted.");
    const reassigned = await rejectAssignment(rejectProfile!.userId.toString(), rejectOffer.assignmentId!, "Customer changed plans.");
    assert(reassigned.assignmentStatus === ASSIGNMENT_STATUS.REJECTED, "Rejection did not return the rejecting rider's terminal status.");
    assert(!("riderId" in reassigned) && !("deliveryDestination" in reassigned), "Rejection exposed the next rider's assignment details.");

    const timeoutRider = await createRider();
    const timeoutCase = await createOrderDelivery();
    const timeoutOffer = await initiateAssignment(timeoutCase.delivery.id);
    await Delivery.updateOne({ _id: timeoutCase.delivery._id }, { $set: { assignmentExpiresAt: new Date(Date.now() - 1000) } });
    await AssignmentHistory.collection.updateOne({ _id: new mongoose.Types.ObjectId(timeoutOffer.assignmentId!) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await processExpiredAssignments();
    const timeoutHistory = await AssignmentHistory.findById(timeoutOffer.assignmentId).lean();
    assert(timeoutHistory?.status === ASSIGNMENT_STATUS.TIMED_OUT, "Expired offer was not processed exactly once.");
    const timeoutProfile = await RiderProfile.findById(timeoutOffer.riderId).lean();
    assert(timeoutProfile && timeoutProfile.availabilityStatus !== "BUSY", "Timed-out rider remained BUSY.");
    const timedOutDelivery = await Delivery.findById(timeoutCase.delivery._id).lean();
    assert(timedOutDelivery?.assignmentStatus === ASSIGNMENT_STATUS.OPEN, "A timed-out offer was not opened to the shared rider request list.");
    const claimant = await createRider();
    const competingClaimant = await createRider();
    const rejectingRider = await createRider();
    const visibleRequests = await listOpenDeliveryRequestsForUser(claimant.user.id);
    assert(visibleRequests.some((request) => request.deliveryId === timeoutCase.delivery.id), "Timed-out delivery was not visible to other approved riders.");
    const rejection = await rejectOpenDeliveryRequest(rejectingRider.user.id, timeoutCase.delivery.id);
    assert(rejection.deliveryId === timeoutCase.delivery.id && rejection.rejected, "Rider request rejection was not recorded.");
    assert(
      !(await listOpenDeliveryRequestsForUser(rejectingRider.user.id)).some((request) => request.deliveryId === timeoutCase.delivery.id),
      "A rejected delivery remained visible to the rejecting rider."
    );
    assert(
      (await listOpenDeliveryRequestsForUser(claimant.user.id)).some((request) => request.deliveryId === timeoutCase.delivery.id),
      "Rejecting a shared delivery hid it from another rider."
    );
    await expectReject(
      acceptOpenDeliveryRequest(rejectingRider.user.id, timeoutCase.delivery.id),
      "A rider accepted a delivery after rejecting it."
    );
    const claims = await Promise.allSettled([
      acceptOpenDeliveryRequest(claimant.user.id, timeoutCase.delivery.id),
      acceptOpenDeliveryRequest(competingClaimant.user.id, timeoutCase.delivery.id)
    ]);
    const successfulClaims = claims.filter((claim) => claim.status === "fulfilled");
    assert(successfulClaims.length === 1, "More than one rider could claim the same open delivery.");
    const claimedDelivery = await Delivery.findById(timeoutCase.delivery._id).lean();
    assert(claimedDelivery?.assignmentStatus === ASSIGNMENT_STATUS.ACCEPTED, "The claimed open delivery was not assigned.");
    const remainingRequests = await listOpenDeliveryRequestsForUser(competingClaimant.user.id);
    assert(!remainingRequests.some((request) => request.deliveryId === timeoutCase.delivery.id), "A claimed delivery remained visible in the shared request list.");
    const claimantAssignment = await getCurrentAssignmentForUser(claimant.user.id);
    const competingClaimantAssignment = await getCurrentAssignmentForUser(competingClaimant.user.id);
    const activeClaimant = claimantAssignment ? claimant : competingClaimant;
    const activeAssignment = claimantAssignment ?? competingClaimantAssignment;
    assert(activeAssignment?.assignmentId, "Winning rider did not receive an active assignment.");
    await releaseAcceptedAssignment(activeClaimant.user.id, activeAssignment.assignmentId);
    assert((await Delivery.findById(timeoutCase.delivery._id).lean())?.assignmentStatus === ASSIGNMENT_STATUS.OPEN, "Released delivery was not returned to the shared queue.");
    const releasedHistory = await AssignmentHistory.findById(activeAssignment.assignmentId).lean();
    assert(releasedHistory?.status === ASSIGNMENT_STATUS.RELEASED, "Released assignment history was not recorded.");
    assert((await RiderProfile.findById(activeClaimant.profile._id).lean())?.availabilityStatus === "ONLINE", "Released rider capacity was not restored.");
    assert((await listOpenDeliveryRequestsForUser(claimant.user.id)).some((request) => request.deliveryId === timeoutCase.delivery.id), "Released delivery was not visible in shared requests.");
    assert(
      !(await listOpenDeliveryRequestsForUser(rejectingRider.user.id)).some((request) => request.deliveryId === timeoutCase.delivery.id),
      "A released delivery returned to the rider who had rejected it."
    );

    const reclaimed = await acceptOpenDeliveryRequest(activeClaimant.user.id, timeoutCase.delivery.id);
    assert(reclaimed.assignmentId, "Released delivery could not be claimed again.");
    const reclaimedHistory = await AssignmentHistory.findById(reclaimed.assignmentId).lean();
    assert(reclaimedHistory && releasedHistory && reclaimedHistory.attemptNumber > releasedHistory.attemptNumber, "Reclaimed delivery did not receive a new assignment attempt number.");
    await Delivery.updateOne(
      { _id: timeoutCase.delivery._id },
      { $set: { deliveryStatus: DELIVERY_STATUS.PICKED_UP, pickedUpAt: new Date() } }
    );
    await expectReject(
      releaseAcceptedAssignment(activeClaimant.user.id, reclaimed.assignmentId!),
      "A rider released a delivery after pickup."
    );

    const noEligibleCase = await createOrderDelivery();
    await RiderProfile.updateMany({}, { $set: { availabilityStatus: "OFFLINE" } });
    const noOffer = await initiateAssignment(noEligibleCase.delivery.id);
    assert(noOffer.assignmentStatus === ASSIGNMENT_STATUS.PENDING && noOffer.failureReason, "No eligible rider did not leave delivery safely pending.");

    const exhaustedCase = await createOrderDelivery();
    await Delivery.updateOne({ _id: exhaustedCase.delivery._id }, { $set: { assignmentAttemptCount: 3, assignmentStatus: ASSIGNMENT_STATUS.PENDING } });
    const exhausted = await initiateAssignment(exhaustedCase.delivery.id);
    assert(exhausted.assignmentStatus === ASSIGNMENT_STATUS.EXHAUSTED, "Three-attempt maximum was not enforced.");

    const secondDeliveryCase = await createOrderDelivery();
    await expectReject(
      Delivery.create({
        orderId: secondDeliveryCase.order._id,
        restaurantId: restaurant._id,
        customerId: customer._id,
        assignedRiderId: atCapacity.profile._id,
        deliveryStatus: DELIVERY_STATUS.ASSIGNED,
        assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED
      }),
      "Two deliveries competed for a rider and bypassed capacity."
    );

    console.log("Assignment engine checks passed: eligibility, timeout and claim races, rider-specific shared-request rejection, rider release, pickup restrictions, attempt history, capacity release, exhaustion, and duplicate protection.");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Assignment engine integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

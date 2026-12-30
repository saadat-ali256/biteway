import mongoose from "mongoose";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { ASSIGNMENT_ACCEPTANCE_TIMEOUT_SECONDS, MAX_AUTOMATIC_ASSIGNMENT_ATTEMPTS } from "../config/delivery";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { Delivery } from "../models/Delivery";
import { RiderProfile } from "../models/RiderProfile";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { DeliveryHistory } from "../models/DeliveryHistory";
import { RiderError } from "../utils/riderErrors";
import { selectEligibleRider } from "./riderSelectionService";
import { getRiderEligibility, requireActiveApprovedRiderProfile } from "./riderEligibilityService";
import {
  notifyAssignmentAccepted,
  notifyAssignmentExhausted,
  notifyAssignmentExpired,
  notifyAssignmentRejected,
  notifyNoEligibleRider,
  notifyRiderOffer,
  notifySafely
} from "./notificationEvents";
import { emitCustomerDeliveryLocationCleared, emitRiderRequestPoolUpdate } from "./notificationSocket";
import { broadcastDeliveryLocation, parseCoordinates } from "./riderLocationService";

const ASSIGNABLE_ORDER_STATUSES = new Set(["ACCEPTED", "PREPARING", "READY"]);

export async function releaseRiderIfIdle(profileId: mongoose.Types.ObjectId) {
  const active = await Delivery.exists({ isActive: true, assignedRiderId: profileId });
  if (active) return;
  const profile = await RiderProfile.findById(profileId).lean();
  if (!profile) return;
  const user = await User.findById(profile.userId).select("role status emailVerified").lean();
  const eligibleForOnline =
    profile.status === "APPROVED" &&
    user?.role === "RIDER" &&
    user.status === "ACTIVE" &&
    user.emailVerified &&
    Boolean(profile.profilePhoto && profile.cnicFront && profile.cnicBack && profile.drivingLicenseImage && profile.vehicleRegistrationDocument) &&
    Boolean(profile.licenseExpiryDate && profile.licenseExpiryDate.getTime() > Date.now());
  const now = new Date();
  await RiderProfile.updateOne(
    { _id: profileId, availabilityStatus: "BUSY" },
    {
      $set: {
        availabilityStatus: eligibleForOnline ? "ONLINE" : "OFFLINE",
        availabilityUpdatedAt: now,
        ...(eligibleForOnline ? { lastOnlineAt: now } : { lastOfflineAt: now })
      },
      $unset: { availabilityLocation: "" }
    }
  );
}

function publicDelivery(delivery: any, order: any, restaurant: any, history?: any) {
  return {
    assignmentId: history?._id?.toString() ?? null,
    deliveryId: delivery._id.toString(),
    orderId: delivery.orderId.toString(),
    orderReference: delivery.orderId.toString().slice(-8).toUpperCase(),
    deliveryStatus: delivery.deliveryStatus,
    assignmentStatus: delivery.assignmentStatus,
    assignmentAttemptCount: delivery.assignmentAttemptCount,
    assignmentExpiresAt: delivery.assignmentExpiresAt,
    restaurant: restaurant || order ? {
      id: restaurant?._id?.toString?.() ?? delivery.restaurantId?.toString?.() ?? "",
      name: order?.branchName || restaurant?.name || "Restaurant",
      pickupAddress: order?.branchAddress ?? restaurant?.address ?? "",
      location: order?.branchLocation?.latitude != null && order?.branchLocation?.longitude != null
        ? { latitude: order.branchLocation.latitude, longitude: order.branchLocation.longitude }
        : Array.isArray(restaurant?.location?.coordinates) && restaurant.location.coordinates.length === 2
          ? { latitude: restaurant.location.coordinates[1], longitude: restaurant.location.coordinates[0] }
          : null
    } : null,
    deliveryLocation: Array.isArray(delivery.deliveryLocation?.coordinates) && delivery.deliveryLocation.coordinates.length === 2
      ? { latitude: delivery.deliveryLocation.coordinates[1], longitude: delivery.deliveryLocation.coordinates[0] }
      : null,
    deliveryDestination: delivery.deliveryAddressSnapshot && Object.keys(delivery.deliveryAddressSnapshot).length
      ? {
          recipientName: delivery.deliveryAddressSnapshot.recipientName,
          phone: delivery.deliveryAddressSnapshot.phone,
          country: delivery.deliveryAddressSnapshot.country,
          city: delivery.deliveryAddressSnapshot.city,
          area: delivery.deliveryAddressSnapshot.area,
          streetAddress: delivery.deliveryAddressSnapshot.streetAddress,
          building: delivery.deliveryAddressSnapshot.building,
          apartment: delivery.deliveryAddressSnapshot.apartment,
          postalCode: delivery.deliveryAddressSnapshot.postalCode,
          deliveryInstructions: delivery.deliveryAddressSnapshot.deliveryInstructions
        }
      : null,
    acceptedAt: delivery.acceptedAt,
    pickedUpAt: delivery.pickedUpAt,
    startedAt: delivery.startedAt,
    deliveredAt: delivery.deliveredAt,
    cancelledAt: delivery.cancelledAt,
    failureReason: delivery.failureReason,
    riderId: delivery.assignedRiderId?.toString() ?? null,
    orderStatus: order?.status ?? null
  };
}

function publicOpenDeliveryRequest(delivery: any, order: any, restaurant: any) {
  const destinationParts = [
    delivery.deliveryAddressSnapshot?.area,
    delivery.deliveryAddressSnapshot?.city
  ].filter((part: unknown): part is string => typeof part === "string" && part.trim().length > 0);
  return {
    deliveryId: delivery._id.toString(),
    orderId: delivery.orderId.toString(),
    orderReference: delivery.orderId.toString().slice(-8).toUpperCase(),
    deliveryStatus: delivery.deliveryStatus,
    assignmentStatus: delivery.assignmentStatus,
    assignmentAttemptCount: delivery.assignmentAttemptCount,
    restaurant: restaurant || order ? {
      id: restaurant?._id?.toString?.() ?? delivery.restaurantId?.toString?.() ?? "",
      name: order?.branchName || restaurant?.name || "Restaurant",
      pickupAddress: order?.branchAddress ?? restaurant?.address ?? "",
      location: order?.branchLocation?.latitude != null && order?.branchLocation?.longitude != null
        ? { latitude: order.branchLocation.latitude, longitude: order.branchLocation.longitude }
        : Array.isArray(restaurant?.location?.coordinates) && restaurant.location.coordinates.length === 2
          ? { latitude: restaurant.location.coordinates[1], longitude: restaurant.location.coordinates[0] }
          : null
    } : null,
    destinationArea: destinationParts.join(", ") || null,
    orderStatus: order?.status ?? null,
    createdAt: order?.createdAt ?? delivery.createdAt
  };
}

async function waitForOfferedHistory(deliveryId: mongoose.Types.ObjectId) {
  let history = await AssignmentHistory.findOne({ deliveryId, status: ASSIGNMENT_STATUS.OFFERED })
    .sort({ attemptNumber: -1 })
    .lean();
  for (let attempt = 0; !history && attempt < 80; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    history = await AssignmentHistory.findOne({ deliveryId, status: ASSIGNMENT_STATUS.OFFERED })
      .sort({ attemptNumber: -1 })
      .lean();
  }
  if (!history) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The delivery offer is being recorded. Please refresh and try again.");
  }
  return history;
}

export async function initiateAssignment(deliveryId: string) {
  if (!mongoose.Types.ObjectId.isValid(deliveryId)) throw new RiderError(400, "VALIDATION_ERROR", "Delivery ID is invalid.", ["deliveryId"]);
  const delivery = await Delivery.findById(deliveryId);
  if (!delivery || !delivery.isActive) throw new RiderError(404, "NOT_FOUND", "Delivery was not found.");
  const linkedOrder = await Order.findById(delivery.orderId).select("type status +cancellationLock").lean();
  if (!linkedOrder || linkedOrder.type !== "DELIVERY" || !ASSIGNABLE_ORDER_STATUSES.has(linkedOrder.status) || linkedOrder.cancellationLock) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Rider assignment can begin only after a delivery order is accepted.");
  }
  if (delivery.assignmentStatus === ASSIGNMENT_STATUS.OFFERED) {
    const history = await waitForOfferedHistory(delivery._id);
    return publicDelivery(delivery.toObject(), await Order.findById(delivery.orderId).lean(), await Restaurant.findById(delivery.restaurantId).lean(), history);
  }
  if (delivery.assignmentStatus === ASSIGNMENT_STATUS.ACCEPTED) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This delivery already has an accepted assignment.");
  }
  if (delivery.assignmentStatus === ASSIGNMENT_STATUS.OPEN || delivery.assignmentStatus === ASSIGNMENT_STATUS.EXHAUSTED) {
    return publicDelivery(delivery.toObject(), linkedOrder, await Restaurant.findById(delivery.restaurantId).lean());
  }
  if (delivery.assignmentAttemptCount >= MAX_AUTOMATIC_ASSIGNMENT_ATTEMPTS) {
    const exhausted = await Delivery.findOneAndUpdate(
      { _id: delivery._id, isActive: true, assignmentStatus: { $ne: ASSIGNMENT_STATUS.ACCEPTED }, version: delivery.version },
      {
        $set: {
          assignmentStatus: ASSIGNMENT_STATUS.EXHAUSTED,
          deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
          assignmentExpiresAt: null,
          failureReason: "Maximum automatic assignment attempts exhausted.",
          riderLocationSharingEnabled: false,
          riderLocationConsentAt: null
        },
        $unset: { assignedRiderId: "", riderLocation: "" },
        $inc: { version: 1 }
      },
      { new: true }
    );
    if (!exhausted) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Delivery changed during assignment processing.");
    await notifySafely(`assignment-exhausted:${delivery._id}`, () => notifyAssignmentExhausted(delivery._id));
    emitRiderRequestPoolUpdate({
      deliveryId: exhausted._id.toString(),
      event: "OPENED",
      updatedAt: new Date().toISOString()
    });
    return publicDelivery(exhausted.toObject(), await Order.findById(delivery.orderId).lean(), await Restaurant.findById(delivery.restaurantId).lean());
  }

  const [attempted, restaurant] = await Promise.all([
    AssignmentHistory.distinct("riderId", { deliveryId: delivery._id }),
    Restaurant.findById(delivery.restaurantId).lean()
  ]);
  const candidate = await selectEligibleRider(attempted.map((id) => id.toString()), delivery.restaurantId.toString());
  if (!candidate) {
    const exhausted = delivery.assignmentAttemptCount >= MAX_AUTOMATIC_ASSIGNMENT_ATTEMPTS;
    const update = await Delivery.findOneAndUpdate(
      { _id: delivery._id, isActive: true, assignmentStatus: { $ne: ASSIGNMENT_STATUS.ACCEPTED }, version: delivery.version },
      {
        $set: {
          assignmentStatus: exhausted ? ASSIGNMENT_STATUS.EXHAUSTED : ASSIGNMENT_STATUS.PENDING,
          deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
          failureReason: exhausted ? "Maximum automatic assignment attempts exhausted." : "No eligible rider is currently available."
        },
        $inc: { version: 1 }
      },
      { new: true }
    );
    if (!update) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Delivery changed during assignment processing.");
    if (update.assignmentStatus === ASSIGNMENT_STATUS.EXHAUSTED) {
      await notifySafely(`assignment-exhausted:${delivery._id}`, () => notifyAssignmentExhausted(delivery._id));
      emitRiderRequestPoolUpdate({
        deliveryId: update._id.toString(),
        event: "OPENED",
        updatedAt: new Date().toISOString()
      });
    } else {
      await notifySafely(`no-rider-available:${delivery._id}`, () => notifyNoEligibleRider(delivery._id));
    }
    return publicDelivery(update.toObject(), await Order.findById(delivery.orderId).lean(), restaurant);
  }

  const [alreadyOffered, eligibility] = await Promise.all([
    Delivery.findById(deliveryId),
    getRiderEligibility(candidate.profileId)
  ]);
  if (alreadyOffered?.assignmentStatus === ASSIGNMENT_STATUS.OFFERED) {
    const history = await waitForOfferedHistory(alreadyOffered._id);
    return publicDelivery(alreadyOffered.toObject(), await Order.findById(alreadyOffered.orderId).lean(), restaurant, history);
  }

  if (!eligibility.eligible) {
    let current = await Delivery.findById(deliveryId);
    for (let attempt = 0; attempt < 10 && current?.isActive &&
      current.assignmentStatus !== ASSIGNMENT_STATUS.OFFERED &&
      current.version === delivery.version; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      current = await Delivery.findById(deliveryId);
    }
    if (current?.assignmentStatus === ASSIGNMENT_STATUS.OFFERED) {
      const history = await waitForOfferedHistory(current._id);
      return publicDelivery(
        current.toObject(),
        await Order.findById(current.orderId).lean(),
        await Restaurant.findById(current.restaurantId).lean(),
        history
      );
    }
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Rider availability changed during assignment.");
  }

  const rider = await RiderProfile.findOneAndUpdate(
    { _id: candidate.profileId, status: "APPROVED", availabilityStatus: "ONLINE" },
    { $set: { availabilityStatus: "BUSY", availabilityUpdatedAt: new Date() }, $unset: { availabilityLocation: "" } },
    { new: true }
  );
  if (!rider) {
    let current = await Delivery.findById(deliveryId);
    for (let attempt = 0; current?.isActive && current.assignmentStatus !== ASSIGNMENT_STATUS.OFFERED &&
      current.version === delivery.version && attempt < 10; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      current = await Delivery.findById(deliveryId);
    }
    if (current?.assignmentStatus === ASSIGNMENT_STATUS.OFFERED) {
      const history = await waitForOfferedHistory(current._id);
      return publicDelivery(current.toObject(), await Order.findById(current.orderId).lean(), await Restaurant.findById(current.restaurantId).lean(), history);
    }
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Rider availability changed during assignment.");
  }

  const currentOrder = await Order.findById(delivery.orderId).select("type status +cancellationLock").lean();
  if (!currentOrder || currentOrder.type !== "DELIVERY" || !ASSIGNABLE_ORDER_STATUSES.has(currentOrder.status) || currentOrder.cancellationLock) {
    await releaseRiderIfIdle(rider._id);
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Order changed before a rider could be offered the delivery.");
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + ASSIGNMENT_ACCEPTANCE_TIMEOUT_SECONDS * 1000);
  const attemptNumber = delivery.assignmentAttemptCount + 1;
  const offered = await Delivery.findOneAndUpdate(
    {
      _id: delivery._id,
      isActive: true,
      assignedRiderId: { $exists: false },
      assignmentStatus: { $in: [ASSIGNMENT_STATUS.PENDING, ASSIGNMENT_STATUS.TIMED_OUT, ASSIGNMENT_STATUS.REJECTED] },
      assignmentAttemptCount: delivery.assignmentAttemptCount,
      version: delivery.version
    },
    {
      $set: {
        assignedRiderId: rider._id,
        deliveryStatus: DELIVERY_STATUS.OFFERED,
        assignmentStatus: ASSIGNMENT_STATUS.OFFERED,
        assignmentExpiresAt: expiresAt,
        failureReason: undefined,
        riderLocationSharingEnabled: false,
        riderLocationConsentAt: null
      },
      $unset: { riderLocation: "" },
      $inc: { assignmentAttemptCount: 1, version: 1 }
    },
    { new: true }
  );
  if (!offered) {
    await releaseRiderIfIdle(rider._id);
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Delivery changed while reserving a rider.");
  }

  let history;
  try {
    history = await AssignmentHistory.create({
      deliveryId: offered._id,
      orderId: offered.orderId,
      riderId: rider._id,
      attemptNumber,
      status: ASSIGNMENT_STATUS.OFFERED,
      offeredAt: now,
      expiresAt,
      assignmentSource: "AUTO"
    });
  } catch (error) {
    await Delivery.findOneAndUpdate(
      { _id: offered._id, version: offered.version },
      {
        $set: {
          assignmentStatus: ASSIGNMENT_STATUS.PENDING,
          assignmentExpiresAt: null,
          deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
          riderLocationSharingEnabled: false,
          riderLocationConsentAt: null
        },
        $unset: { assignedRiderId: "", riderLocation: "" },
        $inc: { assignmentAttemptCount: -1, version: 1 }
      }
    );
    await releaseRiderIfIdle(rider._id);
    throw error;
  }
  const [orderAfterOffer, currentDelivery] = await Promise.all([
    Order.findById(delivery.orderId).select("type status +cancellationLock").lean(),
    Delivery.findById(delivery._id).lean()
  ]);
  if (!orderAfterOffer || !ASSIGNABLE_ORDER_STATUSES.has(orderAfterOffer.status) || orderAfterOffer.cancellationLock ||
    !currentDelivery?.isActive || currentDelivery.assignmentStatus !== ASSIGNMENT_STATUS.OFFERED) {
    await AssignmentHistory.collection.updateOne(
      { _id: history._id, status: ASSIGNMENT_STATUS.OFFERED },
      {
        $set: {
          status: ASSIGNMENT_STATUS.CANCELLED,
          cancelledAt: orderAfterOffer?.cancellationLock?.requestedAt ?? new Date(),
          updatedAt: new Date()
        }
      }
    );
    if (!currentDelivery?.isActive) await releaseRiderIfIdle(rider._id);
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Order changed while the rider offer was being recorded.");
  }
  const [, refreshedOrder] = await Promise.all([
    notifySafely(`assignment-offer:${history._id}`, () => notifyRiderOffer(history._id)),
    Order.findById(delivery.orderId).lean()
  ]);
  return publicDelivery(offered.toObject(), refreshedOrder, restaurant, history);
}

export async function getCurrentAssignmentForUser(userId: string) {
  const profile = await requireActiveApprovedRiderProfile(userId);
  const history = await AssignmentHistory.findOne({
    riderId: profile._id,
    status: { $in: [ASSIGNMENT_STATUS.OFFERED, ASSIGNMENT_STATUS.ACCEPTED] }
  }).sort({ offeredAt: -1 }).lean();
  if (!history) return null;
  const delivery = await Delivery.findById(history.deliveryId).lean();
  if (!delivery || !delivery.isActive || delivery.assignedRiderId?.toString() !== profile._id.toString()) return null;
  if (history.status === ASSIGNMENT_STATUS.OFFERED &&
    (!delivery.assignmentExpiresAt || delivery.assignmentExpiresAt.getTime() <= Date.now())) return null;
  const [order, restaurant] = await Promise.all([
    Order.findById(delivery.orderId).select("status +cancellationLock").lean(),
    Restaurant.findById(delivery.restaurantId).lean()
  ]);
  if (!order || !ASSIGNABLE_ORDER_STATUSES.has(order.status) || order.cancellationLock || !delivery.isActive) return null;
  return publicDelivery(delivery, order, restaurant, history);
}

export async function listOpenDeliveryRequestsForUser(userId: string) {
  const profile = await requireActiveApprovedRiderProfile(userId);
  const deliveries = await Delivery.find({
    isActive: true,
    deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
    assignmentStatus: { $in: [ASSIGNMENT_STATUS.OPEN, ASSIGNMENT_STATUS.EXHAUSTED] },
    assignedRiderId: { $exists: false },
    rejectedByRiderIds: { $ne: profile._id }
  }).sort({ createdAt: 1 }).limit(100).lean();
  if (!deliveries.length) return [];

  const [orders, restaurants] = await Promise.all([
    Order.find({
      _id: { $in: deliveries.map((delivery) => delivery.orderId) },
      type: "DELIVERY",
      status: { $in: ["ACCEPTED", "PREPARING", "READY"] },
      cancellationLock: { $exists: false }
    }).select("_id status branchName branchAddress branchLocation createdAt").lean(),
    Restaurant.find({ _id: { $in: deliveries.map((delivery) => delivery.restaurantId) } })
      .select("_id name address location").lean()
  ]);
  const orderById = new Map(orders.map((order) => [order._id.toString(), order]));
  const restaurantById = new Map(restaurants.map((restaurant) => [restaurant._id.toString(), restaurant]));
  return deliveries.flatMap((delivery) => {
    const order = orderById.get(delivery.orderId.toString());
    if (!order) return [];
    return [publicOpenDeliveryRequest(
      delivery,
      order,
      restaurantById.get(delivery.restaurantId.toString())
    )];
  });
}

export async function rejectOpenDeliveryRequest(userId: string, deliveryId: string) {
  if (!mongoose.Types.ObjectId.isValid(deliveryId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Delivery ID is invalid.", ["deliveryId"]);
  }
  const profile = await requireActiveApprovedRiderProfile(userId);
  const rejected = await Delivery.findOneAndUpdate(
    {
      _id: deliveryId,
      isActive: true,
      deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
      assignmentStatus: { $in: [ASSIGNMENT_STATUS.OPEN, ASSIGNMENT_STATUS.EXHAUSTED] },
      assignedRiderId: { $exists: false },
      rejectedByRiderIds: { $ne: profile._id }
    },
    {
      $addToSet: { rejectedByRiderIds: profile._id },
      $inc: { version: 1 }
    },
    { new: true }
  ).select("_id").lean();
  if (!rejected) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This delivery request is no longer available.");
  }
  return { deliveryId: rejected._id.toString(), rejected: true as const };
}

export async function acceptOpenDeliveryRequest(userId: string, deliveryId: string, initialLocationInput?: unknown) {
  if (!mongoose.Types.ObjectId.isValid(deliveryId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Delivery ID is invalid.", ["deliveryId"]);
  }
  const initialCoords = initialLocationInput !== undefined ? parseCoordinates(initialLocationInput) : null;
  const profile = await requireActiveApprovedRiderProfile(userId);
  const [eligibility, current] = await Promise.all([
    getRiderEligibility(profile._id.toString()),
    Delivery.findOne({
      _id: deliveryId,
      isActive: true,
      deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
      assignmentStatus: { $in: [ASSIGNMENT_STATUS.OPEN, ASSIGNMENT_STATUS.EXHAUSTED] },
      assignedRiderId: { $exists: false },
      rejectedByRiderIds: { $ne: profile._id }
    }).lean()
  ]);
  if (!eligibility.eligible) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "You must be online and available to accept a delivery request.");
  }
  if (!current) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This delivery request is no longer available.");
  const order = await Order.findById(current.orderId).select("status +cancellationLock").lean();
  if (!order || !ASSIGNABLE_ORDER_STATUSES.has(order.status) || order.cancellationLock) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This order is no longer eligible for rider assignment.");
  }

  const reservedRider = await RiderProfile.findOneAndUpdate(
    { _id: profile._id, status: "APPROVED", availabilityStatus: "ONLINE" },
    { $set: { availabilityStatus: "BUSY", availabilityUpdatedAt: new Date() }, $unset: { availabilityLocation: "" } },
    { new: true }
  );
  if (!reservedRider) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Your rider availability changed. Refresh and try again.");
  }

  const acceptedAt = new Date();
  const claimed = await Delivery.findOneAndUpdate(
    {
      _id: current._id,
      isActive: true,
      deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
      assignmentStatus: { $in: [ASSIGNMENT_STATUS.OPEN, ASSIGNMENT_STATUS.EXHAUSTED] },
      assignedRiderId: { $exists: false },
      rejectedByRiderIds: { $ne: profile._id }
    },
    {
      $set: {
        assignedRiderId: profile._id,
        assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
        deliveryStatus: DELIVERY_STATUS.ACCEPTED,
        assignmentExpiresAt: null,
        acceptedAt,
        riderLocationSharingEnabled: Boolean(initialCoords),
        riderLocationConsentAt: initialCoords ? acceptedAt : null,
        ...(initialCoords ? {
          riderLocation: {
            type: "Point",
            coordinates: [initialCoords.longitude, initialCoords.latitude],
            ...(initialCoords.accuracy !== undefined ? { accuracy: initialCoords.accuracy } : {}),
            ...(initialCoords.heading !== undefined ? { heading: initialCoords.heading } : {}),
            ...(initialCoords.speed !== undefined ? { speed: initialCoords.speed } : {}),
            recordedAt: initialCoords.recordedAt ?? acceptedAt,
            updatedAt: acceptedAt
          }
        } : {})
      },
      ...(initialCoords ? { $unset: { failureReason: "" } } : { $unset: { riderLocation: "", failureReason: "" } }),
      $inc: { version: 1 }
    },
    { new: true }
  );
  if (!claimed) {
    await releaseRiderIfIdle(profile._id);
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Another rider already accepted this delivery request.");
  }

  const restoreOpenRequest = async () => {
    await Delivery.findOneAndUpdate(
      { _id: claimed._id, version: claimed.version, assignedRiderId: profile._id, assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED },
      {
        $set: {
          assignmentStatus: current.assignmentStatus,
          deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
          acceptedAt: null
        },
        $unset: { assignedRiderId: "" },
        $inc: { version: 1 }
      }
    );
    await releaseRiderIfIdle(profile._id);
  };

  const orderAfterClaim = await Order.findById(claimed.orderId).select("status +cancellationLock branchName branchAddress branchLocation").lean();
  if (!orderAfterClaim || !ASSIGNABLE_ORDER_STATUSES.has(orderAfterClaim.status) || orderAfterClaim.cancellationLock || !claimed.isActive) {
    await restoreOpenRequest();
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This order changed before the delivery request could be accepted.");
  }

  let history;
  try {
    const latestAttempt = await AssignmentHistory.findOne({ deliveryId: claimed._id })
      .sort({ attemptNumber: -1 })
      .select("attemptNumber")
      .lean();
    history = await AssignmentHistory.create({
      deliveryId: claimed._id,
      orderId: claimed.orderId,
      riderId: profile._id,
      attemptNumber: Math.max(current.assignmentAttemptCount, latestAttempt?.attemptNumber ?? 0) + 1,
      status: ASSIGNMENT_STATUS.ACCEPTED,
      offeredAt: acceptedAt,
      expiresAt: acceptedAt,
      acceptedAt,
      assignmentSource: "AUTO"
    });
  } catch (error) {
    await restoreOpenRequest();
    throw error;
  }

  const [, restaurant] = await Promise.all([
    DeliveryHistory.create({
      deliveryId: claimed._id,
      orderId: claimed.orderId,
      previousStatus: current.deliveryStatus,
      newStatus: DELIVERY_STATUS.ACCEPTED,
      actorId: profile.userId,
      actorRole: "RIDER",
      at: acceptedAt
    }),
    Restaurant.findById(claimed.restaurantId).lean(),
    notifySafely(`assignment-accepted:${history._id}`, () => notifyAssignmentAccepted(history._id))
  ]);
  if (initialCoords) {
    await broadcastDeliveryLocation({
      orderId: claimed.orderId.toString(),
      deliveryId: claimed._id.toString(),
      customerId: claimed.customerId.toString(),
      restaurantId: claimed.restaurantId.toString(),
      latitude: initialCoords.latitude,
      longitude: initialCoords.longitude,
      accuracy: initialCoords.accuracy,
      recordedAt: initialCoords.recordedAt ?? acceptedAt,
      updatedAt: acceptedAt,
      ownerId: restaurant?.ownerId?.toString() ?? null
    });
  }
  emitRiderRequestPoolUpdate({
    deliveryId: claimed._id.toString(),
    event: "CLAIMED",
    updatedAt: acceptedAt.toISOString()
  });
  return publicDelivery(claimed.toObject(), orderAfterClaim, restaurant, history);
}

export async function releaseAcceptedAssignment(userId: string, assignmentId: string) {
  if (!mongoose.Types.ObjectId.isValid(assignmentId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Assignment ID is invalid.", ["assignmentId"]);
  }
  const profile = await requireActiveApprovedRiderProfile(userId);
  const history = await AssignmentHistory.findById(assignmentId).lean();
  if (!history) throw new RiderError(404, "NOT_FOUND", "Assignment was not found.");
  if (history.riderId.toString() !== profile._id.toString()) {
    throw new RiderError(403, "FORBIDDEN", "This assignment belongs to another rider.");
  }
  if (history.status === ASSIGNMENT_STATUS.RELEASED) {
    const reopened = await Delivery.exists({
      _id: history.deliveryId,
      isActive: true,
      assignmentStatus: ASSIGNMENT_STATUS.OPEN,
      assignedRiderId: { $exists: false }
    });
    if (reopened) return { assignmentId: history._id.toString(), assignmentStatus: ASSIGNMENT_STATUS.RELEASED };
  }
  if (history.status !== ASSIGNMENT_STATUS.ACCEPTED) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Only an accepted delivery can be released.");
  }

  const delivery = await Delivery.findOne({
    _id: history.deliveryId,
    isActive: true,
    assignedRiderId: profile._id,
    assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
    deliveryStatus: DELIVERY_STATUS.ACCEPTED,
    pickedUpAt: { $in: [null] },
    startedAt: { $in: [null] }
  }).lean();
  if (!delivery) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A delivery can only be released before pickup.");
  }
  const order = await Order.findById(delivery.orderId).select("status +cancellationLock").lean();
  if (!order || !ASSIGNABLE_ORDER_STATUSES.has(order.status) || order.cancellationLock) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This order is no longer eligible for reassignment.");
  }

  const releasedAt = new Date();
  const updated = await Delivery.findOneAndUpdate(
    {
      _id: delivery._id,
      isActive: true,
      assignedRiderId: profile._id,
      assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
      deliveryStatus: DELIVERY_STATUS.ACCEPTED,
      pickedUpAt: { $in: [null] },
      startedAt: { $in: [null] }
    },
    {
      $set: {
        assignmentStatus: ASSIGNMENT_STATUS.OPEN,
        deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
        assignmentExpiresAt: null,
        acceptedAt: null,
        riderLocationSharingEnabled: false,
        riderLocationConsentAt: null
      },
      $unset: { assignedRiderId: "", riderLocation: "", failureReason: "" },
      $inc: { version: 1 }
    },
    { new: true }
  );
  if (!updated) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The delivery changed before it could be released. Refresh and try again.");
  }

  const releaseReason = "Rider released the delivery before pickup.";
  const historyUpdate = await AssignmentHistory.collection.updateOne(
    { _id: history._id, status: ASSIGNMENT_STATUS.ACCEPTED },
    { $set: { status: ASSIGNMENT_STATUS.RELEASED, releasedAt, releaseReason, updatedAt: releasedAt } }
  );
  if (historyUpdate.modifiedCount !== 1) {
    await Delivery.updateOne(
      { _id: updated._id, deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT },
      {
        $set: {
          assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
          deliveryStatus: DELIVERY_STATUS.ACCEPTED,
          assignedRiderId: profile._id,
          acceptedAt: history.acceptedAt ?? releasedAt
        }
      }
    );
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The delivery could not be released because its assignment history changed. Refresh to see the latest status.");
  }
  await DeliveryHistory.create({
    deliveryId: updated._id,
    orderId: updated.orderId,
    previousStatus: DELIVERY_STATUS.ACCEPTED,
    newStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
    actorId: profile.userId,
    actorRole: "RIDER",
    at: releasedAt,
    reason: releaseReason
  });
  await releaseRiderIfIdle(profile._id);
  emitRiderRequestPoolUpdate({
    deliveryId: updated._id.toString(),
    event: "OPENED",
    updatedAt: releasedAt.toISOString()
  });
  emitCustomerDeliveryLocationCleared(updated.customerId.toString(), {
    orderId: updated.orderId.toString(),
    updatedAt: releasedAt.toISOString()
  });
  return { assignmentId: history._id.toString(), assignmentStatus: ASSIGNMENT_STATUS.RELEASED };
}

export async function acceptAssignment(userId: string, assignmentId: string, initialLocationInput?: unknown) {
  if (!mongoose.Types.ObjectId.isValid(assignmentId)) throw new RiderError(400, "VALIDATION_ERROR", "Assignment ID is invalid.", ["assignmentId"]);
  const initialCoords = initialLocationInput !== undefined ? parseCoordinates(initialLocationInput) : null;
  const [profile, history] = await Promise.all([
    requireActiveApprovedRiderProfile(userId),
    AssignmentHistory.findById(assignmentId)
  ]);
  if (!history) throw new RiderError(404, "NOT_FOUND", "Assignment was not found.");
  if (history.riderId.toString() !== profile._id.toString()) throw new RiderError(403, "FORBIDDEN", "This assignment belongs to another rider.");
  if (history.status !== ASSIGNMENT_STATUS.OFFERED) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This assignment is no longer available.");
  if (history.expiresAt.getTime() <= Date.now()) throw new RiderError(410, "ASSIGNMENT_EXPIRED", "This assignment offer has expired.");
  const orderBeforeAccept = await Order.findById(history.orderId).select("status +cancellationLock").lean();
  if (!orderBeforeAccept || !ASSIGNABLE_ORDER_STATUSES.has(orderBeforeAccept.status) || orderBeforeAccept.cancellationLock) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This order is no longer eligible for rider assignment.");
  }

  const acceptedAt = new Date();
  const acceptedHistory = await AssignmentHistory.collection.findOneAndUpdate(
    { _id: history._id, status: ASSIGNMENT_STATUS.OFFERED, expiresAt: { $gt: acceptedAt } },
    { $set: { status: ASSIGNMENT_STATUS.ACCEPTED, acceptedAt, updatedAt: acceptedAt } },
    { returnDocument: "after" }
  );
  if (!acceptedHistory) throw new RiderError(410, "ASSIGNMENT_EXPIRED", "This assignment offer has expired.");
  const delivery = await Delivery.findOneAndUpdate(
    {
      _id: history.deliveryId,
      isActive: true,
      assignedRiderId: profile._id,
      assignmentStatus: ASSIGNMENT_STATUS.OFFERED,
      assignmentExpiresAt: { $gt: acceptedAt }
    },
    {
      $set: {
        assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED,
        deliveryStatus: DELIVERY_STATUS.ACCEPTED,
        acceptedAt,
        ...(initialCoords ? {
          riderLocationSharingEnabled: true,
          riderLocationConsentAt: acceptedAt,
          riderLocation: {
            type: "Point",
            coordinates: [initialCoords.longitude, initialCoords.latitude],
            ...(initialCoords.accuracy !== undefined ? { accuracy: initialCoords.accuracy } : {}),
            ...(initialCoords.heading !== undefined ? { heading: initialCoords.heading } : {}),
            ...(initialCoords.speed !== undefined ? { speed: initialCoords.speed } : {}),
            recordedAt: initialCoords.recordedAt ?? acceptedAt,
            updatedAt: acceptedAt
          }
        } : {})
      },
      $inc: { version: 1 }
    },
    { new: true }
  );
  if (!delivery) {
    await AssignmentHistory.collection.updateOne(
      { _id: history._id, status: ASSIGNMENT_STATUS.ACCEPTED },
      { $set: { status: ASSIGNMENT_STATUS.OFFERED, acceptedAt: null } }
    );
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The assignment changed before it could be accepted.");
  }
  const [, order, restaurant] = await Promise.all([
    DeliveryHistory.create({
      deliveryId: delivery._id,
      orderId: delivery.orderId,
      previousStatus: DELIVERY_STATUS.OFFERED,
      newStatus: DELIVERY_STATUS.ACCEPTED,
      actorId: profile.userId,
      actorRole: "RIDER",
      at: acceptedAt
    }),
    Order.findById(delivery.orderId).select("status +cancellationLock branchName branchAddress branchLocation").lean(),
    Restaurant.findById(delivery.restaurantId).lean()
  ]);
  if (!order || !ASSIGNABLE_ORDER_STATUSES.has(order.status) || order.cancellationLock || !delivery.isActive) {
    await Promise.all([
      Delivery.updateOne(
        { _id: delivery._id, assignedRiderId: profile._id, assignmentStatus: ASSIGNMENT_STATUS.ACCEPTED },
        { $set: { assignmentStatus: ASSIGNMENT_STATUS.CANCELLED, deliveryStatus: DELIVERY_STATUS.CANCELLED, isActive: false }, $unset: { assignedRiderId: "", riderLocation: "" } }
      ),
      AssignmentHistory.collection.updateOne(
        { _id: history._id, status: ASSIGNMENT_STATUS.ACCEPTED },
        { $set: { status: ASSIGNMENT_STATUS.CANCELLED, cancelledAt: new Date() } }
      ),
      releaseRiderIfIdle(profile._id)
    ]);
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This order was cancelled while the assignment was being accepted.");
  }
  await Promise.all([
    notifySafely(`assignment-accepted:${history._id}`, () => notifyAssignmentAccepted(history._id)),
    initialCoords
      ? broadcastDeliveryLocation({
          orderId: delivery.orderId.toString(),
          deliveryId: delivery._id.toString(),
          customerId: delivery.customerId.toString(),
          restaurantId: delivery.restaurantId.toString(),
          latitude: initialCoords.latitude,
          longitude: initialCoords.longitude,
          accuracy: initialCoords.accuracy,
          recordedAt: initialCoords.recordedAt ?? acceptedAt,
          updatedAt: acceptedAt,
          ownerId: restaurant?.ownerId?.toString() ?? null
        })
      : Promise.resolve()
  ]);
  return publicDelivery(delivery.toObject(), order, restaurant, acceptedHistory);
}

export async function rejectAssignment(userId: string, assignmentId: string, reason?: string) {
  if (!mongoose.Types.ObjectId.isValid(assignmentId)) throw new RiderError(400, "VALIDATION_ERROR", "Assignment ID is invalid.", ["assignmentId"]);
  const [profile, history] = await Promise.all([
    requireActiveApprovedRiderProfile(userId),
    AssignmentHistory.findById(assignmentId)
  ]);
  if (!history) throw new RiderError(404, "NOT_FOUND", "Assignment was not found.");
  if (history.riderId.toString() !== profile._id.toString()) throw new RiderError(403, "FORBIDDEN", "This assignment belongs to another rider.");
  if (history.status !== ASSIGNMENT_STATUS.OFFERED) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This assignment is no longer available.");
  const order = await Order.findById(history.orderId).select("status +cancellationLock").lean();
  if (!order || !ASSIGNABLE_ORDER_STATUSES.has(order.status) || order.cancellationLock) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This order is no longer eligible for rider assignment.");
  }
  const validatedReason = reason?.trim();
  if (validatedReason !== undefined && (validatedReason.length < 5 || validatedReason.length > 1000)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Rejection reason must contain 5–1000 characters.", ["reason"]);
  }
  const rejectedAt = new Date();
  const delivery = await Delivery.findOneAndUpdate(
    { _id: history.deliveryId, isActive: true, assignedRiderId: profile._id, assignmentStatus: ASSIGNMENT_STATUS.OFFERED },
    {
      $set: {
        assignmentStatus: ASSIGNMENT_STATUS.PENDING,
        deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
        assignmentExpiresAt: null,
        failureReason: undefined,
        riderLocationSharingEnabled: false,
        riderLocationConsentAt: null
      },
      $unset: { assignedRiderId: "", riderLocation: "" },
      $inc: { version: 1 }
    },
    { new: true }
  );
  if (!delivery) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The assignment changed before it could be rejected.");
  await AssignmentHistory.collection.updateOne(
    { _id: history._id, status: ASSIGNMENT_STATUS.OFFERED },
    { $set: { status: ASSIGNMENT_STATUS.REJECTED, rejectedAt, updatedAt: rejectedAt, ...(validatedReason ? { rejectionReason: validatedReason } : {}) } }
  );
  await notifySafely(`assignment-rejected:${history._id}`, () => notifyAssignmentRejected(history._id));
  await releaseRiderIfIdle(profile._id);
  await initiateAssignment(delivery._id.toString());
  return {
    assignmentId: history._id.toString(),
    assignmentStatus: ASSIGNMENT_STATUS.REJECTED
  };
}

export async function processExpiredAssignments() {
  const expired = await Delivery.find({
    isActive: true,
    assignmentStatus: ASSIGNMENT_STATUS.OFFERED,
    assignmentExpiresAt: { $lte: new Date() }
  }).limit(100).lean();
  const results: Array<{ deliveryId: string; outcome: "OPEN" | "FAILED" }> = [];
  for (const delivery of expired) {
    try {
      const riderId = delivery.assignedRiderId;
      const timedOutAt = new Date();
      const released = await Delivery.findOneAndUpdate(
        { _id: delivery._id, isActive: true, assignmentStatus: ASSIGNMENT_STATUS.OFFERED, assignmentExpiresAt: { $lte: timedOutAt } },
        {
          $set: {
            assignmentStatus: ASSIGNMENT_STATUS.OPEN,
            deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
            assignmentExpiresAt: null,
            riderLocationSharingEnabled: false,
            riderLocationConsentAt: null
          },
          $unset: { assignedRiderId: "", riderLocation: "" },
          $inc: { version: 1 }
        },
        { new: true }
      );
      if (!released) continue;
      await AssignmentHistory.collection.updateMany(
        { deliveryId: released._id, status: ASSIGNMENT_STATUS.OFFERED },
        { $set: { status: ASSIGNMENT_STATUS.TIMED_OUT, timeoutAt: timedOutAt, updatedAt: timedOutAt } }
      );
      const expiredHistory = await AssignmentHistory.findOne({
        deliveryId: released._id,
        riderId,
        status: ASSIGNMENT_STATUS.TIMED_OUT
      }).sort({ timeoutAt: -1 }).select("_id").lean();
      if (expiredHistory) await notifySafely(`assignment-expired:${expiredHistory._id}`, () => notifyAssignmentExpired(expiredHistory._id));
      if (riderId) await releaseRiderIfIdle(riderId);
      emitRiderRequestPoolUpdate({
        deliveryId: released._id.toString(),
        event: "OPENED",
        updatedAt: timedOutAt.toISOString()
      });
      results.push({
        deliveryId: released._id.toString(),
        outcome: "OPEN"
      });
    } catch {
      results.push({ deliveryId: delivery._id.toString(), outcome: "FAILED" });
    }
  }
  return results;
}

export async function processPendingAssignments(limit = 20) {
  const hasOnlineRider = await RiderProfile.exists({
    status: "APPROVED",
    availabilityStatus: "ONLINE"
  });
  if (!hasOnlineRider) return [];

  const pendingDeliveries = await Delivery.find({
    isActive: true,
    deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
    assignmentStatus: ASSIGNMENT_STATUS.PENDING,
    assignmentAttemptCount: { $lt: MAX_AUTOMATIC_ASSIGNMENT_ATTEMPTS }
  })
    .sort({ createdAt: 1 })
    .limit(limit)
    .select("_id orderId")
    .lean();

  if (pendingDeliveries.length === 0) return [];
  const orders = await Order.find({
    _id: { $in: pendingDeliveries.map((d) => d.orderId) },
    type: "DELIVERY",
    status: { $in: ["ACCEPTED", "PREPARING", "READY"] }
  })
    .select("_id cancellationLock")
    .lean();
  const readyOrderIds = new Set(
    orders.filter((order) => !order.cancellationLock).map((order) => order._id.toString())
  );

  const assigned: Array<{ deliveryId: string; assignmentStatus: string }> = [];
  for (const delivery of pendingDeliveries) {
    if (!readyOrderIds.has(delivery.orderId.toString())) continue;
    try {
      const offer = await initiateAssignment(delivery._id.toString());
      if (offer.assignmentStatus === ASSIGNMENT_STATUS.OFFERED) {
        assigned.push({ deliveryId: delivery._id.toString(), assignmentStatus: offer.assignmentStatus });
      }
    } catch {
      // Skip deliveries that changed state concurrently.
    }
  }
  return assigned;
}

export async function releaseDeliveryCapacity(deliveryId: string, terminalStatus: "DELIVERED" | "FAILED" | "CANCELLED", failureReason?: string) {
  if (!mongoose.Types.ObjectId.isValid(deliveryId)) throw new RiderError(400, "VALIDATION_ERROR", "Delivery ID is invalid.", ["deliveryId"]);
  const delivery = await Delivery.findById(deliveryId).select("+riderLocation");
  if (!delivery) throw new RiderError(404, "NOT_FOUND", "Delivery was not found.");
  const riderId = delivery.assignedRiderId;
  const now = new Date();
  const updated = await Delivery.findOneAndUpdate(
    { _id: delivery._id, isActive: true, version: delivery.version },
    {
      $set: {
        deliveryStatus: terminalStatus,
        assignmentStatus: terminalStatus === "CANCELLED" ? ASSIGNMENT_STATUS.CANCELLED : delivery.assignmentStatus,
        isActive: false,
        assignmentExpiresAt: null,
        cancelledAt: terminalStatus === "CANCELLED" ? now : delivery.cancelledAt,
        deliveredAt: terminalStatus === "DELIVERED" ? now : delivery.deliveredAt,
        failureReason: failureReason?.trim() || delivery.failureReason,
        riderLocationSharingEnabled: false,
        riderLocationConsentAt: null
      },
      $unset: { assignedRiderId: "", riderLocation: "" },
      $inc: { version: 1 }
    },
    { new: true }
  );
  if (!updated) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Delivery changed before terminal state could be applied.");
  emitCustomerDeliveryLocationCleared(updated.customerId.toString(), {
    orderId: updated.orderId.toString(),
    updatedAt: now.toISOString()
  });
  if (riderId) await releaseRiderIfIdle(riderId);
  return updated;
}

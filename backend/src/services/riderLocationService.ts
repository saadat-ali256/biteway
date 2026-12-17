import mongoose from "mongoose";
import { DELIVERY_STATUS } from "../constants/deliveryStatus";
import { Delivery } from "../models/Delivery";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { RiderError } from "../utils/riderErrors";
import { requireActiveApprovedRiderProfile } from "./riderEligibilityService";
import {
  emitAdminDeliveryLocation,
  emitAdminDeliveryLocationCleared,
  emitCustomerDeliveryLocation,
  emitCustomerDeliveryLocationCleared,
  emitOwnerDeliveryLocation,
  emitOwnerDeliveryLocationCleared
} from "./notificationSocket";

type RiderCoordinates = { latitude: number; longitude: number };

const locationUpdateIntervalMs = 3_000;
const terminalDeliveryStatuses = [
  DELIVERY_STATUS.DELIVERED,
  DELIVERY_STATUS.FAILED,
  DELIVERY_STATUS.CANCELLED
] as const;

function parseCoordinates(input: unknown): RiderCoordinates {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Location must be a JSON object.");
  }
  const record = input as Record<string, unknown>;
  const unsupported = Object.keys(record).filter((key) => key !== "latitude" && key !== "longitude");
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Location contains unsupported fields.", unsupported);
  if (typeof record.latitude !== "number" || !Number.isFinite(record.latitude) || record.latitude < -90 || record.latitude > 90) {
    throw new RiderError(400, "VALIDATION_ERROR", "Latitude must be between -90 and 90.", ["latitude"]);
  }
  if (typeof record.longitude !== "number" || !Number.isFinite(record.longitude) || record.longitude < -180 || record.longitude > 180) {
    throw new RiderError(400, "VALIDATION_ERROR", "Longitude must be between -180 and 180.", ["longitude"]);
  }
  return { latitude: record.latitude, longitude: record.longitude };
}

function activeAvailability(status: string | undefined): boolean {
  return status === "ONLINE";
}

export async function setRiderAvailabilityLocationConsent(userId: string, enabled: boolean) {
  const profile = await requireActiveApprovedRiderProfile(userId);
  if (enabled && !activeAvailability(profile.availabilityStatus)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Go online before enabling availability location sharing.");
  }
  const consentAt = enabled ? new Date() : null;
  const updated = await RiderProfile.findOneAndUpdate(
    {
      _id: profile._id,
      userId,
      status: "APPROVED",
      ...(enabled ? { availabilityStatus: "ONLINE" } : {})
    },
    enabled
      ? { $set: { availabilityLocationSharingEnabled: true, availabilityLocationConsentAt: consentAt } }
      : {
          $set: {
            availabilityLocationSharingEnabled: false,
            availabilityLocationConsentAt: null,
            locationSharingEnabled: false,
            locationSharingConsentAt: null
          },
          $unset: { availabilityLocation: "", currentLocation: "" }
        },
    { new: true, runValidators: true }
  ).select("availabilityLocationSharingEnabled");
  if (!updated) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Rider status changed before availability location consent could be saved.");
  return { availabilityLocationSharingEnabled: updated.availabilityLocationSharingEnabled === true };
}

export const setRiderLocationConsent = setRiderAvailabilityLocationConsent;

export async function updateRiderAvailabilityLocation(userId: string, input: unknown) {
  const { latitude, longitude } = parseCoordinates(input);
  const profile = await requireActiveApprovedRiderProfile(userId);
  if (!profile.availabilityLocationSharingEnabled || !(profile.availabilityLocationConsentAt instanceof Date)) {
    throw new RiderError(403, "FORBIDDEN", "Enable availability location sharing before sending location updates.", ["availabilityLocationSharingEnabled"]);
  }
  if (!activeAvailability(profile.availabilityStatus)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Availability location is accepted only while the rider is online.");
  }

  const now = new Date();
  const latest = await RiderProfile.findById(profile._id).select("+availabilityLocation").lean();
  if (!latest) throw new RiderError(404, "NOT_FOUND", "Rider profile was not found.");
  if (latest.availabilityLocation?.updatedAt && now.getTime() - latest.availabilityLocation.updatedAt.getTime() < locationUpdateIntervalMs) {
    return { updatedAt: latest.availabilityLocation.updatedAt };
  }

  const updated = await RiderProfile.findOneAndUpdate(
    {
      _id: profile._id,
      status: "APPROVED",
      availabilityLocationSharingEnabled: true,
      availabilityLocationConsentAt: { $type: "date" },
      availabilityStatus: "ONLINE",
      $or: [
        { "availabilityLocation.updatedAt": { $exists: false } },
        { "availabilityLocation.updatedAt": { $lte: new Date(now.getTime() - locationUpdateIntervalMs) } }
      ]
    },
    { $set: { availabilityLocation: { type: "Point", coordinates: [longitude, latitude], updatedAt: now } } },
    { new: true }
  ).select("+availabilityLocation");
  if (!updated?.availabilityLocation?.updatedAt) {
    const latestAfterRace = await RiderProfile.findById(profile._id)
      .select("status availabilityStatus availabilityLocationSharingEnabled availabilityLocationConsentAt +availabilityLocation")
      .lean();
    if (
      latestAfterRace?.status === "APPROVED"
      && latestAfterRace.availabilityLocationSharingEnabled
      && latestAfterRace.availabilityLocationConsentAt instanceof Date
      && activeAvailability(latestAfterRace.availabilityStatus)
      && latestAfterRace.availabilityLocation?.updatedAt
      && now.getTime() - latestAfterRace.availabilityLocation.updatedAt.getTime() < locationUpdateIntervalMs
    ) {
      return { updatedAt: latestAfterRace.availabilityLocation.updatedAt };
    }
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Rider consent or availability changed before the location could be saved.");
  }
  return { updatedAt: updated.availabilityLocation.updatedAt };
}

export async function setRiderDeliveryLocationConsent(userId: string, deliveryId: string, enabled: boolean) {
  if (!mongoose.Types.ObjectId.isValid(deliveryId)) throw new RiderError(400, "VALIDATION_ERROR", "Delivery ID is invalid.", ["deliveryId"]);
  const profile = await requireActiveApprovedRiderProfile(userId);
  const deliveryFilter = {
    _id: deliveryId,
    assignedRiderId: profile._id,
    isActive: true,
    assignmentStatus: "ACCEPTED" as const,
    deliveryStatus: { $nin: terminalDeliveryStatuses }
  };
  const delivery = await Delivery.findOne(deliveryFilter).select("+riderLocation").lean();
  if (!delivery) throw new RiderError(404, "NOT_FOUND", "Active delivery was not found.");
  if (enabled && profile.availabilityStatus !== "BUSY") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "An accepted active delivery is required for order location sharing.");
  }
  const consentAt = enabled ? new Date() : null;
  const updated = await Delivery.findOneAndUpdate(
    deliveryFilter,
    enabled
      ? { $set: { riderLocationSharingEnabled: true, riderLocationConsentAt: consentAt } }
      : {
          $set: { riderLocationSharingEnabled: false, riderLocationConsentAt: null },
          $unset: { riderLocation: "" }
        },
    { new: true }
  );
  if (!updated) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Delivery status changed before location consent could be saved.");
  if (!enabled && (delivery.riderLocationSharingEnabled || delivery.riderLocation)) {
    const clearedAt = new Date().toISOString();
    emitCustomerDeliveryLocationCleared(delivery.customerId.toString(), {
      orderId: delivery.orderId.toString(),
      updatedAt: clearedAt
    });
    emitAdminDeliveryLocationCleared({
      orderId: delivery.orderId.toString(),
      deliveryId: delivery._id.toString(),
      updatedAt: clearedAt
    });
    const restaurant = await Restaurant.findById(delivery.restaurantId).select("ownerId").lean();
    if (restaurant?.ownerId) {
      emitOwnerDeliveryLocationCleared(restaurant.ownerId.toString(), {
        orderId: delivery.orderId.toString(),
        deliveryId: delivery._id.toString(),
        updatedAt: clearedAt
      });
    }
  }
  return { riderLocationSharingEnabled: updated.riderLocationSharingEnabled === true };
}

export async function updateRiderDeliveryLocation(userId: string, deliveryId: string, input: unknown) {
  const { latitude, longitude } = parseCoordinates(input);
  if (!mongoose.Types.ObjectId.isValid(deliveryId)) throw new RiderError(400, "VALIDATION_ERROR", "Delivery ID is invalid.", ["deliveryId"]);
  const profile = await requireActiveApprovedRiderProfile(userId);
  if (profile.availabilityStatus !== "BUSY") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Order location is accepted only while the rider is assigned to an active delivery.");
  }
  const filter = {
    _id: deliveryId,
    assignedRiderId: profile._id,
    isActive: true,
    assignmentStatus: "ACCEPTED" as const,
    deliveryStatus: { $nin: terminalDeliveryStatuses },
    riderLocationSharingEnabled: true,
    riderLocationConsentAt: { $type: "date" as const }
  };
  const latest = await Delivery.findOne(filter).select("+riderLocation").lean();
  if (!latest) throw new RiderError(403, "FORBIDDEN", "This active delivery is not authorized for rider location sharing.");
  const now = new Date();
  if (latest.riderLocation?.updatedAt && now.getTime() - latest.riderLocation.updatedAt.getTime() < locationUpdateIntervalMs) {
    return { updatedAt: latest.riderLocation.updatedAt };
  }

  const updated = await Delivery.findOneAndUpdate(
    {
      ...filter,
      updatedAt: latest.updatedAt,
      $or: [
        { "riderLocation.updatedAt": { $exists: false } },
        { "riderLocation.updatedAt": { $lte: new Date(now.getTime() - locationUpdateIntervalMs) } }
      ]
    },
    {
      $set: { riderLocation: { type: "Point", coordinates: [longitude, latitude], updatedAt: now } },
      $inc: { version: 1 }
    },
    { new: true }
  ).select("+riderLocation");
  if (!updated?.riderLocation?.updatedAt) {
    const latestAfterRace = await Delivery.findOne(filter).select("+riderLocation").lean();
    if (latestAfterRace?.riderLocation?.updatedAt && now.getTime() - latestAfterRace.riderLocation.updatedAt.getTime() < locationUpdateIntervalMs) {
      return { updatedAt: latestAfterRace.riderLocation.updatedAt };
    }
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Delivery status or rider consent changed before the location could be saved.");
  }

  const updatedAtIso = updated.riderLocation.updatedAt.toISOString();
  emitCustomerDeliveryLocation(updated.customerId.toString(), {
    orderId: updated.orderId.toString(),
    latitude,
    longitude,
    updatedAt: updatedAtIso
  });
  emitAdminDeliveryLocation({
    orderId: updated.orderId.toString(),
    deliveryId: updated._id.toString(),
    latitude,
    longitude,
    updatedAt: updatedAtIso
  });
  const restaurant = await Restaurant.findById(updated.restaurantId).select("ownerId").lean();
  if (restaurant?.ownerId) {
    emitOwnerDeliveryLocation(restaurant.ownerId.toString(), {
      orderId: updated.orderId.toString(),
      deliveryId: updated._id.toString(),
      latitude,
      longitude,
      updatedAt: updatedAtIso
    });
  }
  return { updatedAt: updated.riderLocation.updatedAt };
}

export async function updateRiderLocation(userId: string, input: unknown) {
  const profile = await requireActiveApprovedRiderProfile(userId);
  const activeDelivery = await Delivery.findOne({
    assignedRiderId: profile._id,
    isActive: true,
    assignmentStatus: "ACCEPTED",
    deliveryStatus: { $nin: terminalDeliveryStatuses }
  }).select("_id").lean();
  if (activeDelivery) return updateRiderDeliveryLocation(userId, activeDelivery._id.toString(), input);
  return updateRiderAvailabilityLocation(userId, input);
}

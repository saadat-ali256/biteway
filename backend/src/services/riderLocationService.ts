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
  emitOrderDeliveryLocation,
  emitOrderDeliveryLocationCleared,
  emitOwnerDeliveryLocation,
  emitOwnerDeliveryLocationCleared
} from "./notificationSocket";

export type RiderCoordinates = {
  latitude: number;
  longitude: number;
  accuracy?: number;
  heading?: number;
  speed?: number;
  recordedAt?: Date;
};

const locationUpdateIntervalMs = 3_000;
const terminalDeliveryStatuses = [
  DELIVERY_STATUS.DELIVERED,
  DELIVERY_STATUS.FAILED,
  DELIVERY_STATUS.CANCELLED
] as const;

export function parseCoordinates(input: unknown): RiderCoordinates {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Location must be a JSON object.");
  }
  const record = input as Record<string, unknown>;
  const allowed = new Set(["latitude", "longitude", "accuracy", "heading", "speed", "recordedAt"]);
  const unsupported = Object.keys(record).filter((key) => !allowed.has(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Location contains unsupported fields.", unsupported);
  if (typeof record.latitude !== "number" || !Number.isFinite(record.latitude) || record.latitude < -90 || record.latitude > 90) {
    throw new RiderError(400, "VALIDATION_ERROR", "Latitude must be between -90 and 90.", ["latitude"]);
  }
  if (typeof record.longitude !== "number" || !Number.isFinite(record.longitude) || record.longitude < -180 || record.longitude > 180) {
    throw new RiderError(400, "VALIDATION_ERROR", "Longitude must be between -180 and 180.", ["longitude"]);
  }
  let accuracy: number | undefined;
  if (record.accuracy !== undefined && record.accuracy !== null) {
    if (typeof record.accuracy !== "number" || !Number.isFinite(record.accuracy) || record.accuracy < 0 || record.accuracy > 5000) {
      throw new RiderError(400, "VALIDATION_ERROR", "GPS accuracy must be a finite value between 0 and 5000 meters.", ["accuracy"]);
    }
    accuracy = Math.round(record.accuracy);
  }
  let heading: number | undefined;
  if (record.heading !== undefined && record.heading !== null) {
    if (typeof record.heading !== "number" || !Number.isFinite(record.heading) || record.heading < 0 || record.heading > 360) {
      throw new RiderError(400, "VALIDATION_ERROR", "Heading must be between 0 and 360 degrees.", ["heading"]);
    }
    heading = record.heading;
  }
  let speed: number | undefined;
  if (record.speed !== undefined && record.speed !== null) {
    if (typeof record.speed !== "number" || !Number.isFinite(record.speed) || record.speed < 0 || record.speed > 150) {
      throw new RiderError(400, "VALIDATION_ERROR", "Speed must be valid.", ["speed"]);
    }
    speed = record.speed;
  }
  let recordedAt: Date | undefined;
  if (record.recordedAt !== undefined && record.recordedAt !== null) {
    const parsedDate = record.recordedAt instanceof Date ? record.recordedAt : new Date(String(record.recordedAt));
    if (Number.isNaN(parsedDate.getTime())) {
      throw new RiderError(400, "VALIDATION_ERROR", "recordedAt must be a valid timestamp.", ["recordedAt"]);
    }
    const diffMs = Date.now() - parsedDate.getTime();
    if (diffMs < -5 * 60_000 || diffMs > 5 * 60_000) {
      throw new RiderError(400, "VALIDATION_ERROR", "GPS timestamp is stale or invalid.", ["recordedAt"]);
    }
    recordedAt = parsedDate;
  }
  return {
    latitude: record.latitude,
    longitude: record.longitude,
    ...(accuracy !== undefined ? { accuracy } : {}),
    ...(heading !== undefined ? { heading } : {}),
    ...(speed !== undefined ? { speed } : {}),
    ...(recordedAt !== undefined ? { recordedAt } : {})
  };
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
  const { latitude, longitude, accuracy, heading, speed, recordedAt } = parseCoordinates(input);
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
    {
      $set: {
        availabilityLocation: {
          type: "Point",
          coordinates: [longitude, latitude],
          ...(accuracy !== undefined ? { accuracy } : {}),
          ...(heading !== undefined ? { heading } : {}),
          ...(speed !== undefined ? { speed } : {}),
          recordedAt: recordedAt ?? now,
          updatedAt: now
        }
      }
    },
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
    emitOrderDeliveryLocationCleared(delivery.orderId.toString(), {
      orderId: delivery.orderId.toString(),
      deliveryId: delivery._id.toString(),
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

export async function broadcastDeliveryLocation(params: {
  orderId: string;
  deliveryId: string;
  customerId: string;
  restaurantId: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  recordedAt?: Date | null;
  updatedAt: Date;
  ownerId?: string | null;
}): Promise<void> {
  const updatedAtIso = params.updatedAt.toISOString();
  const recordedAtIso = params.recordedAt ? params.recordedAt.toISOString() : updatedAtIso;
  const locationPayload = {
    orderId: params.orderId,
    deliveryId: params.deliveryId,
    latitude: params.latitude,
    longitude: params.longitude,
    ...(params.accuracy !== undefined ? { accuracy: params.accuracy } : {}),
    recordedAt: recordedAtIso,
    updatedAt: updatedAtIso
  };
  emitCustomerDeliveryLocation(params.customerId, locationPayload);
  emitOrderDeliveryLocation(params.orderId, locationPayload);
  emitAdminDeliveryLocation({
    orderId: params.orderId,
    deliveryId: params.deliveryId,
    latitude: params.latitude,
    longitude: params.longitude,
    updatedAt: updatedAtIso
  });
  let ownerId = params.ownerId;
  if (ownerId === undefined) {
    const restaurant = await Restaurant.findById(params.restaurantId).select("ownerId").lean();
    ownerId = restaurant?.ownerId?.toString() ?? null;
  }
  if (ownerId) {
    emitOwnerDeliveryLocation(ownerId, {
      orderId: params.orderId,
      deliveryId: params.deliveryId,
      latitude: params.latitude,
      longitude: params.longitude,
      updatedAt: updatedAtIso
    });
  }
}

export async function updateRiderDeliveryLocation(userId: string, deliveryId: string, input: unknown) {
  const { latitude, longitude, accuracy, heading, speed, recordedAt } = parseCoordinates(input);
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
      $set: {
        riderLocation: {
          type: "Point",
          coordinates: [longitude, latitude],
          ...(accuracy !== undefined ? { accuracy } : {}),
          ...(heading !== undefined ? { heading } : {}),
          ...(speed !== undefined ? { speed } : {}),
          recordedAt: recordedAt ?? now,
          updatedAt: now
        }
      },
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

  await broadcastDeliveryLocation({
    orderId: updated.orderId.toString(),
    deliveryId: updated._id.toString(),
    customerId: updated.customerId.toString(),
    restaurantId: updated.restaurantId.toString(),
    latitude,
    longitude,
    accuracy,
    recordedAt: updated.riderLocation.recordedAt,
    updatedAt: updated.riderLocation.updatedAt
  });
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

import mongoose from "mongoose";
import { Delivery } from "../models/Delivery";
import { LocationAuditLog } from "../models/LocationAuditLog";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import {
  PLATFORM_MAX_DELIVERY_RADIUS_KM,
  effectiveDeliveryRadiusKm,
  fromGeoJsonPoint,
  haversineKm,
  resolveRestaurantDeliveryEligibility,
  roundDistanceKm,
  validateLatLng
} from "../utils/geospatial";
import { RiderError } from "../utils/riderErrors";

const GPS_STALE_AFTER_MS = 90 * 1000;

function gpsFreshness(updatedAt: Date | null | undefined, nowMs: number): "LIVE" | "STALE" | "UNAVAILABLE" {
  if (!(updatedAt instanceof Date)) return "UNAVAILABLE";
  return nowMs - updatedAt.getTime() <= GPS_STALE_AFTER_MS ? "LIVE" : "STALE";
}

export async function getAdminLocationMonitoring() {
  const now = new Date();
  const nowMs = now.getTime();

  const [restaurants, riderProfiles, activeDeliveries, auditLogs] = await Promise.all([
    Restaurant.find({ status: { $in: ["PENDING", "APPROVED", "ACTIVE"] } })
      .select("_id name status address location deliveryCoverageKm deliveryArea isAvailable branches locationUpdatedAt updatedAt")
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean(),
    RiderProfile.find({ status: "APPROVED" })
      .select("_id userId name availabilityStatus vehicleType vehicleMakeModel availabilityLocationSharingEnabled availabilityLocationConsentAt +availabilityLocation")
      .lean(),
    Delivery.find({
      isActive: true,
      deliveryStatus: { $nin: ["DELIVERED", "FAILED", "CANCELLED"] }
    })
      .select("_id orderId restaurantId customerId assignedRiderId deliveryStatus assignmentStatus riderLocationSharingEnabled riderLocationConsentAt +riderLocation deliveryAddressSnapshot updatedAt")
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean(),
    LocationAuditLog.find()
      .sort({ at: -1 })
      .limit(50)
      .lean()
  ]);

  const orderIds = activeDeliveries.map((d) => d.orderId);
  const riderUserIds = riderProfiles.map((r) => r.userId);
  const auditUserIds = auditLogs.map((a) => a.actorId);
  const auditRestIds = auditLogs.map((a) => a.restaurantId);

  const [orders, users, auditRestaurants] = await Promise.all([
    orderIds.length
      ? Order.find({ _id: { $in: orderIds } })
          .select("_id status branchId branchName branchAddress branchLocation deliveryAddressSnapshot deliveryDistanceKm deliveryRadiusKm")
          .lean()
      : [],
    User.find({ _id: { $in: [...new Set([...riderUserIds, ...auditUserIds])] } })
      .select("_id name email status role")
      .lean(),
    auditRestIds.length
      ? Restaurant.find({ _id: { $in: [...new Set(auditRestIds)] } }).select("_id name").lean()
      : []
  ]);

  const orderMap = new Map(orders.map((o) => [o._id.toString(), o]));
  const userMap = new Map(users.map((u) => [u._id.toString(), u]));
  const restaurantNameMap = new Map(auditRestaurants.map((r) => [r._id.toString(), r.name]));
  const restaurantObjMap = new Map(restaurants.map((r) => [r._id.toString(), r]));
  const activeDeliveryByRider = new Map(
    activeDeliveries
      .filter((d) => d.assignedRiderId)
      .map((d) => [d.assignedRiderId!.toString(), d])
  );

  const serializedRestaurants = restaurants.map((restaurant: any) => {
    const coords = fromGeoJsonPoint(restaurant.location);
    const branches = Array.isArray(restaurant.branches)
      ? restaurant.branches.map((branch: any) => {
          const bCoords = fromGeoJsonPoint(branch.location);
          const effectiveKm = effectiveDeliveryRadiusKm(branch.deliveryRadiusKm ?? restaurant.deliveryCoverageKm);
          return {
            id: branch._id.toString(),
            name: branch.name,
            address: branch.address,
            isActive: branch.isActive !== false,
            deliveryRadiusKm: effectiveKm,
            location: bCoords,
            locationUpdatedAt: branch.locationUpdatedAt ?? branch.updatedAt ?? null,
            hasValidCoordinates: Boolean(bCoords)
          };
        })
      : [];
    const configuredKm = restaurant.deliveryCoverageKm ?? PLATFORM_MAX_DELIVERY_RADIUS_KM;
    const issues: string[] = [];
    if (!coords) issues.push("Missing main restaurant coordinates");
    if (configuredKm > PLATFORM_MAX_DELIVERY_RADIUS_KM) {
      issues.push(`Configured radius (${configuredKm} km) exceeds 5 km cap (clamped to ${PLATFORM_MAX_DELIVERY_RADIUS_KM} km)`);
    }
    const unmappedBranches = branches.filter((b: any) => b.isActive && !b.hasValidCoordinates).length;
    if (unmappedBranches > 0) issues.push(`${unmappedBranches} active branch(es) missing coordinates`);

    return {
      id: restaurant._id.toString(),
      name: restaurant.name,
      status: restaurant.status,
      address: restaurant.address,
      isAvailable: restaurant.isAvailable !== false,
      effectiveDeliveryRadiusKm: effectiveDeliveryRadiusKm(configuredKm),
      configuredDeliveryCoverageKm: configuredKm,
      location: coords,
      locationUpdatedAt: restaurant.locationUpdatedAt ?? restaurant.updatedAt ?? null,
      branches,
      issues
    };
  });

  const serializedRiders = riderProfiles.map((rider: any) => {
    const account = userMap.get(rider.userId.toString());
    const activeDel = activeDeliveryByRider.get(rider._id.toString());
    const livePoint = activeDel?.riderLocation?.coordinates?.length === 2
      ? activeDel.riderLocation
      : rider.availabilityLocation?.coordinates?.length === 2
        ? rider.availabilityLocation
        : null;
    const updatedAt = livePoint?.updatedAt instanceof Date ? livePoint.updatedAt : null;
    const coords = livePoint?.coordinates?.length === 2
      ? { latitude: livePoint.coordinates[1], longitude: livePoint.coordinates[0] }
      : null;

    return {
      id: rider._id.toString(),
      name: rider.name,
      accountStatus: account?.status ?? "UNKNOWN",
      availabilityStatus: rider.availabilityStatus,
      vehicleType: rider.vehicleType ?? null,
      vehicleMakeModel: rider.vehicleMakeModel ?? null,
      gpsFreshness: gpsFreshness(updatedAt, nowMs),
      accuracy: livePoint?.accuracy ?? null,
      updatedAt: updatedAt ? updatedAt.toISOString() : null,
      location: coords,
      activeOrderId: activeDel?.orderId?.toString() ?? null,
      activeDeliveryStatus: activeDel?.deliveryStatus ?? null
    };
  });

  const serializedOrders = activeDeliveries.map((delivery: any) => {
    const order = orderMap.get(delivery.orderId.toString());
    const rest = restaurantObjMap.get(delivery.restaurantId.toString());
    const riderLocUpdatedAt = delivery.riderLocation?.updatedAt instanceof Date ? delivery.riderLocation.updatedAt : null;
    const snap = order?.deliveryAddressSnapshot ?? delivery.deliveryAddressSnapshot;
    const customerCoords =
      typeof snap?.latitude === "number" && typeof snap?.longitude === "number"
        ? { latitude: snap.latitude, longitude: snap.longitude }
        : null;
    const pickupCoords =
      order?.branchLocation?.latitude != null && order?.branchLocation?.longitude != null
        ? { latitude: order.branchLocation.latitude, longitude: order.branchLocation.longitude }
        : fromGeoJsonPoint(rest?.location);
    const issues: string[] = [];
    if (!customerCoords) issues.push("Missing order-time customer coordinates");
    if (!pickupCoords) issues.push("Missing restaurant/branch coordinates");
    if (delivery.assignmentStatus === "ACCEPTED" && gpsFreshness(riderLocUpdatedAt, nowMs) !== "LIVE") {
      issues.push("Rider GPS is stale or unavailable");
    }

    return {
      orderId: delivery.orderId.toString(),
      deliveryId: delivery._id.toString(),
      orderReference: delivery.orderId.toString().slice(-8).toUpperCase(),
      orderStatus: order?.status ?? null,
      deliveryStatus: delivery.deliveryStatus,
      assignmentStatus: delivery.assignmentStatus,
      trackingStage:
        ["PICKED_UP", "OUT_FOR_DELIVERY"].includes(delivery.deliveryStatus)
          ? "STAGE_B_TO_CUSTOMER"
          : delivery.deliveryStatus === "ACCEPTED"
            ? "STAGE_A_TO_RESTAURANT"
            : "AWAITING_ASSIGNMENT",
      gpsFreshness: gpsFreshness(riderLocUpdatedAt, nowMs),
      restaurantName: order?.branchName || rest?.name || "Restaurant",
      pickupLocation: pickupCoords,
      deliveryLocation: customerCoords,
      deliveryDistanceKm: order?.deliveryDistanceKm ?? null,
      deliveryRadiusKm: order?.deliveryRadiusKm ?? null,
      issues
    };
  });

  const serializedAudits = auditLogs.map((entry: any) => {
    const actor = userMap.get(entry.actorId.toString());
    return {
      id: entry._id.toString(),
      restaurantId: entry.restaurantId.toString(),
      restaurantName: restaurantNameMap.get(entry.restaurantId.toString()) ?? "Restaurant",
      branchId: entry.branchId ? entry.branchId.toString() : null,
      branchName: entry.branchName ?? null,
      action: entry.action,
      actorRole: entry.actorRole,
      actorName: actor?.name ?? actor?.email ?? "Staff",
      previousAddress: entry.previousAddress ?? null,
      newAddress: entry.newAddress ?? null,
      previousLocation: entry.previousLocation?.latitude != null ? entry.previousLocation : null,
      newLocation: entry.newLocation?.latitude != null ? entry.newLocation : null,
      previousRadiusKm: entry.previousRadiusKm ?? null,
      newRadiusKm: entry.newRadiusKm ?? null,
      source: entry.source ?? "MANUAL",
      at: entry.at
    };
  });

  return {
    generatedAt: now.toISOString(),
    platformMaxDeliveryRadiusKm: PLATFORM_MAX_DELIVERY_RADIUS_KM,
    restaurants: serializedRestaurants,
    riders: serializedRiders,
    activeOrders: serializedOrders,
    auditLogs: serializedAudits
  };
}

export async function inspectRestaurantLocationEligibility(
  restaurantId: string,
  rawLat: unknown,
  rawLng: unknown
) {
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Restaurant ID is invalid.", ["restaurantId"]);
  }
  const customerPoint = validateLatLng(rawLat, rawLng);
  const restaurant = await Restaurant.findById(restaurantId)
    .select("_id name status address location deliveryCoverageKm isAvailable branches")
    .lean();
  if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Restaurant was not found.");

  const overall = resolveRestaurantDeliveryEligibility(restaurant, customerPoint);
  const mainCoords = fromGeoJsonPoint(restaurant.location);
  const mainRadius = effectiveDeliveryRadiusKm(restaurant.deliveryCoverageKm);
  const mainDistance = mainCoords ? roundDistanceKm(haversineKm(customerPoint, mainCoords)) : null;

  const branchEvaluations = (restaurant.branches ?? []).map((b: any) => {
    const bCoords = fromGeoJsonPoint(b.location);
    const bRadius = effectiveDeliveryRadiusKm(b.deliveryRadiusKm ?? restaurant.deliveryCoverageKm);
    const bDistance = bCoords ? roundDistanceKm(haversineKm(customerPoint, bCoords)) : null;
    return {
      branchId: b._id.toString(),
      name: b.name,
      isActive: b.isActive !== false,
      location: bCoords,
      effectiveRadiusKm: bRadius,
      distanceKm: bDistance,
      eligible: b.isActive !== false && bDistance !== null && bDistance <= bRadius
    };
  });

  return {
    restaurantId: restaurant._id.toString(),
    restaurantName: restaurant.name,
    status: restaurant.status,
    isAvailable: restaurant.isAvailable !== false,
    customerPoint,
    overallEligibility: overall,
    mainLocationEvaluation: {
      location: mainCoords,
      effectiveRadiusKm: mainRadius,
      distanceKm: mainDistance,
      eligible: mainDistance !== null && mainDistance <= mainRadius
    },
    branchEvaluations
  };
}

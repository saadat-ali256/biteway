import mongoose from "mongoose";
import { LocationAuditLog } from "../models/LocationAuditLog";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { AuthError } from "../utils/authErrors";
import {
  effectiveDeliveryRadiusKm,
  fromGeoJsonPoint,
  PLATFORM_MAX_DELIVERY_RADIUS_KM,
  PLATFORM_MIN_DELIVERY_RADIUS_KM,
  haversineKm as sharedHaversineKm,
  type LatLng
} from "../utils/geospatial";
import { RiderError } from "../utils/riderErrors";

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return sharedHaversineKm({ latitude: lat1, longitude: lon1 }, { latitude: lat2, longitude: lon2 });
}

export interface NearestBranchSelection {
  branchId: mongoose.Types.ObjectId | null;
  branchName: string;
  branchAddress: string;
  branchLocation?: { latitude: number; longitude: number };
  effectiveRadiusKm: number;
  distanceKm?: number;
}

export function selectNearestBranchForCustomer(
  restaurant: any,
  customerCoords?: LatLng | null,
  preferredBranchId?: string | null
): NearestBranchSelection {
  const branches = Array.isArray(restaurant.branches) ? restaurant.branches : [];
  if (preferredBranchId) {
    const branch = branches.find((item: any) => String(item._id ?? "") === String(preferredBranchId));
    if (!branch) {
      throw new RiderError(404, "NOT_FOUND", "Selected restaurant branch was not found.");
    }
    if (branch.isActive === false) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The selected restaurant branch is currently unavailable.");
    }
    const coords = fromGeoJsonPoint(branch.location);
    const effectiveRadiusKm = effectiveDeliveryRadiusKm(branch.deliveryRadiusKm ?? restaurant.deliveryCoverageKm);
    const distanceKm = customerCoords && coords ? Number(sharedHaversineKm(customerCoords, coords).toFixed(2)) : undefined;
    return {
      branchId: branch._id ?? null,
      branchName: branch.name,
      branchAddress: branch.address,
      effectiveRadiusKm,
      ...(coords ? { branchLocation: coords } : {}),
      ...(distanceKm !== undefined ? { distanceKm } : {})
    };
  }

  const candidates: Array<{
    branchId: mongoose.Types.ObjectId | null;
    branchName: string;
    branchAddress: string;
    effectiveRadiusKm: number;
    coords?: LatLng;
  }> = [];

  for (const branch of branches) {
    if (branch.isActive === false) continue;
    const coords = fromGeoJsonPoint(branch.location) ?? undefined;
    candidates.push({
      branchId: branch._id ?? null,
      branchName: branch.name,
      branchAddress: branch.address,
      effectiveRadiusKm: effectiveDeliveryRadiusKm(branch.deliveryRadiusKm ?? restaurant.deliveryCoverageKm),
      coords
    });
  }

  const parentCoords = fromGeoJsonPoint(restaurant.location) ?? undefined;
  candidates.push({
    branchId: null,
    branchName: `${restaurant.name} (Main Branch)`,
    branchAddress: restaurant.address,
    effectiveRadiusKm: effectiveDeliveryRadiusKm(restaurant.deliveryCoverageKm),
    coords: parentCoords
  });

  if (!customerCoords) {
    const primary = candidates[candidates.length - 1];
    return {
      branchId: primary.branchId,
      branchName: primary.branchName,
      branchAddress: primary.branchAddress,
      effectiveRadiusKm: primary.effectiveRadiusKm,
      ...(primary.coords ? { branchLocation: primary.coords } : {})
    };
  }

  let bestEligible: NearestBranchSelection | null = null;
  let bestEligibleDist = Number.POSITIVE_INFINITY;
  let bestOverall: NearestBranchSelection | null = null;
  let bestOverallDist = Number.POSITIVE_INFINITY;

  for (const c of candidates) {
    if (!c.coords) continue;
    const dist = sharedHaversineKm(customerCoords, c.coords);
    const roundedDist = Number(dist.toFixed(2));
    const entry: NearestBranchSelection = {
      branchId: c.branchId,
      branchName: c.branchName,
      branchAddress: c.branchAddress,
      effectiveRadiusKm: c.effectiveRadiusKm,
      branchLocation: c.coords,
      distanceKm: roundedDist
    };
    if (dist <= c.effectiveRadiusKm && dist < bestEligibleDist) {
      bestEligibleDist = dist;
      bestEligible = entry;
    }
    if (dist < bestOverallDist) {
      bestOverallDist = dist;
      bestOverall = entry;
    }
  }

  if (bestEligible) return bestEligible;
  if (bestOverall) return bestOverall;
  const fallback = candidates[candidates.length - 1];
  return {
    branchId: fallback.branchId,
    branchName: fallback.branchName,
    branchAddress: fallback.branchAddress,
    effectiveRadiusKm: fallback.effectiveRadiusKm
  };
}

async function requireOwnedRestaurant(ownerUserId: string) {
  if (!mongoose.Types.ObjectId.isValid(ownerUserId)) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  const user = await User.findById(ownerUserId).select("role status emailVerified").lean();
  if (!user || !["RESTAURANT_OWNER", "RESTAURANT"].includes(user.role) || user.status !== "ACTIVE" || !user.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified restaurant account is required.");
  }
  const restaurant = await Restaurant.findOne({ ownerId: user._id });
  if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Restaurant was not found.");
  return restaurant;
}

function serializeBranch(b: any, parentCoverageKm?: number) {
  const coords = fromGeoJsonPoint(b.location);
  const configuredRadius = typeof b.deliveryRadiusKm === "number" ? b.deliveryRadiusKm : (parentCoverageKm ?? PLATFORM_MAX_DELIVERY_RADIUS_KM);
  return {
    id: b._id.toString(),
    name: b.name,
    address: b.address,
    phone: b.phone ?? "",
    location: coords,
    deliveryRadiusKm: effectiveDeliveryRadiusKm(configuredRadius),
    configuredDeliveryRadiusKm: configuredRadius,
    locationUpdatedAt: b.locationUpdatedAt ?? b.updatedAt ?? null,
    isActive: b.isActive !== false
  };
}

function parseBranchPayload(input: unknown, partial = false) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const allowed = ["name", "address", "phone", "latitude", "longitude", "deliveryRadiusKm", "isActive"];
  const unsupported = Object.keys(body).filter((k) => !allowed.includes(k));
  if (unsupported.length) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  }

  const out: Record<string, unknown> = {};
  if (!partial || body.name !== undefined) {
    if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.trim().length > 120) {
      throw new RiderError(400, "VALIDATION_ERROR", "Branch name must be 2–120 characters.", ["name"]);
    }
    out.name = body.name.trim();
  }
  if (!partial || body.address !== undefined) {
    if (typeof body.address !== "string" || body.address.trim().length < 5 || body.address.trim().length > 300) {
      throw new RiderError(400, "VALIDATION_ERROR", "Branch address must be 5–300 characters.", ["address"]);
    }
    out.address = body.address.trim();
  }
  if (body.phone !== undefined) {
    out.phone = typeof body.phone === "string" ? body.phone.trim().slice(0, 30) : "";
  }
  if (!partial || body.latitude !== undefined || body.longitude !== undefined) {
    if (body.latitude !== undefined || body.longitude !== undefined) {
      const lat = Number(body.latitude);
      const lon = Number(body.longitude);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
        throw new RiderError(400, "VALIDATION_ERROR", "Valid latitude and longitude coordinates are required.", ["latitude", "longitude"]);
      }
      out.location = { type: "Point", coordinates: [lon, lat] };
      out.locationUpdatedAt = new Date();
    }
  }
  if (body.deliveryRadiusKm !== undefined) {
    const km = Number(body.deliveryRadiusKm);
    if (!Number.isFinite(km) || km < PLATFORM_MIN_DELIVERY_RADIUS_KM || km > PLATFORM_MAX_DELIVERY_RADIUS_KM) {
      throw new RiderError(
        400,
        "VALIDATION_ERROR",
        `Branch delivery radius must be between ${PLATFORM_MIN_DELIVERY_RADIUS_KM} km and ${PLATFORM_MAX_DELIVERY_RADIUS_KM} km.`,
        ["deliveryRadiusKm"]
      );
    }
    out.deliveryRadiusKm = Math.round(km * 10) / 10;
  }
  if (body.isActive !== undefined) {
    out.isActive = Boolean(body.isActive);
  }
  return out;
}

export async function listRestaurantBranches(ownerUserId: string) {
  const restaurant = await requireOwnedRestaurant(ownerUserId);
  return (restaurant.branches ?? []).map((b: any) => serializeBranch(b, restaurant.deliveryCoverageKm));
}

export async function addRestaurantBranch(ownerUserId: string, input: unknown) {
  const restaurant = await requireOwnedRestaurant(ownerUserId);
  const parsed = parseBranchPayload(input, false);
  if (parsed.location) {
    parsed.locationUpdatedBy = restaurant.ownerId;
  }
  restaurant.branches.push(parsed as any);
  await restaurant.save();
  const added = restaurant.branches[restaurant.branches.length - 1];
  const loc = fromGeoJsonPoint(added?.location);
  if (added) {
    await LocationAuditLog.create({
      actorId: ownerUserId,
      actorRole: "RESTAURANT_OWNER",
      restaurantId: restaurant._id,
      branchId: added._id,
      branchName: added.name,
      action: "BRANCH_CREATED",
      newAddress: added.address,
      ...(loc ? { newLocation: loc } : {}),
      newRadiusKm: added.deliveryRadiusKm ?? restaurant.deliveryCoverageKm ?? 5,
      source: "OWNER_BRANCH_SETTINGS",
      at: new Date()
    }).catch(() => undefined);
  }
  return serializeBranch(added, restaurant.deliveryCoverageKm);
}

export async function updateRestaurantBranch(ownerUserId: string, branchId: string, input: unknown) {
  const restaurant = await requireOwnedRestaurant(ownerUserId);
  if (!mongoose.Types.ObjectId.isValid(branchId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Branch ID is invalid.", ["branchId"]);
  }
  const branch = restaurant.branches.id(branchId);
  if (!branch) throw new RiderError(404, "NOT_FOUND", "Branch was not found.");
  const prevAddress = branch.address;
  const prevLoc = fromGeoJsonPoint(branch.location);
  const prevRadius = branch.deliveryRadiusKm ?? restaurant.deliveryCoverageKm ?? 5;
  const parsed = parseBranchPayload(input, true);
  if (parsed.location) {
    parsed.locationUpdatedBy = restaurant.ownerId;
  }
  Object.assign(branch, parsed);
  await restaurant.save();
  const nextLoc = fromGeoJsonPoint(branch.location);
  await LocationAuditLog.create({
    actorId: ownerUserId,
    actorRole: "RESTAURANT_OWNER",
    restaurantId: restaurant._id,
    branchId: branch._id,
    branchName: branch.name,
    action: parsed.isActive !== undefined && !parsed.location && !parsed.address && !parsed.deliveryRadiusKm
      ? "BRANCH_STATUS_UPDATE"
      : "BRANCH_LOCATION_UPDATE",
    previousAddress: prevAddress,
    newAddress: branch.address,
    ...(prevLoc ? { previousLocation: prevLoc } : {}),
    ...(nextLoc ? { newLocation: nextLoc } : {}),
    previousRadiusKm: prevRadius,
    newRadiusKm: branch.deliveryRadiusKm ?? restaurant.deliveryCoverageKm ?? 5,
    source: "OWNER_BRANCH_SETTINGS",
    at: new Date()
  }).catch(() => undefined);
  return serializeBranch(branch, restaurant.deliveryCoverageKm);
}

export async function deleteRestaurantBranch(ownerUserId: string, branchId: string) {
  const restaurant = await requireOwnedRestaurant(ownerUserId);
  if (!mongoose.Types.ObjectId.isValid(branchId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Branch ID is invalid.", ["branchId"]);
  }
  const branch = restaurant.branches.id(branchId);
  if (!branch) throw new RiderError(404, "NOT_FOUND", "Branch was not found.");
  branch.deleteOne();
  await restaurant.save();
  return { deleted: true, id: branchId };
}

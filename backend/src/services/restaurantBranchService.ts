import mongoose from "mongoose";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export interface NearestBranchSelection {
  branchId: mongoose.Types.ObjectId | null;
  branchName: string;
  branchAddress: string;
  branchLocation?: { latitude: number; longitude: number };
  distanceKm?: number;
}

export function selectNearestBranchForCustomer(
  restaurant: any,
  customerCoords?: { latitude: number; longitude: number } | null
): NearestBranchSelection {
  const candidates: Array<{
    branchId: mongoose.Types.ObjectId | null;
    branchName: string;
    branchAddress: string;
    coords?: [number, number];
  }> = [];

  candidates.push({
    branchId: null,
    branchName: `${restaurant.name} (Main Branch)`,
    branchAddress: restaurant.address,
    coords: Array.isArray(restaurant.location?.coordinates) && restaurant.location.coordinates.length === 2
      ? [Number(restaurant.location.coordinates[0]), Number(restaurant.location.coordinates[1])]
      : undefined
  });

  if (Array.isArray(restaurant.branches)) {
    for (const branch of restaurant.branches) {
      if (branch.isActive === false) continue;
      const coords = Array.isArray(branch.location?.coordinates) && branch.location.coordinates.length === 2
        ? ([Number(branch.location.coordinates[0]), Number(branch.location.coordinates[1])] as [number, number])
        : undefined;
      candidates.push({
        branchId: branch._id ?? null,
        branchName: branch.name,
        branchAddress: branch.address,
        coords
      });
    }
  }

  if (!customerCoords) {
    const primary = candidates[0];
    return {
      branchId: primary.branchId,
      branchName: primary.branchName,
      branchAddress: primary.branchAddress,
      ...(primary.coords ? { branchLocation: { longitude: primary.coords[0], latitude: primary.coords[1] } } : {})
    };
  }

  let best: NearestBranchSelection | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const c of candidates) {
    if (!c.coords) continue;
    const dist = haversineKm(customerCoords.latitude, customerCoords.longitude, c.coords[1], c.coords[0]);
    if (dist < bestDist) {
      bestDist = dist;
      best = {
        branchId: c.branchId,
        branchName: c.branchName,
        branchAddress: c.branchAddress,
        branchLocation: { longitude: c.coords[0], latitude: c.coords[1] },
        distanceKm: Number(dist.toFixed(2))
      };
    }
  }

  if (best) return best;
  const fallback = candidates[0];
  return {
    branchId: fallback.branchId,
    branchName: fallback.branchName,
    branchAddress: fallback.branchAddress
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

function serializeBranch(b: any) {
  const coords = Array.isArray(b.location?.coordinates) && b.location.coordinates.length === 2
    ? { longitude: Number(b.location.coordinates[0]), latitude: Number(b.location.coordinates[1]) }
    : null;
  return {
    id: b._id.toString(),
    name: b.name,
    address: b.address,
    phone: b.phone ?? "",
    location: coords,
    isActive: b.isActive !== false
  };
}

function parseBranchPayload(input: unknown, partial = false) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const allowed = ["name", "address", "phone", "latitude", "longitude", "isActive"];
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
  if (body.latitude !== undefined || body.longitude !== undefined) {
    const lat = Number(body.latitude);
    const lon = Number(body.longitude);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new RiderError(400, "VALIDATION_ERROR", "Valid latitude and longitude coordinates are required.", ["latitude", "longitude"]);
    }
    out.location = { type: "Point", coordinates: [lon, lat] };
  }
  if (body.isActive !== undefined) {
    out.isActive = Boolean(body.isActive);
  }
  return out;
}

export async function listRestaurantBranches(ownerUserId: string) {
  const restaurant = await requireOwnedRestaurant(ownerUserId);
  return (restaurant.branches ?? []).map(serializeBranch);
}

export async function addRestaurantBranch(ownerUserId: string, input: unknown) {
  const restaurant = await requireOwnedRestaurant(ownerUserId);
  const parsed = parseBranchPayload(input, false);
  restaurant.branches.push(parsed as any);
  await restaurant.save();
  const added = restaurant.branches[restaurant.branches.length - 1];
  return serializeBranch(added);
}

export async function updateRestaurantBranch(ownerUserId: string, branchId: string, input: unknown) {
  const restaurant = await requireOwnedRestaurant(ownerUserId);
  if (!mongoose.Types.ObjectId.isValid(branchId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Branch ID is invalid.", ["branchId"]);
  }
  const branch = restaurant.branches.id(branchId);
  if (!branch) throw new RiderError(404, "NOT_FOUND", "Branch was not found.");
  const parsed = parseBranchPayload(input, true);
  Object.assign(branch, parsed);
  await restaurant.save();
  return serializeBranch(branch);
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

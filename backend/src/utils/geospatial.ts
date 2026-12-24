import { RiderError } from "./riderErrors";

export const PLATFORM_MAX_DELIVERY_RADIUS_KM = 5;
export const PLATFORM_MIN_DELIVERY_RADIUS_KM = 0.5;
export const EARTH_RADIUS_KM = 6371;

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface GeoJsonPointLike {
  type?: string;
  coordinates?: unknown;
}

export function roundDistanceKm(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isValidLatLng(latitude: unknown, longitude: unknown): boolean {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

export function validateLatLng(latitude: unknown, longitude: unknown, fieldPrefix = "location"): LatLng {
  const latNum = typeof latitude === "string" && latitude.trim() ? Number(latitude) : latitude;
  const lngNum = typeof longitude === "string" && longitude.trim() ? Number(longitude) : longitude;
  if (!isValidLatLng(latNum, lngNum)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Latitude (-90..90) and longitude (-180..180) must be valid numbers.", [fieldPrefix]);
  }
  return {
    latitude: Number(latNum),
    longitude: Number(lngNum)
  };
}

export function parseLocationPayload(input: unknown, field = "location"): LatLng | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be a JSON object with latitude and longitude.`, [field]);
  }
  const obj = input as Record<string, unknown>;
  if (Array.isArray(obj.coordinates) && obj.coordinates.length === 2) {
    return validateLatLng(obj.coordinates[1], obj.coordinates[0], field);
  }
  return validateLatLng(obj.latitude, obj.longitude, field);
}

export function parseOptionalQueryCoordinates(query: { latitude?: unknown; longitude?: unknown }): LatLng | null {
  const hasLat = query.latitude !== undefined && String(query.latitude).trim() !== "";
  const hasLng = query.longitude !== undefined && String(query.longitude).trim() !== "";
  if (!hasLat && !hasLng) return null;
  if (!hasLat || !hasLng) {
    throw new RiderError(400, "VALIDATION_ERROR", "Both latitude and longitude are required when filtering by coordinates.", ["latitude", "longitude"]);
  }
  return validateLatLng(query.latitude, query.longitude, "coordinates");
}

export function toGeoJsonPoint(point: LatLng): { type: "Point"; coordinates: [number, number] } {
  return {
    type: "Point",
    coordinates: [point.longitude, point.latitude]
  };
}

export function fromGeoJsonPoint(location?: GeoJsonPointLike | null): LatLng | null {
  if (!location || !Array.isArray(location.coordinates) || location.coordinates.length !== 2) {
    return null;
  }
  const [longitude, latitude] = location.coordinates;
  if (!isValidLatLng(latitude, longitude)) return null;
  return { latitude: Number(latitude), longitude: Number(longitude) };
}

export function haversineKm(from: LatLng, to: LatLng): number {
  const toRadians = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRadians(to.latitude - from.latitude);
  const dLng = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(from.latitude)) * Math.cos(toRadians(to.latitude)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function effectiveDeliveryRadiusKm(configuredKm?: unknown): number {
  if (typeof configuredKm !== "number" || !Number.isFinite(configuredKm) || configuredKm <= 0) {
    return PLATFORM_MAX_DELIVERY_RADIUS_KM;
  }
  return Math.min(PLATFORM_MAX_DELIVERY_RADIUS_KM, Math.max(PLATFORM_MIN_DELIVERY_RADIUS_KM, configuredKm));
}

export interface BranchLike {
  _id?: unknown;
  name?: string;
  address?: string;
  location?: GeoJsonPointLike | null;
  deliveryRadiusKm?: number | null;
  isActive?: boolean;
}

export interface RestaurantGeoLike {
  _id?: unknown;
  address?: string;
  location?: GeoJsonPointLike | null;
  deliveryCoverageKm?: number | null;
  branches?: BranchLike[];
}

export interface EligibilityMatch {
  eligible: boolean;
  distanceKm: number | null;
  effectiveRadiusKm: number;
  source: "branch" | "restaurant" | "none";
  matchedBranchId: string | null;
  matchedBranchName: string | null;
  matchedBranchAddress: string | null;
  matchedLocation: LatLng | null;
  reason?: string;
}

export function resolveRestaurantDeliveryEligibility(
  restaurant: RestaurantGeoLike,
  customerPoint: LatLng,
  requestedBranchId?: string | null
): EligibilityMatch {
  const branches = Array.isArray(restaurant.branches) ? restaurant.branches : [];
  if (requestedBranchId) {
    const branch = branches.find((item) => String(item._id ?? "") === String(requestedBranchId));
    if (!branch) {
      return {
        eligible: false,
        distanceKm: null,
        effectiveRadiusKm: effectiveDeliveryRadiusKm(restaurant.deliveryCoverageKm),
        source: "none",
        matchedBranchId: null,
        matchedBranchName: null,
        matchedBranchAddress: null,
        matchedLocation: null,
        reason: "Selected branch was not found."
      };
    }
    if (branch.isActive === false) {
      return {
        eligible: false,
        distanceKm: null,
        effectiveRadiusKm: effectiveDeliveryRadiusKm(branch.deliveryRadiusKm ?? restaurant.deliveryCoverageKm),
        source: "branch",
        matchedBranchId: String(branch._id ?? ""),
        matchedBranchName: branch.name ?? null,
        matchedBranchAddress: branch.address ?? null,
        matchedLocation: null,
        reason: "Selected branch is currently inactive."
      };
    }
    const branchCoords = fromGeoJsonPoint(branch.location);
    const radiusKm = effectiveDeliveryRadiusKm(branch.deliveryRadiusKm ?? restaurant.deliveryCoverageKm);
    if (!branchCoords) {
      return {
        eligible: false,
        distanceKm: null,
        effectiveRadiusKm: radiusKm,
        source: "branch",
        matchedBranchId: String(branch._id ?? ""),
        matchedBranchName: branch.name ?? null,
        matchedBranchAddress: branch.address ?? null,
        matchedLocation: null,
        reason: "Selected branch does not have confirmed map coordinates."
      };
    }
    const distanceKm = roundDistanceKm(haversineKm(customerPoint, branchCoords));
    return {
      eligible: distanceKm <= radiusKm,
      distanceKm,
      effectiveRadiusKm: radiusKm,
      source: "branch",
      matchedBranchId: String(branch._id ?? ""),
      matchedBranchName: branch.name ?? null,
      matchedBranchAddress: branch.address ?? null,
      matchedLocation: branchCoords,
      ...(distanceKm > radiusKm
        ? { reason: `Selected branch only delivers within ${radiusKm} km (currently ${distanceKm} km away).` }
        : {})
    };
  }

  const candidates: Array<{
    source: "branch" | "restaurant";
    distanceKm: number;
    effectiveRadiusKm: number;
    branchId: string | null;
    branchName: string | null;
    branchAddress: string | null;
    location: LatLng;
    eligible: boolean;
  }> = [];

  for (const branch of branches) {
    if (branch.isActive === false) continue;
    const coords = fromGeoJsonPoint(branch.location);
    if (!coords) continue;
    const radiusKm = effectiveDeliveryRadiusKm(branch.deliveryRadiusKm ?? restaurant.deliveryCoverageKm);
    const dist = roundDistanceKm(haversineKm(customerPoint, coords));
    candidates.push({
      source: "branch",
      distanceKm: dist,
      effectiveRadiusKm: radiusKm,
      branchId: branch._id ? String(branch._id) : null,
      branchName: branch.name ?? null,
      branchAddress: branch.address ?? null,
      location: coords,
      eligible: dist <= radiusKm
    });
  }

  const parentCoords = fromGeoJsonPoint(restaurant.location);
  if (parentCoords) {
    const radiusKm = effectiveDeliveryRadiusKm(restaurant.deliveryCoverageKm);
    const dist = roundDistanceKm(haversineKm(customerPoint, parentCoords));
    candidates.push({
      source: "restaurant",
      distanceKm: dist,
      effectiveRadiusKm: radiusKm,
      branchId: null,
      branchName: null,
      branchAddress: restaurant.address ?? null,
      location: parentCoords,
      eligible: dist <= radiusKm
    });
  }

  const eligibleMatches = candidates.filter((item) => item.eligible).sort((a, b) => a.distanceKm - b.distanceKm);
  if (eligibleMatches.length > 0) {
    const best = eligibleMatches[0];
    return {
      eligible: true,
      distanceKm: best.distanceKm,
      effectiveRadiusKm: best.effectiveRadiusKm,
      source: best.source,
      matchedBranchId: best.branchId,
      matchedBranchName: best.branchName,
      matchedBranchAddress: best.branchAddress,
      matchedLocation: best.location
    };
  }

  const closest = candidates.sort((a, b) => a.distanceKm - b.distanceKm)[0];
  if (!closest) {
    return {
      eligible: false,
      distanceKm: null,
      effectiveRadiusKm: effectiveDeliveryRadiusKm(restaurant.deliveryCoverageKm),
      source: "none",
      matchedBranchId: null,
      matchedBranchName: null,
      matchedBranchAddress: null,
      matchedLocation: null,
      reason: "Restaurant does not have confirmed map coordinates."
    };
  }

  return {
    eligible: false,
    distanceKm: closest.distanceKm,
    effectiveRadiusKm: closest.effectiveRadiusKm,
    source: closest.source,
    matchedBranchId: closest.branchId,
    matchedBranchName: closest.branchName,
    matchedBranchAddress: closest.branchAddress,
    matchedLocation: closest.location,
    reason: `Location is ${closest.distanceKm} km away (outside ${closest.effectiveRadiusKm} km delivery radius).`
  };
}

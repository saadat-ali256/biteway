import { Restaurant } from "../models/Restaurant";
import {
  EARTH_RADIUS_KM,
  PLATFORM_MAX_DELIVERY_RADIUS_KM,
  effectiveDeliveryRadiusKm,
  resolveRestaurantDeliveryEligibility,
  type EligibilityMatch,
  type LatLng
} from "../utils/geospatial";

export const MAX_GEO_SPHERE_RADIANS = PLATFORM_MAX_DELIVERY_RADIUS_KM / EARTH_RADIUS_KM;

export function buildMongoGeoWithinOrClause(point: LatLng) {
  const centerSphere = [[point.longitude, point.latitude], MAX_GEO_SPHERE_RADIANS];
  return [
    { location: { $geoWithin: { $centerSphere: centerSphere } } },
    { "branches.location": { $geoWithin: { $centerSphere: centerSphere } } }
  ];
}

export async function findEligibleRestaurantsNearPoint(
  point: LatLng,
  extraFilter: Record<string, unknown> = {},
  extraSelectFields = ""
): Promise<Array<{ restaurant: any; eligibility: EligibilityMatch }>> {
  const baseFilter = Object.keys(extraFilter).length
    ? { $and: [extraFilter, { $or: buildMongoGeoWithinOrClause(point) }] }
    : { $or: buildMongoGeoWithinOrClause(point) };

  const selectFields = [
    "_id name description address status cuisineCategory operatingHours operatingSchedule deliveryCoverageKm deliveryArea defaultPrepMinutes isAvailable catalogPreviewEnabled location branches createdAt logo.documentId logo.mimeType coverImage.documentId coverImage.mimeType catalogPreviewImage.documentId catalogPreviewImage.mimeType catalogPreviewImageSourceType catalogPreviewImageSourceUrl catalogPreviewImageLicense",
    extraSelectFields
  ]
    .filter(Boolean)
    .join(" ");

  const candidates = await Restaurant.find(baseFilter).select(selectFields).lean();
  const matched: Array<{ restaurant: any; eligibility: EligibilityMatch }> = [];

  for (const restaurant of candidates) {
    const eligibility = resolveRestaurantDeliveryEligibility(restaurant, point);
    if (eligibility.eligible) {
      matched.push({ restaurant, eligibility });
    }
  }

  return matched;
}

export function serializeRestaurantLocationMeta(
  restaurant: any,
  eligibility?: EligibilityMatch | null
) {
  const mainCoords = Array.isArray(restaurant?.location?.coordinates) && restaurant.location.coordinates.length === 2
    ? { latitude: Number(restaurant.location.coordinates[1]), longitude: Number(restaurant.location.coordinates[0]) }
    : null;
  const activeBranches = Array.isArray(restaurant?.branches)
    ? restaurant.branches
        .filter((b: any) => b.isActive !== false)
        .map((b: any) => ({
          id: b._id?.toString?.() ?? String(b._id ?? ""),
          name: b.name,
          address: b.address,
          deliveryRadiusKm: effectiveDeliveryRadiusKm(b.deliveryRadiusKm ?? restaurant.deliveryCoverageKm),
          location: Array.isArray(b.location?.coordinates) && b.location.coordinates.length === 2
            ? { latitude: Number(b.location.coordinates[1]), longitude: Number(b.location.coordinates[0]) }
            : null
        }))
    : [];

  return {
    deliveryCoverageKm: effectiveDeliveryRadiusKm(restaurant?.deliveryCoverageKm),
    configuredDeliveryCoverageKm: restaurant?.deliveryCoverageKm ?? 5,
    location: mainCoords,
    branches: activeBranches,
    ...(eligibility
      ? {
          distanceKm: eligibility.distanceKm,
          straightLineDistanceKm: eligibility.distanceKm,
          effectiveDeliveryRadiusKm: eligibility.effectiveRadiusKm,
          canDeliver: eligibility.eligible,
          matchedBranch: eligibility.matchedBranchId
            ? {
                id: eligibility.matchedBranchId,
                name: eligibility.matchedBranchName,
                address: eligibility.matchedBranchAddress,
                location: eligibility.matchedLocation
              }
            : null
        }
      : {})
  };
}

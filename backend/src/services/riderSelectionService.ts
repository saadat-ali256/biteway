import { AssignmentHistory } from "../models/AssignmentHistory";
import { Delivery } from "../models/Delivery";
import { RiderProfile } from "../models/RiderProfile";
import { Restaurant } from "../models/Restaurant";
import { getRiderEligibility } from "./riderEligibilityService";

export interface RankedRider {
  profileId: string;
  workload: number;
  assignmentCount: number;
  lastAssignedAt: Date | null;
  distanceMeters: number | null;
}

function isPointCoordinates(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 &&
    typeof value[0] === "number" && Number.isFinite(value[0]) &&
    typeof value[1] === "number" && Number.isFinite(value[1]);
}

function distanceMeters(from: [number, number], to: [number, number]): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const [fromLongitude, fromLatitude] = from;
  const [toLongitude, toLatitude] = to;
  const latitudeDelta = radians(toLatitude - fromLatitude);
  const longitudeDelta = radians(toLongitude - fromLongitude);
  const a = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(fromLatitude)) * Math.cos(radians(toLatitude)) * Math.sin(longitudeDelta / 2) ** 2;
  const bounded = Math.min(1, Math.max(0, a));
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(bounded), Math.sqrt(1 - bounded));
}

export async function selectEligibleRider(excludeProfileIds: string[] = [], restaurantId?: string): Promise<RankedRider | null> {
  const restaurant = restaurantId ? await Restaurant.findById(restaurantId).select("location").lean() : null;
  const restaurantCoordinates = isPointCoordinates(restaurant?.location?.coordinates)
    ? restaurant.location.coordinates
    : null;
  const profiles = await RiderProfile.find({ status: "APPROVED", availabilityStatus: "ONLINE" })
    .select("_id availabilityLocationSharingEnabled availabilityLocationConsentAt +availabilityLocation")
    .sort({ _id: 1 })
    .lean();
  const periodStart = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const candidates: RankedRider[] = [];

  for (const profile of profiles) {
    const profileId = profile._id.toString();
    if (excludeProfileIds.includes(profileId)) continue;
    const eligibility = await getRiderEligibility(profileId);
    if (!eligibility.eligible) continue;

    const [workload, assignmentCount, lastAssignment] = await Promise.all([
      Delivery.countDocuments({ isActive: true, assignedRiderId: profile._id }),
      AssignmentHistory.countDocuments({
        riderId: profile._id,
        offeredAt: { $gte: periodStart }
      }),
      AssignmentHistory.findOne({ riderId: profile._id })
        .sort({ offeredAt: -1 })
        .select("offeredAt")
        .lean()
    ]);
    const availabilityLocation = profile.availabilityLocation;
    const point = availabilityLocation?.coordinates;
    const riderCoordinates = profile.availabilityLocationSharingEnabled === true
      && profile.availabilityLocationConsentAt instanceof Date
      && availabilityLocation?.updatedAt instanceof Date
      && Date.now() - availabilityLocation.updatedAt.getTime() <= 2 * 60 * 1000
      && isPointCoordinates(point)
      ? point
      : null;
    candidates.push({
      profileId,
      workload,
      assignmentCount,
      lastAssignedAt: lastAssignment?.offeredAt ?? null,
      distanceMeters: restaurantCoordinates && riderCoordinates
        ? distanceMeters(restaurantCoordinates, riderCoordinates)
        : null
    });
  }

  candidates.sort((a, b) => {
    if (restaurantCoordinates) {
      if (a.distanceMeters !== null && b.distanceMeters !== null && a.distanceMeters !== b.distanceMeters) {
        return a.distanceMeters - b.distanceMeters;
      }
      if (a.distanceMeters !== null && b.distanceMeters === null) return -1;
      if (a.distanceMeters === null && b.distanceMeters !== null) return 1;
    }
    if (a.workload !== b.workload) return a.workload - b.workload;
    if (a.assignmentCount !== b.assignmentCount) return a.assignmentCount - b.assignmentCount;
    if (a.lastAssignedAt && b.lastAssignedAt) {
      const timeDifference = a.lastAssignedAt.getTime() - b.lastAssignedAt.getTime();
      if (timeDifference !== 0) return timeDifference;
    }
    if (!a.lastAssignedAt && b.lastAssignedAt) return -1;
    if (a.lastAssignedAt && !b.lastAssignedAt) return 1;
    return a.profileId.localeCompare(b.profileId);
  });
  return candidates[0] ?? null;
}

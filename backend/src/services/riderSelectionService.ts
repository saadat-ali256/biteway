import { AssignmentHistory } from "../models/AssignmentHistory";
import { Delivery } from "../models/Delivery";
import { RiderProfile } from "../models/RiderProfile";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { ASSIGNMENT_STATUS } from "../constants/deliveryStatus";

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
  const [restaurant, profiles] = await Promise.all([
    restaurantId ? Restaurant.findById(restaurantId).select("location").lean() : Promise.resolve(null),
    RiderProfile.find({ status: "APPROVED", availabilityStatus: "ONLINE" })
      .select("_id userId profilePhoto cnicFront cnicBack drivingLicenseImage vehicleRegistrationDocument licenseExpiryDate availabilityLocationSharingEnabled availabilityLocationConsentAt +availabilityLocation")
      .sort({ _id: 1 })
      .lean()
  ]);
  const restaurantCoordinates = isPointCoordinates(restaurant?.location?.coordinates)
    ? restaurant.location.coordinates
    : null;
  const nowMs = Date.now();
  const excludedSet = new Set(excludeProfileIds);
  const prefilteredProfiles = profiles.filter((profile) => {
    if (excludedSet.has(profile._id.toString())) return false;
    if (!profile.profilePhoto || !profile.cnicFront || !profile.cnicBack || !profile.drivingLicenseImage || !profile.vehicleRegistrationDocument) {
      return false;
    }
    return Boolean(profile.licenseExpiryDate && profile.licenseExpiryDate.getTime() > nowMs);
  });
  if (!prefilteredProfiles.length) return null;

  const candidateProfileIds = prefilteredProfiles.map((profile) => profile._id);
  const candidateUserIds = prefilteredProfiles.map((profile) => profile.userId);
  const periodStart = new Date(nowMs - 24 * 60 * 60 * 1000);

  const [activeUsers, activeDeliveries, assignmentStats] = await Promise.all([
    User.find({ _id: { $in: candidateUserIds }, role: "RIDER", status: "ACTIVE", emailVerified: true })
      .select("_id")
      .lean(),
    Delivery.find({ isActive: true, assignedRiderId: { $in: candidateProfileIds } })
      .select("assignedRiderId")
      .lean(),
    AssignmentHistory.aggregate<{
      _id: { toString(): string };
      hasOffered: number;
      assignmentCount: number;
      lastAssignedAt: Date | null;
    }>([
      { $match: { riderId: { $in: candidateProfileIds } } },
      {
        $group: {
          _id: "$riderId",
          hasOffered: { $max: { $cond: [{ $eq: ["$status", ASSIGNMENT_STATUS.OFFERED] }, 1, 0] } },
          assignmentCount: { $sum: { $cond: [{ $gte: ["$offeredAt", periodStart] }, 1, 0] } },
          lastAssignedAt: { $max: "$offeredAt" }
        }
      }
    ])
  ]);

  const activeUserIds = new Set(activeUsers.map((user) => user._id.toString()));
  const activeDeliveryRiderIds = new Set(
    activeDeliveries
      .map((delivery) => delivery.assignedRiderId?.toString())
      .filter((id): id is string => Boolean(id))
  );
  const statsByRiderId = new Map(assignmentStats.map((stat) => [stat._id.toString(), stat]));
  const candidates: RankedRider[] = [];

  for (const profile of prefilteredProfiles) {
    const profileId = profile._id.toString();
    if (!activeUserIds.has(profile.userId.toString())) continue;
    if (activeDeliveryRiderIds.has(profileId)) continue;
    const stats = statsByRiderId.get(profileId);
    if (stats?.hasOffered) continue;

    const availabilityLocation = profile.availabilityLocation;
    const point = availabilityLocation?.coordinates;
    const riderCoordinates = profile.availabilityLocationSharingEnabled === true
      && profile.availabilityLocationConsentAt instanceof Date
      && availabilityLocation?.updatedAt instanceof Date
      && nowMs - availabilityLocation.updatedAt.getTime() <= 2 * 60 * 1000
      && isPointCoordinates(point)
      ? point
      : null;
    const lastAssignedAt = stats?.lastAssignedAt instanceof Date
      ? stats.lastAssignedAt
      : stats?.lastAssignedAt
        ? new Date(stats.lastAssignedAt)
        : null;
    candidates.push({
      profileId,
      workload: 0,
      assignmentCount: stats?.assignmentCount ?? 0,
      lastAssignedAt,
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

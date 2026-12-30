import { Delivery } from "../models/Delivery";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { ASSIGNMENT_STATUS } from "../constants/deliveryStatus";
import { RiderError } from "../utils/riderErrors";

export async function requireActiveApprovedRiderProfile(userId: string) {
  const [user, profile] = await Promise.all([
    User.findById(userId).select("role status emailVerified").lean(),
    RiderProfile.findOne({ userId }).lean()
  ]);
  if (!user || user.role !== "RIDER" || user.status !== "ACTIVE" || user.emailVerified !== true) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified rider account is required.");
  }
  if (!profile || profile.status !== "APPROVED") {
    throw new RiderError(403, "FORBIDDEN", "An approved rider profile is required.");
  }
  return profile;
}

export async function getRiderEligibility(profileId: string) {
  const profile = await RiderProfile.findById(profileId).lean();
  if (!profile) return { eligible: false, reason: "RIDER_PROFILE_NOT_FOUND" };
  if (profile.status === "SUSPENDED" || profile.status === "REJECTED") return { eligible: false, reason: "RIDER_PROFILE_RESTRICTED" };
  if (profile.status !== "APPROVED") return { eligible: false, reason: "RIDER_PROFILE_NOT_APPROVED" };
  if (profile.availabilityStatus !== "ONLINE") return { eligible: false, reason: "RIDER_NOT_ONLINE" };
  if (!profile.profilePhoto || !profile.cnicFront || !profile.cnicBack || !profile.drivingLicenseImage || !profile.vehicleRegistrationDocument) {
    return { eligible: false, reason: "REQUIRED_DOCUMENTS_MISSING" };
  }
  if (!profile.licenseExpiryDate || profile.licenseExpiryDate.getTime() <= Date.now()) {
    return { eligible: false, reason: "LICENSE_EXPIRED" };
  }
  const [user, activeDelivery, pendingOffer] = await Promise.all([
    User.findById(profile.userId).select("role status emailVerified").lean(),
    Delivery.exists({ isActive: true, assignedRiderId: profile._id }),
    AssignmentHistory.exists({
      riderId: profile._id,
      status: ASSIGNMENT_STATUS.OFFERED
    })
  ]);
  if (!user || user.role !== "RIDER") return { eligible: false, reason: "RIDER_ROLE_REQUIRED" };
  if (user.status !== "ACTIVE") return { eligible: false, reason: "RIDER_ACCOUNT_INACTIVE" };
  if (!user.emailVerified) return { eligible: false, reason: "EMAIL_NOT_VERIFIED" };
  if (activeDelivery) return { eligible: false, reason: "RIDER_AT_CAPACITY" };
  if (pendingOffer) return { eligible: false, reason: "PENDING_ASSIGNMENT_OFFER" };
  return { eligible: true, reason: null, profile, user };
}

export async function assertRiderEligible(profileId: string) {
  const result = await getRiderEligibility(profileId);
  if (!result.eligible) {
    throw new RiderError(403, "INVALID_STATUS_TRANSITION", "Rider is not eligible for assignment.", ["riderEligibility"]);
  }
  return result;
}

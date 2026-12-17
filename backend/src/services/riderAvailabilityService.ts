import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import { hasValidRiderLicenseExpiry, missingRequiredRiderDocuments, riderVerificationComplete } from "./riderDocumentRequirements";

export type RiderAvailabilityStatus = "OFFLINE" | "ONLINE" | "BUSY";
export type RiderManualAvailability = Exclude<RiderAvailabilityStatus, "BUSY">;

function availabilityData(profile: {
  availabilityStatus?: RiderAvailabilityStatus;
  availabilityUpdatedAt?: Date | null;
  lastOnlineAt?: Date | null;
  lastOfflineAt?: Date | null;
  availabilityLocationSharingEnabled?: boolean;
}) {
  const availabilityLocationSharingEnabled = profile.availabilityLocationSharingEnabled === true;
  return {
    availabilityStatus: profile.availabilityStatus ?? "OFFLINE",
    availabilityUpdatedAt: profile.availabilityUpdatedAt ?? null,
    lastOnlineAt: profile.lastOnlineAt ?? null,
    lastOfflineAt: profile.lastOfflineAt ?? null,
    availabilityLocationSharingEnabled,
    locationSharingEnabled: availabilityLocationSharingEnabled
  };
}

async function findRider(userId: string) {
  const user = await User.findById(userId).select("role status emailVerified").lean();
  if (!user || user.role !== "RIDER") {
    throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
  }
  const profile = await RiderProfile.findOne({ userId })
    .select("+profilePhoto.storagePath +cnicFront.storagePath +cnicBack.storagePath +drivingLicenseImage.storagePath +vehicleRegistrationDocument.storagePath")
    .lean();
  if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider profile was not found.");
  return { user, profile };
}

export async function getRiderAvailability(userId: string) {
  const { user, profile } = await findRider(userId);
  const status = profile.availabilityStatus ?? "OFFLINE";
  if ((user.status !== "ACTIVE" || user.emailVerified !== true || profile.status !== "APPROVED" || !riderVerificationComplete(profile)) &&
    (status !== "OFFLINE" || profile.availabilityLocationSharingEnabled === true)) {
    const now = new Date();
    const updated = await RiderProfile.findOneAndUpdate(
      { _id: profile._id, userId },
      {
        $set: {
          availabilityStatus: "OFFLINE",
          availabilityUpdatedAt: now,
          lastOfflineAt: now,
          availabilityLocationSharingEnabled: false,
          availabilityLocationConsentAt: null,
          locationSharingEnabled: false,
          locationSharingConsentAt: null
        },
        $unset: { availabilityLocation: "", currentLocation: "" }
      },
      { new: true }
    ).lean();
    return availabilityData(updated ?? { availabilityStatus: "OFFLINE", availabilityUpdatedAt: now, lastOfflineAt: now });
  }
  return availabilityData(profile);
}

export async function updateRiderAvailability(userId: string, requested: RiderManualAvailability) {
  const { user, profile } = await findRider(userId);
  const current = profile.availabilityStatus ?? "OFFLINE";
  if (current === requested && requested === "OFFLINE") {
    const updated = await RiderProfile.findOneAndUpdate(
      { _id: profile._id, userId, availabilityStatus: "OFFLINE" },
      {
        $set: {
          availabilityLocationSharingEnabled: false,
          availabilityLocationConsentAt: null,
          locationSharingEnabled: false,
          locationSharingConsentAt: null
        },
        $unset: { availabilityLocation: "", currentLocation: "" }
      },
      { new: true }
    ).lean();
    return availabilityData(updated ?? profile);
  }

  if (requested === "ONLINE") {
    const rejectOnline = async (message: string, field: string) => {
      if (current !== "OFFLINE") {
        const now = new Date();
        await RiderProfile.updateOne(
          { _id: profile._id, userId },
          {
            $set: {
              availabilityStatus: "OFFLINE",
              availabilityUpdatedAt: now,
              lastOfflineAt: now,
              availabilityLocationSharingEnabled: false,
              availabilityLocationConsentAt: null,
              locationSharingEnabled: false,
              locationSharingConsentAt: null
            },
            $unset: { availabilityLocation: "", currentLocation: "" }
          }
        );
      }
      throw new RiderError(403, "INVALID_STATUS_TRANSITION", message, [field]);
    };
    if (profile.status !== "APPROVED") await rejectOnline("Only approved riders can go online.", "status");
    if (user.status !== "ACTIVE") await rejectOnline("Your rider account must be active to go online.", "accountStatus");
    if (user.emailVerified !== true) await rejectOnline("Verify your email before going online.", "emailVerified");
    if (!hasValidRiderLicenseExpiry(profile.licenseExpiryDate)) {
      await rejectOnline("A valid, unexpired driving license is required to go online.", "licenseExpiryDate");
    }
    if (missingRequiredRiderDocuments(profile).length > 0) {
      await rejectOnline("Required rider verification documents are incomplete.", "documents");
    }
    if (current === "ONLINE") return availabilityData(profile);
    if (current !== "OFFLINE") {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A rider can only go online from offline.", ["availabilityStatus"]);
    }
  } else if (current !== "ONLINE") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A rider can only go offline from online.", ["availabilityStatus"]);
  }

  const now = new Date();
  const update = requested === "ONLINE"
    ? { availabilityStatus: requested, availabilityUpdatedAt: now, lastOnlineAt: now }
    : {
        availabilityStatus: requested,
        availabilityUpdatedAt: now,
        lastOfflineAt: now,
        availabilityLocationSharingEnabled: false,
        availabilityLocationConsentAt: null,
        locationSharingEnabled: false,
        locationSharingConsentAt: null
      };
  const updated = await RiderProfile.findOneAndUpdate(
    {
      _id: profile._id,
      userId,
      ...(requested === "ONLINE" ? { status: "APPROVED" } : {}),
      availabilityStatus: current === "OFFLINE" ? { $in: ["OFFLINE", null] } : current
    },
    { $set: update, ...(requested === "OFFLINE" ? { $unset: { availabilityLocation: "", currentLocation: "" } } : {}) },
    { new: true, runValidators: true }
  ).lean();
  if (!updated) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Rider status changed before the availability update could be saved.", ["availabilityStatus"]);
  }
  if (requested === "ONLINE") {
    void import("./assignmentOfferService")
      .then(({ processPendingAssignments }) => processPendingAssignments())
      .catch(() => undefined);
  }
  return availabilityData(updated);
}

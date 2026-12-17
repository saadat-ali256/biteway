import type { QueryFilter, Types } from "mongoose";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { Delivery } from "../models/Delivery";
import { RiderError } from "../utils/riderErrors";
import { disconnectNotificationUser, emitCustomerDeliveryLocationCleared } from "./notificationSocket";
import { riderVerificationComplete } from "./riderDocumentRequirements";
import type { RiderStatus } from "../validation/riderValidation";

function mask(value: string | undefined, visible = 4): string | undefined {
  if (!value) return undefined;
  const compact = value.replace(/\s/g, "");
  if (compact.length <= visible) return "*".repeat(compact.length);
  return `${"*".repeat(Math.max(4, compact.length - visible))}${compact.slice(-visible)}`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function publicDocument(document: any) {
  if (!document) return null;
  return {
    documentId: document.documentId,
    kind: document.kind,
    originalName: document.originalName,
    mimeType: document.mimeType,
    size: document.size,
    uploadedAt: document.uploadedAt
  };
}

function publicProfile(profile: any, account?: { status?: string; emailVerified?: boolean }) {
  const cnic = profile.cnicNumber as string | undefined;
  const license = profile.drivingLicenseNumber as string | undefined;
  const registration = profile.vehicleRegistrationNumber as string | undefined;
  return {
    _id: profile._id.toString(),
    userId: profile.userId.toString(),
    name: profile.name,
    email: profile.email,
    phone: profile.phone,
    address: profile.address,
    dateOfBirth: profile.dateOfBirth,
    status: profile.status,
    accountStatus: account?.status,
    emailVerified: account?.emailVerified,
    availabilityStatus: profile.availabilityStatus ?? "OFFLINE",
    availabilityUpdatedAt: profile.availabilityUpdatedAt,
    lastOnlineAt: profile.lastOnlineAt,
    lastOfflineAt: profile.lastOfflineAt,
    cnicMasked: mask(cnic) ?? profile.cnicMasked,
    licenseMasked: mask(license) ?? profile.licenseMasked,
    vehicleRegistrationMasked: mask(registration) ?? profile.vehicleRegistrationMasked,
    drivingLicenseNumber: undefined,
    vehicleRegistrationNumber: undefined,
    licenseExpiryDate: profile.licenseExpiryDate,
    vehicleType: profile.vehicleType,
    vehicleMake: profile.vehicleMake,
    vehicleModel: profile.vehicleModel,
    vehicleMakeModel: profile.vehicleMakeModel,
    vehicleColor: profile.vehicleColor,
    reviewedBy: profile.reviewedBy?.toString(),
    reviewDate: profile.reviewDate,
    rejectionReason: profile.rejectionReason,
    verificationNotes: profile.verificationNotes,
    documents: {
      profilePhoto: publicDocument(profile.profilePhoto),
      cnicFront: publicDocument(profile.cnicFront),
      cnicBack: publicDocument(profile.cnicBack),
      drivingLicenseImage: publicDocument(profile.drivingLicenseImage),
      vehicleRegistrationDocument: publicDocument(profile.vehicleRegistrationDocument),
      insuranceDocument: publicDocument(profile.insuranceDocument)
    },
    reviewHistory: (profile.reviewHistory ?? []).map((entry: any) => ({
      action: entry.action,
      administratorId: entry.administratorId.toString(),
      at: entry.at,
      ...(entry.reason ? { reason: entry.reason } : {}),
      ...(entry.notes ? { notes: entry.notes } : {})
    })),
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt
  };
}

export async function listRiderProfiles(input: { page: number; limit: number; search?: string; status?: RiderStatus; availability?: "OFFLINE" | "ONLINE" | "BUSY" }) {
  const filter: QueryFilter<any> = {};
  if (input.status) filter.status = input.status;
  if (input.availability) {
    filter.availabilityStatus = input.availability === "OFFLINE"
      ? { $in: ["OFFLINE", null] }
      : input.availability;
  }
  if (input.search) {
    const regex = new RegExp(escapeRegex(input.search), "i");
    filter.$or = [{ name: regex }, { email: regex }, { phone: regex }];
  }
  const [profiles, total, pending, approved, rejected, suspended, online, offline, busy] = await Promise.all([
    RiderProfile.find(filter).select("-cnicNumber -drivingLicenseNumber -vehicleRegistrationNumber").sort({ createdAt: -1, _id: -1 }).skip((input.page - 1) * input.limit).limit(input.limit).lean(),
    RiderProfile.countDocuments(filter),
    RiderProfile.countDocuments({ status: "PENDING" }),
    RiderProfile.countDocuments({ status: "APPROVED" }),
    RiderProfile.countDocuments({ status: "REJECTED" }),
    RiderProfile.countDocuments({ status: "SUSPENDED" }),
    RiderProfile.countDocuments({ availabilityStatus: "ONLINE" }),
    RiderProfile.countDocuments({ $or: [{ availabilityStatus: "OFFLINE" }, { availabilityStatus: { $exists: false } }] }),
    RiderProfile.countDocuments({ availabilityStatus: "BUSY" })
  ]);
  const accounts = await User.find({ _id: { $in: profiles.map((profile) => profile.userId) } }).select("status emailVerified").lean();
  const accountById = new Map(accounts.map((account) => [account._id.toString(), account]));
  const totalPages = Math.ceil(total / input.limit);
  return {
    riders: profiles.map((profile) => publicProfile(profile, accountById.get(profile.userId.toString()))),
    pagination: { page: input.page, limit: input.limit, total, totalPages, hasNextPage: input.page < totalPages, hasPreviousPage: input.page > 1 },
    summary: { total: pending + approved + rejected + suspended, pending, approved, rejected, suspended, availability: { online, offline, busy } }
  };
}

export async function getRiderProfile(id: string) {
  const profile = await RiderProfile.findById(id).lean();
  if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider profile was not found.");
  const account = await User.findById(profile.userId).select("status emailVerified").lean();
  return publicProfile(profile, account ?? undefined);
}

function assertValidTransition(profile: any, allowed: RiderStatus[], action: string) {
  if (!allowed.includes(profile.status)) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", `Cannot ${action} a rider with status ${profile.status}.`, ["status"]);
  }
}

export async function transitionRider(
  riderId: string,
  administratorId: Types.ObjectId,
  action: "APPROVED" | "REJECTED" | "SUSPENDED" | "REACTIVATED",
  reason?: string,
  notes?: string
) {
  const profile = await RiderProfile.findById(riderId).select(
    "+profilePhoto.storagePath +cnicFront.storagePath +cnicBack.storagePath +drivingLicenseImage.storagePath +vehicleRegistrationDocument.storagePath"
  );
  if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider profile was not found.");

  if (action === "APPROVED") assertValidTransition(profile, ["PENDING"], "approve");
  if (action === "REJECTED") assertValidTransition(profile, ["PENDING"], "reject");
  if (action === "SUSPENDED") assertValidTransition(profile, ["APPROVED"], "suspend");
  if (action === "REACTIVATED") assertValidTransition(profile, ["SUSPENDED"], "reactivate");
  if ((action === "APPROVED" || action === "REACTIVATED") && !riderVerificationComplete(profile)) {
    throw new RiderError(
      409,
      "INVALID_STATUS_TRANSITION",
      "Required verification documents and a valid, unexpired driving license are needed before approval.",
      ["documents", "licenseExpiryDate"]
    );
  }

  const at = new Date();
  const status: RiderStatus = action === "REACTIVATED" ? "APPROVED" : action;
  const update: any = {
    $set: {
      status,
      ...(status !== "APPROVED" ? {
        availabilityStatus: "OFFLINE",
        availabilityUpdatedAt: at,
        lastOfflineAt: at,
        availabilityLocationSharingEnabled: false,
        availabilityLocationConsentAt: null,
        locationSharingEnabled: false,
        locationSharingConsentAt: null
      } : {}),
      reviewedBy: administratorId,
      reviewDate: at,
      ...(action === "REJECTED" ? { rejectionReason: reason } : { rejectionReason: undefined }),
      ...(notes ? { verificationNotes: notes } : {})
    },
    $push: {
      reviewHistory: { action, administratorId, at, ...(reason ? { reason } : {}), ...(notes ? { notes } : {}) }
    }
  };
  if (status !== "APPROVED") update.$unset = { availabilityLocation: "", currentLocation: "" };
  const updated = await RiderProfile.findOneAndUpdate(
    { _id: riderId, status: profile.status },
    update,
    { new: true, runValidators: true }
  ).lean();
  if (!updated) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The rider status changed during review.", ["status"]);
  if (status !== "APPROVED") {
    const activeDeliveries = await Delivery.find({ assignedRiderId: profile._id, isActive: true })
      .select("orderId customerId")
      .lean();
    await Delivery.updateMany(
      { assignedRiderId: profile._id, isActive: true },
      {
        $set: { riderLocationSharingEnabled: false, riderLocationConsentAt: null },
        $unset: { riderLocation: "" }
      }
    );
    for (const delivery of activeDeliveries) {
      emitCustomerDeliveryLocationCleared(delivery.customerId.toString(), {
        orderId: delivery.orderId.toString(),
        updatedAt: at.toISOString()
      });
    }
  }

  const revokeSessions = action === "REJECTED" || action === "SUSPENDED" || action === "REACTIVATED";
  await User.updateOne(
    { _id: profile.userId, role: "RIDER" },
    {
      $set: { status: action === "APPROVED" || action === "REACTIVATED" ? "ACTIVE" : action === "REJECTED" ? "REJECTED" : "SUSPENDED" },
      ...(revokeSessions ? { $inc: { tokenVersion: 1 } } : {})
    }
  );
  if (revokeSessions) disconnectNotificationUser(profile.userId.toString());

  const auditAction =
    action === "APPROVED" ? "RIDER_APPROVE" :
    action === "REJECTED" ? "RIDER_REJECT" :
    action === "SUSPENDED" ? "RIDER_SUSPEND" : "RIDER_REACTIVATE";
  await AdminAuditLog.create({
    administratorId,
    action: auditAction,
    entityType: "RIDER_PROFILE",
    entityId: profile._id.toString(),
    at,
    ...(reason ? { reason } : {}),
    metadata: { riderUserId: profile.userId.toString(), status }
  });

  return getRiderProfile(riderId);
}

export async function getRiderReviewHistory(riderId: string) {
  const profile = await RiderProfile.findById(riderId).select("_id reviewHistory").lean();
  if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider profile was not found.");
  return (profile.reviewHistory ?? []).map((entry: any) => ({
    action: entry.action,
    administratorId: entry.administratorId.toString(),
    at: entry.at,
    ...(entry.reason ? { reason: entry.reason } : {}),
    ...(entry.notes ? { notes: entry.notes } : {})
  })).sort((a: any, b: any) => b.at.getTime() - a.at.getTime());
}

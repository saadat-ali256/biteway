import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AssignmentHistory } from "../models/AssignmentHistory";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { RiderProfile } from "../models/RiderProfile";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import { hasValidRiderLicenseExpiry, missingRequiredRiderDocuments, riderVerificationComplete } from "../services/riderDocumentRequirements";
import { readSafeRiderDocument, storeRiderDocument } from "../utils/riderDocumentStorage";

function riderUserId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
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

async function dashboardData(userId: string) {
  const [user, profile] = await Promise.all([
    User.findById(userId).select("name email phone role status emailVerified").lean(),
    RiderProfile.findOne({ userId }).select(
      "_id userId name email phone address dateOfBirth status availabilityStatus availabilityUpdatedAt lastOnlineAt lastOfflineAt cnicMasked licenseMasked licenseExpiryDate vehicleType vehicleMake vehicleModel vehicleMakeModel vehicleRegistrationMasked vehicleColor rejectionReason verificationNotes documents reviewHistory profilePhoto cnicFront cnicBack drivingLicenseImage vehicleRegistrationDocument"
    ).lean()
  ]);
  if (!user || user.role !== "RIDER") throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
  if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider application was not found.");
  return {
    account: {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      status: user.status,
      emailVerified: user.emailVerified
    },
    profile: {
      id: profile._id.toString(),
      name: profile.name,
      email: profile.email,
      phone: profile.phone,
      address: profile.address,
      dateOfBirth: profile.dateOfBirth,
      status: profile.status,
      availabilityStatus: profile.availabilityStatus ?? "OFFLINE",
      availabilityUpdatedAt: profile.availabilityUpdatedAt ?? null,
      lastOnlineAt: profile.lastOnlineAt ?? null,
      lastOfflineAt: profile.lastOfflineAt ?? null,
      cnicMasked: profile.cnicMasked,
      licenseMasked: profile.licenseMasked,
      licenseExpiryDate: profile.licenseExpiryDate,
      vehicleType: profile.vehicleType,
      vehicleMake: profile.vehicleMake,
      vehicleModel: profile.vehicleModel,
      vehicleMakeModel: profile.vehicleMakeModel,
      vehicleRegistrationMasked: profile.vehicleRegistrationMasked,
      vehicleColor: profile.vehicleColor,
      rejectionReason: profile.rejectionReason,
      verificationNotes: profile.verificationNotes,
      documents: {
        cnicFront: publicDocument(profile.cnicFront),
        cnicBack: publicDocument(profile.cnicBack),
        profilePhoto: publicDocument(profile.profilePhoto),
        drivingLicense: publicDocument(profile.drivingLicenseImage),
        vehicleRegistration: publicDocument(profile.vehicleRegistrationDocument)
      },
      reviewHistory: (profile.reviewHistory ?? []).map((entry: any) => ({
        action: entry.action,
        administratorId: entry.administratorId.toString(),
        at: entry.at,
        ...(entry.reason ? { reason: entry.reason } : {}),
        ...(entry.notes ? { notes: entry.notes } : {})
      }))
    }
  };
}

export async function getRiderDashboard(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Rider dashboard retrieved successfully.", data: await dashboardData(riderUserId(req)) });
  } catch (error) { next(error); }
}

export async function getRiderDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await User.findById(riderUserId(req)).lean();
    if (!user || user.role !== "RIDER") {
      throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
    }
    const profile = await RiderProfile.findOne({ userId: riderUserId(req) })
      .select("+cnicFront.storagePath +cnicBack.storagePath +profilePhoto.storagePath +drivingLicenseImage.storagePath +vehicleRegistrationDocument.storagePath")
      .lean();
    if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider application was not found.");
    const documents = [profile.profilePhoto, profile.cnicFront, profile.cnicBack, profile.drivingLicenseImage, profile.vehicleRegistrationDocument].filter(Boolean) as any[];
    const documentId = req.params.documentId;
    if (!/^(?:[a-f\d]{24}|[a-f\d]{32})$/i.test(documentId)) throw new RiderError(400, "VALIDATION_ERROR", "Document ID is invalid.", ["documentId"]);
    const document = documents.find((item) => item.documentId === documentId);
    if (!document) throw new RiderError(404, "DOCUMENT_NOT_FOUND", "Document was not submitted.");
    const file = await readSafeRiderDocument(document.storagePath, document.mimeType, document.originalName);
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `inline; filename="${file.originalName.replace(/[^A-Za-z0-9_.-]/g, "_")}"`);
    res.send(file.buffer);
  } catch (error) { next(error); }
}

export async function getRiderDeliveries(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await User.findById(riderUserId(req)).lean();
    const profile = await RiderProfile.findOne({ userId: riderUserId(req) }).lean();
    if (!user || user.role !== "RIDER" || !profile) throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
    if (user.status !== "ACTIVE" || profile.status !== "APPROVED") {
      throw new RiderError(403, "INVALID_STATUS_TRANSITION", `Delivery access is unavailable while rider status is ${profile.status}.`, ["status"]);
    }
    const acceptedAssignments = await AssignmentHistory.find({
      riderId: profile._id,
      acceptedAt: { $ne: null }
    }).sort({ acceptedAt: -1, _id: -1 }).limit(100).select("deliveryId orderId acceptedAt").lean();
    const deliveryIds = [...new Map(acceptedAssignments.map((assignment) => [
      assignment.deliveryId.toString(),
      assignment.deliveryId
    ])).values()];
    const [deliveries, orders, restaurants] = deliveryIds.length
      ? await Promise.all([
          Delivery.find({ _id: { $in: deliveryIds } })
            .select("_id orderId restaurantId deliveryStatus acceptedAt pickedUpAt startedAt deliveredAt cancelledAt failureReason proofOfDelivery")
            .lean(),
          Order.find({ _id: { $in: acceptedAssignments.map((assignment) => assignment.orderId) } })
            .select("_id status deliveryFee paymentMethod total")
            .lean(),
          Restaurant.find({ _id: { $in: await Delivery.distinct("restaurantId", { _id: { $in: deliveryIds } }) } })
            .select("_id name")
            .lean()
        ])
      : [[], [], []];
    const deliveryById = new Map(deliveries.map((delivery) => [delivery._id.toString(), delivery]));
    const orderById = new Map(orders.map((order) => [order._id.toString(), order]));
    const restaurantById = new Map(restaurants.map((restaurant) => [restaurant._id.toString(), restaurant]));
    const deliveryRecords = acceptedAssignments.flatMap((assignment) => {
      const delivery = deliveryById.get(assignment.deliveryId.toString());
      const order = orderById.get(assignment.orderId.toString());
      if (!delivery || !order) return [];
      const restaurant = restaurantById.get(delivery.restaurantId.toString());
      return [{
        deliveryId: delivery._id.toString(),
        orderId: order._id.toString(),
        orderReference: order._id.toString().slice(-8).toUpperCase(),
        orderStatus: order.status,
        deliveryStatus: delivery.deliveryStatus,
        restaurantName: restaurant?.name ?? null,
        deliveryFeeCents: Math.max(0, Number(order.deliveryFee ?? 0)),
        paymentMethod: order.paymentMethod ?? "COD",
        failureReason: delivery.failureReason ?? null,
        proofOfDelivery: (delivery as any).proofOfDelivery?.recordedAt ? {
          note: (delivery as any).proofOfDelivery.note ?? "",
          hasPhoto: Boolean((delivery as any).proofOfDelivery.photo?.documentId),
          recordedAt: (delivery as any).proofOfDelivery.recordedAt
        } : null,
        acceptedAt: assignment.acceptedAt,
        pickedUpAt: delivery.pickedUpAt ?? null,
        startedAt: delivery.startedAt ?? null,
        deliveredAt: delivery.deliveredAt ?? null,
        cancelledAt: delivery.cancelledAt ?? null
      }];
    });
    res.json({ success: true, message: "Rider delivery history retrieved successfully.", data: { deliveries: deliveryRecords } });
  } catch (error) { next(error); }
}

export async function resubmitRiderApplication(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await User.findById(riderUserId(req)).lean();
    if (!user || user.role !== "RIDER") throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
    if (!user.emailVerified) throw new AuthError(400, "EMAIL_NOT_VERIFIED", "Verify your email before resubmitting.");
    const profile = await RiderProfile.findOne({ userId: riderUserId(req) }).select(
      "+profilePhoto.storagePath +cnicFront.storagePath +cnicBack.storagePath +drivingLicenseImage.storagePath +vehicleRegistrationDocument.storagePath"
    );
    if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider application was not found.");
    const isApprovedDocumentCorrection = profile.status === "APPROVED" && !riderVerificationComplete(profile);
    if (profile.status !== "PENDING" && profile.status !== "REJECTED" && !isApprovedDocumentCorrection) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This rider application cannot be resubmitted from its current status.", ["status"]);
    }
    const body = req.body as Record<string, unknown>;
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
    const allowed = new Set(["address", "dateOfBirth", "cnicNumber", "drivingLicenseNumber", "licenseExpiryDate", "vehicleType", "vehicleMake", "vehicleModel", "vehicleColor", "vehicleRegistrationNumber", "documents"]);
    const unsupported = Object.keys(body).filter((key) => !allowed.has(key));
    if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);

    const docs = body.documents === undefined ? {} : body.documents;
    if (typeof docs !== "object" || docs === null || Array.isArray(docs)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Documents must be provided as an object.", ["documents"]);
    }
    const documentFields = [
      ["cnicFront", "CNIC_FRONT"],
      ["cnicBack", "CNIC_BACK"],
      ["profilePhoto", "PROFILE_PHOTO"],
      ["drivingLicense", "LICENSE"],
      ["vehicleRegistration", "VEHICLE_REGISTRATION"]
    ] as const;
    for (const [field] of documentFields) {
      const input = (docs as Record<string, unknown>)[field];
      if (input !== undefined && (typeof input !== "object" || input === null || Array.isArray(input))) {
        throw new RiderError(400, "VALIDATION_ERROR", "Document information is incomplete.", ["documents"]);
      }
    }
    const requestedExpiry = body.licenseExpiryDate;
    if (requestedExpiry !== undefined && typeof requestedExpiry !== "string") {
      throw new RiderError(400, "VALIDATION_ERROR", "License expiry date must be a date string.", ["licenseExpiryDate"]);
    }
    const parsedExpiry = typeof requestedExpiry === "string" ? new Date(requestedExpiry) : undefined;
    if (parsedExpiry && !hasValidRiderLicenseExpiry(parsedExpiry)) {
      throw new RiderError(400, "VALIDATION_ERROR", "License expiry date must be in the future.", ["licenseExpiryDate"]);
    }
    if (isApprovedDocumentCorrection) {
      const missing = missingRequiredRiderDocuments(profile);
      const uploadFields: Record<string, string> = {
        profilePhoto: "profilePhoto",
        cnicFront: "cnicFront",
        cnicBack: "cnicBack",
        drivingLicenseImage: "drivingLicense",
        vehicleRegistrationDocument: "vehicleRegistration"
      };
      const missingUploads = missing.filter((field) => !(docs as Record<string, unknown>)[uploadFields[field]]);
      if (missingUploads.length) {
        throw new RiderError(400, "VALIDATION_ERROR", "Upload all missing verification documents before resubmitting.", ["documents"]);
      }
      if (!hasValidRiderLicenseExpiry(parsedExpiry ?? profile.licenseExpiryDate)) {
        throw new RiderError(400, "VALIDATION_ERROR", "A valid, unexpired driving license is required before resubmitting.", ["licenseExpiryDate"]);
      }
    }

    const set: Record<string, unknown> = { status: "PENDING", rejectionReason: undefined };
    for (const field of ["address", "vehicleType", "vehicleMake", "vehicleModel", "vehicleColor", "vehicleRegistrationNumber"]) {
      if (body[field] !== undefined) set[field] = typeof body[field] === "string" ? body[field].trim() : body[field];
    }
    if (body.vehicleMake !== undefined || body.vehicleModel !== undefined) {
      const make = typeof body.vehicleMake === "string" ? body.vehicleMake.trim() : profile.vehicleMake ?? "";
      const model = typeof body.vehicleModel === "string" ? body.vehicleModel.trim() : profile.vehicleModel ?? "";
      set.vehicleMakeModel = `${make} ${model}`.trim();
    }
    if (Object.keys(docs).length > 0) {
      for (const [field, kind] of documentFields) {
        const input = (docs as Record<string, unknown>)[field];
        if (input !== undefined) {
          const documentInput = input as Record<string, unknown>;
          if (typeof documentInput.fileName !== "string" || typeof documentInput.mimeType !== "string" || typeof documentInput.base64 !== "string") {
            throw new RiderError(400, "VALIDATION_ERROR", "Document information is incomplete.", ["documents"]);
          }
          const stored = await storeRiderDocument(kind as any, { fileName: documentInput.fileName, mimeType: documentInput.mimeType, base64: documentInput.base64 });
          const target = field === "drivingLicense" ? "drivingLicenseImage" : field === "vehicleRegistration" ? "vehicleRegistrationDocument" : field;
          set[target] = stored;
        }
      }
    }
    if (typeof body.cnicNumber === "string") {
      const value = body.cnicNumber.trim();
      set.cnicNumber = value;
      set.cnicMasked = `***${value.replace(/\s/g, "").slice(-4)}`;
    }
    if (typeof body.drivingLicenseNumber === "string") {
      const value = body.drivingLicenseNumber.trim();
      set.drivingLicenseNumber = value;
      set.licenseMasked = `***${value.replace(/\s/g, "").slice(-4)}`;
    }
    if (parsedExpiry) set.licenseExpiryDate = parsedExpiry;
    if (typeof body.dateOfBirth === "string") set.dateOfBirth = new Date(body.dateOfBirth);
    if (isApprovedDocumentCorrection) {
      const candidate = {
        profilePhoto: set.profilePhoto ?? profile.profilePhoto,
        cnicFront: set.cnicFront ?? profile.cnicFront,
        cnicBack: set.cnicBack ?? profile.cnicBack,
        drivingLicenseImage: set.drivingLicenseImage ?? profile.drivingLicenseImage,
        vehicleRegistrationDocument: set.vehicleRegistrationDocument ?? profile.vehicleRegistrationDocument,
        licenseExpiryDate: set.licenseExpiryDate ?? profile.licenseExpiryDate
      };
      if (!riderVerificationComplete(candidate)) {
        throw new RiderError(400, "VALIDATION_ERROR", "Complete all required verification documents and provide a valid license expiry date.", ["documents", "licenseExpiryDate"]);
      }
      Object.assign(set, {
        availabilityStatus: "OFFLINE",
        availabilityUpdatedAt: new Date(),
        lastOfflineAt: new Date(),
        availabilityLocationSharingEnabled: false,
        availabilityLocationConsentAt: null,
        locationSharingEnabled: false,
        locationSharingConsentAt: null,
        availabilityLocation: undefined,
        currentLocation: undefined
      });
    }
    Object.assign(profile, set);
    await profile.save();
    if (isApprovedDocumentCorrection) {
      await RiderProfile.updateOne({ _id: profile._id }, { $unset: { availabilityLocation: "", currentLocation: "" } });
    }
    await User.updateOne({ _id: riderUserId(req), role: "RIDER" }, { $set: { status: "PENDING" } });
    res.json({ success: true, message: "Rider application resubmitted for review.", data: await dashboardData(riderUserId(req)) });
  } catch (error) { next(error); }
}

export async function updateRiderProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = riderUserId(req);
    const user = await User.findById(userId).lean();
    if (!user || user.role !== "RIDER") throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
    const profile = await RiderProfile.findOne({ userId });
    if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider profile was not found.");

    const body = req.body as Record<string, unknown>;
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
    }
    const allowed = new Set(["phone", "address", "vehicleType", "vehicleMake", "vehicleModel", "vehicleColor"]);
    const unsupported = Object.keys(body).filter((key) => !allowed.has(key));
    if (unsupported.length) {
      throw new RiderError(400, "VALIDATION_ERROR", "Request contains protected or unsupported fields.", unsupported);
    }

    const update: Record<string, string> = {};
    if ("phone" in body) {
      if (typeof body.phone !== "string" || body.phone.trim().length < 7 || body.phone.trim().length > 25) {
        throw new RiderError(400, "VALIDATION_ERROR", "Phone must be between 7 and 25 characters.", ["phone"]);
      }
      update.phone = body.phone.trim();
    }
    if ("address" in body) {
      if (typeof body.address !== "string" || body.address.trim().length < 5 || body.address.trim().length > 300) {
        throw new RiderError(400, "VALIDATION_ERROR", "Address must be between 5 and 300 characters.", ["address"]);
      }
      update.address = body.address.trim();
    }
    for (const [key, max] of [["vehicleType", 40], ["vehicleMake", 60], ["vehicleModel", 60], ["vehicleColor", 40]] as const) {
      if (key in body) {
        if (typeof body[key] !== "string" || body[key].trim().length < 1 || body[key].trim().length > max) {
          throw new RiderError(400, "VALIDATION_ERROR", `${key} must be between 1 and ${max} characters.`, [key]);
        }
        update[key] = body[key].trim();
      }
    }
    if (Object.keys(update).length === 0) {
      throw new RiderError(400, "VALIDATION_ERROR", "Provide at least one profile or vehicle field to update.");
    }

    if ("vehicleMake" in update || "vehicleModel" in update) {
      const make = update.vehicleMake ?? profile.vehicleMake ?? "";
      const model = update.vehicleModel ?? profile.vehicleModel ?? "";
      update.vehicleMakeModel = `${make} ${model}`.trim();
    }

    Object.assign(profile, update);
    await profile.save();
    if (update.phone) {
      await User.updateOne({ _id: userId, role: "RIDER" }, { $set: { phone: update.phone } });
    }
    res.json({ success: true, message: "Rider profile and vehicle details updated.", data: await dashboardData(userId) });
  } catch (error) { next(error); }
}

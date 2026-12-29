import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { User } from "../models/User";
import { Restaurant } from "../models/Restaurant";
import { AuthError } from "../utils/authErrors";
import { LocationAuditLog } from "../models/LocationAuditLog";
import { AdminRestaurantError } from "../utils/adminRestaurantErrors";
import { effectiveDeliveryRadiusKm, fromGeoJsonPoint, validateLatLng } from "../utils/geospatial";
import { getPrivateDocumentStorage } from "../utils/privateDocumentStorage";
import { readRestaurantDocument, storeRestaurantDocument, type RestaurantDocumentInput } from "../utils/restaurantDocumentStorage";
import { validateRestaurantId } from "../validation/adminRestaurantValidation";
import { ensureCommunityProfileForUser, updateMyProfileMedia } from "../services/communityProfileService";

function ownerId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
}

function parseDocument(value: unknown): RestaurantDocumentInput | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null) throw new AuthError(400, "VALIDATION_ERROR", "Document information is invalid.", ["document"]);
  const input = value as Record<string, unknown>;
  if (typeof input.fileName !== "string" || typeof input.mimeType !== "string" || typeof input.base64 !== "string") {
    throw new AuthError(400, "VALIDATION_ERROR", "Document information is incomplete.", ["document"]);
  }
  if (input.fileName.length > 180 || input.base64.length > 14_000_000) {
    throw new AuthError(400, "VALIDATION_ERROR", "Document is too large.", ["document"]);
  }
  return { fileName: input.fileName, mimeType: input.mimeType, base64: input.base64 };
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

const operatingDays = [
  ["monday", "Mon"],
  ["tuesday", "Tue"],
  ["wednesday", "Wed"],
  ["thursday", "Thu"],
  ["friday", "Fri"],
  ["saturday", "Sat"],
  ["sunday", "Sun"]
] as const;

function parseOperatingSchedule(value: unknown) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AuthError(400, "VALIDATION_ERROR", "Weekly operating hours are invalid.", ["operatingSchedule"]);
  }
  const input = value as Record<string, unknown>;
  if (Object.keys(input).length !== operatingDays.length || operatingDays.some(([day]) => !(day in input))) {
    throw new AuthError(400, "VALIDATION_ERROR", "Provide operating hours for every day of the week.", ["operatingSchedule"]);
  }
  const schedule: Record<string, { open: string; close: string; closed: boolean }> = {};
  for (const [day] of operatingDays) {
    const entry = input[day];
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new AuthError(400, "VALIDATION_ERROR", `Hours for ${day} are invalid.`, ["operatingSchedule"]);
    }
    const values = entry as Record<string, unknown>;
    if (Object.keys(values).some((key) => !["open", "close", "closed"].includes(key)) ||
        typeof values.closed !== "boolean" || typeof values.open !== "string" || typeof values.close !== "string") {
      throw new AuthError(400, "VALIDATION_ERROR", `Hours for ${day} are invalid.`, ["operatingSchedule"]);
    }
    const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (!values.closed && (!timePattern.test(values.open) || !timePattern.test(values.close) || values.open === values.close)) {
      throw new AuthError(400, "VALIDATION_ERROR", `Opening and closing times for ${day} are invalid.`, ["operatingSchedule"]);
    }
    schedule[day] = { open: values.open, close: values.close, closed: values.closed };
  }
  return schedule;
}

function operatingHoursLabel(schedule: Record<string, { open: string; close: string; closed: boolean }>) {
  return operatingDays.map(([day, label]) => {
    const hours = schedule[day];
    return `${label} ${hours.closed ? "Closed" : `${hours.open}-${hours.close}`}`;
  }).join(" · ");
}

function parseProfileImage(value: unknown, kind: "LOGO" | "COVER"): RestaurantDocumentInput | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value) ||
      Object.keys(value).some((key) => !["fileName", "mimeType", "base64"].includes(key))) {
    throw new AuthError(400, "VALIDATION_ERROR", "Restaurant profile image information is invalid.", [kind === "LOGO" ? "logo" : "coverImage"]);
  }
  const document = parseDocument(value);
  if (!document || !["image/jpeg", "image/png", "image/webp"].includes(document.mimeType)) {
    throw new AuthError(400, "VALIDATION_ERROR", "Restaurant profile images must be JPEG, PNG, or WebP.", [kind === "LOGO" ? "logo" : "coverImage"]);
  }
  return document;
}

export async function submitRestaurantApplication(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await User.findById(ownerId(req)).select("role emailVerified status").lean();
    if (!user || (user.role !== "RESTAURANT_OWNER" && user.role !== "RESTAURANT")) {
      throw new AuthError(403, "FORBIDDEN", "Restaurant owner access is required.");
    }
    if (!user.emailVerified) throw new AuthError(400, "EMAIL_NOT_VERIFIED", "Verify your email before submitting a restaurant application.");
    if (user.status === "SUSPENDED") throw new AuthError(403, "FORBIDDEN", "Suspended restaurant owners cannot submit applications.");

    const body = req.body as Record<string, unknown>;
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new AuthError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
    }
    const allowed = new Set(["restaurantName", "restaurantDescription", "restaurantAddress", "contactPhone", "contactEmail", "cuisineCategory", "operatingHours", "documents"]);
    const unsupported = Object.keys(body).filter((key) => !allowed.has(key));
    if (unsupported.length) throw new AuthError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);

    if (typeof body.restaurantName !== "string" || body.restaurantName.trim().length < 2 || body.restaurantName.trim().length > 150) {
      throw new AuthError(400, "VALIDATION_ERROR", "Restaurant name must be between 2 and 150 characters.", ["restaurantName"]);
    }
    if (typeof body.restaurantAddress !== "string" || body.restaurantAddress.trim().length < 5 || body.restaurantAddress.trim().length > 300) {
      throw new AuthError(400, "VALIDATION_ERROR", "Restaurant address must be between 5 and 300 characters.", ["restaurantAddress"]);
    }
    if (typeof body.contactPhone !== "string" || body.contactPhone.trim().length < 7 || body.contactPhone.trim().length > 25) {
      throw new AuthError(400, "VALIDATION_ERROR", "Restaurant contact phone is invalid.", ["contactPhone"]);
    }
    if (typeof body.contactEmail !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.contactEmail.trim())) {
      throw new AuthError(400, "VALIDATION_ERROR", "Restaurant contact email is invalid.", ["contactEmail"]);
    }

    const restaurant = await Restaurant.findOne({ ownerId: ownerId(req) })
      .select("+logo.storagePath +coverImage.storagePath +businessRegistrationDocument.storagePath +ownerIdentityDocument.storagePath +additionalDocument.storagePath")
      .lean();
    if (!restaurant) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant application was not found.");
    if (restaurant.status === "APPROVED" || restaurant.status === "ACTIVE") {
      throw new AdminRestaurantError(409, "INVALID_STATUS_TRANSITION", "Approved restaurants cannot resubmit the initial application.");
    }

    const documents = typeof body.documents === "object" && body.documents !== null ? body.documents as Record<string, unknown> : {};
    const [logo, cover, business, identity, additional] = await Promise.all([
      documents.logo ? storeRestaurantDocument("LOGO", parseDocument(documents.logo)!) : Promise.resolve(undefined),
      documents.coverImage ? storeRestaurantDocument("COVER", parseDocument(documents.coverImage)!) : Promise.resolve(undefined),
      documents.businessRegistration ? storeRestaurantDocument("BUSINESS_REGISTRATION", parseDocument(documents.businessRegistration)!) : Promise.resolve(undefined),
      documents.ownerIdentity ? storeRestaurantDocument("OWNER_IDENTITY", parseDocument(documents.ownerIdentity)!) : Promise.resolve(undefined),
      documents.additional ? storeRestaurantDocument("ADDITIONAL", parseDocument(documents.additional)!) : Promise.resolve(undefined)
    ]);

    const update: Record<string, unknown> = {
      name: body.restaurantName.trim(),
      description: typeof body.restaurantDescription === "string" ? body.restaurantDescription.trim().slice(0, 1000) : "",
      address: body.restaurantAddress.trim(),
      contactPhone: body.contactPhone.trim(),
      contactEmail: body.contactEmail.trim().toLowerCase(),
      cuisineCategory: typeof body.cuisineCategory === "string" ? body.cuisineCategory.trim().slice(0, 100) : "",
      operatingHours: typeof body.operatingHours === "string" ? body.operatingHours.trim().slice(0, 300) : "",
      status: "PENDING",
      rejectionReason: undefined
    };
    if (logo) update.logo = logo;
    if (cover) update.coverImage = cover;
    if (business) update.businessRegistrationDocument = business;
    if (identity) update.ownerIdentityDocument = identity;
    if (additional) update.additionalDocument = additional;

    const updated = await Restaurant.findOneAndUpdate(
      { _id: restaurant._id, ownerId: ownerId(req), status: { $in: ["PENDING", "REJECTED"] } },
      { $set: update },
      { new: true, runValidators: true }
    );
    if (!updated) throw new AdminRestaurantError(409, "INVALID_STATUS_TRANSITION", "This application cannot be resubmitted from its current status.");
    await User.updateOne({ _id: ownerId(req), role: { $in: ["RESTAURANT_OWNER", "RESTAURANT"] } }, { $set: { role: "RESTAURANT_OWNER", status: "PENDING" } });

    res.json({ success: true, message: "Restaurant application submitted for review.", data: await ownerDashboardData(ownerId(req)) });
  } catch (error) { next(error); }
}

async function ownerDashboardData(userId: string, restaurantId?: string) {
  const user = await User.findById(userId).lean();
  const restaurant = await Restaurant.findOne({
    ownerId: userId,
    ...(restaurantId ? { _id: restaurantId } : {})
  }).lean();
  if (!user || !restaurant) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant application was not found.");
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
    restaurant: {
      id: restaurant._id.toString(),
      name: restaurant.name,
      description: restaurant.description,
      address: restaurant.address,
      contactPhone: restaurant.contactPhone,
      contactEmail: restaurant.contactEmail,
      cuisineCategory: restaurant.cuisineCategory,
      operatingHours: restaurant.operatingHours,
      operatingSchedule: restaurant.operatingSchedule ?? null,
      isAvailable: restaurant.isAvailable !== false,
      deliveryCoverageKm: effectiveDeliveryRadiusKm(restaurant.deliveryCoverageKm),
      configuredDeliveryCoverageKm: restaurant.deliveryCoverageKm ?? 5,
      deliveryArea: restaurant.deliveryArea ?? "",
      defaultPrepMinutes: restaurant.defaultPrepMinutes ?? 25,
      location: Array.isArray(restaurant.location?.coordinates) && restaurant.location.coordinates.length === 2
        ? {
            longitude: Number(restaurant.location.coordinates[0]),
            latitude: Number(restaurant.location.coordinates[1])
          }
        : null,
      locationUpdatedAt: restaurant.locationUpdatedAt ?? null,
      galleryImages: (restaurant.galleryImages ?? []).map((img: any) => ({
        documentId: img.documentId,
        originalName: img.originalName,
        uploadedAt: img.uploadedAt,
        url: `/api/restaurants/${restaurant._id}/gallery/${encodeURIComponent(img.documentId)}`
      })),
      logoUrl: restaurant.logo?.documentId && restaurant.logo.mimeType.startsWith("image/")
        ? `/api/restaurants/${restaurant._id}/images/logo?v=${encodeURIComponent(restaurant.logo.documentId)}`
        : null,
      coverImageUrl: restaurant.coverImage?.documentId && restaurant.coverImage.mimeType.startsWith("image/")
        ? `/api/restaurants/${restaurant._id}/images/cover?v=${encodeURIComponent(restaurant.coverImage.documentId)}`
        : null,
      status: restaurant.status,
      rejectionReason: restaurant.rejectionReason,
      reviewHistory: (restaurant.reviewHistory ?? []).map((entry: any) => ({
        action: entry.action,
        administratorId: entry.administratorId.toString(),
        at: entry.at,
        ...(entry.reason ? { reason: entry.reason } : {})
      })),
      documents: {
        logo: publicDocument(restaurant.logo),
        coverImage: publicDocument(restaurant.coverImage),
        businessRegistration: publicDocument(restaurant.businessRegistrationDocument),
        ownerIdentity: publicDocument(restaurant.ownerIdentityDocument),
        additional: publicDocument(restaurant.additionalDocument)
      }
    }
  };
}

type RestaurantProfileFilter = {
  _id?: string;
  ownerId?: string;
  status?: { $in: Array<"PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | "ACTIVE"> };
};

async function updateRestaurantProfileRecord(
  filter: RestaurantProfileFilter,
  input: unknown,
  actor?: { actorId: string; actorRole: "RESTAURANT_OWNER" | "SUPER_ADMIN" | "ADMIN" | "STAFF" }
) {
    const body = input as Record<string, unknown>;
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new AuthError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
    }
    const allowed = new Set([
      "name", "description", "address", "contactPhone", "contactEmail", "cuisineCategory",
      "operatingSchedule", "isAvailable", "deliveryCoverageKm", "deliveryArea", "defaultPrepMinutes", "documents", "location"
    ]);
    const unsupported = Object.keys(body).filter((key) => !allowed.has(key));
    if (unsupported.length) throw new AuthError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
    if (Object.keys(body).length === 0) throw new AuthError(400, "VALIDATION_ERROR", "At least one restaurant profile field must be provided.");

    const existingRestaurant = await Restaurant.findOne(filter).select("address location deliveryCoverageKm ownerId").lean();
    if (!existingRestaurant) {
      throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
    }

    const update: Record<string, unknown> = {};
    const textFields: Array<[string, number, number]> = [
      ["name", 2, 150],
      ["address", 5, 300],
      ["contactPhone", 7, 25]
    ];
    for (const [field, minimum, maximum] of textFields) {
      if (!(field in body)) continue;
      if (typeof body[field] !== "string" || body[field].trim().length < minimum || body[field].trim().length > maximum) {
        throw new AuthError(400, "VALIDATION_ERROR", `${field} is invalid.`, [field]);
      }
      update[field] = body[field].trim();
    }
    if ("description" in body) {
      if (typeof body.description !== "string" || body.description.length > 1000) {
        throw new AuthError(400, "VALIDATION_ERROR", "Description must not exceed 1000 characters.", ["description"]);
      }
      update.description = body.description.trim();
    }
    if ("contactEmail" in body) {
      if (typeof body.contactEmail !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.contactEmail.trim())) {
        throw new AuthError(400, "VALIDATION_ERROR", "Restaurant contact email is invalid.", ["contactEmail"]);
      }
      update.contactEmail = body.contactEmail.trim().toLowerCase();
    }
    if ("cuisineCategory" in body) {
      if (typeof body.cuisineCategory !== "string" || body.cuisineCategory.trim().length > 100) {
        throw new AuthError(400, "VALIDATION_ERROR", "Cuisine category must not exceed 100 characters.", ["cuisineCategory"]);
      }
      update.cuisineCategory = body.cuisineCategory.trim();
    }
    if ("isAvailable" in body) {
      if (typeof body.isAvailable !== "boolean") throw new AuthError(400, "VALIDATION_ERROR", "Availability must be a boolean.", ["isAvailable"]);
      update.isAvailable = body.isAvailable;
    }
    if ("deliveryCoverageKm" in body) {
      const km = Number(body.deliveryCoverageKm);
      if (!Number.isFinite(km) || km < 0.5 || km > 5) {
        throw new AuthError(400, "VALIDATION_ERROR", "Delivery coverage must be between 0.5 km and 5 km.", ["deliveryCoverageKm"]);
      }
      update.deliveryCoverageKm = Math.round(km * 10) / 10;
    }
    if ("deliveryArea" in body) {
      if (typeof body.deliveryArea !== "string" || body.deliveryArea.length > 200) {
        throw new AuthError(400, "VALIDATION_ERROR", "Delivery area must not exceed 200 characters.", ["deliveryArea"]);
      }
      update.deliveryArea = body.deliveryArea.trim();
    }
    if ("defaultPrepMinutes" in body) {
      const mins = Number(body.defaultPrepMinutes);
      if (!Number.isSafeInteger(mins) || mins < 5 || mins > 180) {
        throw new AuthError(400, "VALIDATION_ERROR", "Default prep minutes must be 5–180.", ["defaultPrepMinutes"]);
      }
      update.defaultPrepMinutes = mins;
    }
    if ("operatingSchedule" in body) {
      const schedule = parseOperatingSchedule(body.operatingSchedule);
      update.operatingSchedule = schedule;
      update.operatingHours = operatingHoursLabel(schedule);
    }
    if ("location" in body) {
      const loc = body.location as Record<string, unknown> | null;
      if (!loc || typeof loc !== "object" || Array.isArray(loc)) {
        throw new AuthError(400, "VALIDATION_ERROR", "Restaurant location coordinates are invalid.", ["location"]);
      }
      const validated = validateLatLng(loc.latitude, loc.longitude, "location");
      update.location = { type: "Point", coordinates: [validated.longitude, validated.latitude] };
      update.locationUpdatedAt = new Date();
      if (actor?.actorId) {
        update.locationUpdatedBy = actor.actorId;
      }
    }

    let logoInput: RestaurantDocumentInput | undefined;
    let coverInput: RestaurantDocumentInput | undefined;
    if ("documents" in body) {
      if (typeof body.documents !== "object" || body.documents === null || Array.isArray(body.documents)) {
        throw new AuthError(400, "VALIDATION_ERROR", "Restaurant profile images are invalid.", ["documents"]);
      }
      const documents = body.documents as Record<string, unknown>;
      const invalid = Object.keys(documents).filter((key) => !["logo", "coverImage"].includes(key));
      if (invalid.length) throw new AuthError(400, "VALIDATION_ERROR", "Only logo and cover images can be changed here.", invalid);
      logoInput = parseProfileImage(documents.logo, "LOGO");
      coverInput = parseProfileImage(documents.coverImage, "COVER");
      if (!logoInput && !coverInput) throw new AuthError(400, "VALIDATION_ERROR", "Select a logo or cover image to upload.", ["documents"]);
    }

    const [logo, cover] = await Promise.all([
      logoInput ? storeRestaurantDocument("LOGO", logoInput) : Promise.resolve(undefined),
      coverInput ? storeRestaurantDocument("COVER", coverInput) : Promise.resolve(undefined)
    ]);
    if (logo) update.logo = logo;
    if (cover) update.coverImage = cover;

    const saved = await Restaurant.findOneAndUpdate(
      filter,
      { $set: update },
      { new: true, runValidators: true }
    );
    if (!saved) throw new AdminRestaurantError(409, "INVALID_STATUS_TRANSITION", "Restaurant changed while the profile was being saved.");
    if ("location" in update || "address" in update || "deliveryCoverageKm" in update) {
      const prevLoc = fromGeoJsonPoint(existingRestaurant.location);
      const nextLoc = fromGeoJsonPoint(saved.location);
      const actorUserId = actor?.actorId ?? saved.ownerId?.toString();
      if (actorUserId) {
        await LocationAuditLog.create({
          actorId: actorUserId,
          actorRole: actor?.actorRole ?? "RESTAURANT_OWNER",
          restaurantId: saved._id,
          action: "RESTAURANT_LOCATION_UPDATE",
          previousAddress: existingRestaurant.address ?? null,
          newAddress: saved.address ?? null,
          ...(prevLoc ? { previousLocation: prevLoc } : {}),
          ...(nextLoc ? { newLocation: nextLoc } : {}),
          previousRadiusKm: existingRestaurant.deliveryCoverageKm ?? null,
          newRadiusKm: saved.deliveryCoverageKm ?? null,
          source: "OWNER_SETTINGS",
          at: new Date()
        }).catch(() => undefined);
      }
    }
    if (saved.ownerId) {
      const ownerUserId = saved.ownerId.toString();
      await (async () => {
        const communityProfile = await ensureCommunityProfileForUser(ownerUserId);
        let profileChanged = false;
        if ("name" in update && saved.name) {
          communityProfile.displayName = saved.name.trim().slice(0, 60);
          profileChanged = true;
        }
        if ("description" in update) {
          communityProfile.bio = (saved.description ?? "").trim().slice(0, 300);
          profileChanged = true;
        }
        if (communityProfile.linkedRestaurantId?.toString() !== saved._id.toString()) {
          communityProfile.linkedRestaurantId = saved._id;
          profileChanged = true;
        }
        if (profileChanged) await communityProfile.save();
        if (logoInput) {
          await updateMyProfileMedia(ownerUserId, "AVATAR", {
            buffer: Buffer.from(logoInput.base64, "base64"),
            mimetype: logoInput.mimeType,
            originalname: logoInput.fileName
          });
        }
        if (coverInput) {
          await updateMyProfileMedia(ownerUserId, "COVER", {
            buffer: Buffer.from(coverInput.base64, "base64"),
            mimetype: coverInput.mimeType,
            originalname: coverInput.fileName
          });
        }
      })().catch(() => undefined);
    }
    return saved;
}

export async function updateRestaurantOwnerProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = ownerId(req);
    const user = await User.findById(userId).select("role status emailVerified").lean();
    if (!user || !["RESTAURANT_OWNER", "RESTAURANT"].includes(user.role) || user.status !== "ACTIVE" || !user.emailVerified) {
      throw new AuthError(403, "FORBIDDEN", "An active, verified restaurant owner account is required.");
    }
    const restaurant = await Restaurant.findOne({ ownerId: userId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id").lean();
    if (!restaurant) throw new AuthError(403, "FORBIDDEN", "An approved restaurant is required to edit its profile.");
    await updateRestaurantProfileRecord(
      { _id: restaurant._id.toString(), ownerId: userId, status: { $in: ["APPROVED", "ACTIVE"] } },
      req.body,
      { actorId: userId, actorRole: "RESTAURANT_OWNER" }
    );
    res.json({ success: true, message: "Restaurant profile updated successfully.", data: await ownerDashboardData(userId) });
  } catch (error) { next(error); }
}

export async function getAdminManagedRestaurantDashboard(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const restaurantId = validateRestaurantId(req.params.restaurantId);
    const restaurant = await Restaurant.findById(restaurantId).select("_id ownerId").lean();
    if (!restaurant) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
    if (!restaurant.ownerId) throw new AdminRestaurantError(409, "VALIDATION_ERROR", "This restaurant has no participating owner.");
    res.json({
      success: true,
      message: "Restaurant management dashboard retrieved successfully.",
      data: await ownerDashboardData(restaurant.ownerId.toString(), restaurantId)
    });
  } catch (error) { next(error); }
}

export async function updateAdminManagedRestaurantProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const restaurantId = validateRestaurantId(req.params.restaurantId);
    const restaurant = await Restaurant.findById(restaurantId).select("_id ownerId").lean();
    if (!restaurant) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
    if (!restaurant.ownerId) throw new AdminRestaurantError(409, "VALIDATION_ERROR", "This restaurant has no participating owner.");
    await updateRestaurantProfileRecord(
      { _id: restaurantId },
      req.body,
      { actorId: String((req as AuthenticatedRequest).authenticatedUserId ?? restaurant.ownerId), actorRole: "SUPER_ADMIN" }
    );
    res.json({
      success: true,
      message: "Restaurant profile updated successfully.",
      data: await ownerDashboardData(restaurant.ownerId.toString(), restaurantId)
    });
  } catch (error) { next(error); }
}

export async function getRestaurantOwnerDashboard(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await ownerDashboardData(ownerId(req));
    res.json({ success: true, message: "Restaurant owner dashboard retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function uploadRestaurantGalleryImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = ownerId(req);
    const restaurant = await Restaurant.findOne({ ownerId: userId, status: { $in: ["APPROVED", "ACTIVE"] } });
    if (!restaurant) throw new AuthError(403, "FORBIDDEN", "An approved restaurant is required.");
    if ((restaurant.galleryImages ?? []).length >= 8) {
      throw new AuthError(400, "VALIDATION_ERROR", "You can store up to 8 gallery images.", ["galleryImages"]);
    }
    const imageInput = parseProfileImage((req.body as Record<string, unknown>)?.image, "COVER");
    if (!imageInput) throw new AuthError(400, "VALIDATION_ERROR", "A valid JPEG, PNG, or WebP image is required.", ["image"]);
    const stored = await storeRestaurantDocument("ADDITIONAL", imageInput);
    await Restaurant.findOneAndUpdate(
      { _id: restaurant._id, ownerId: userId },
      { $push: { galleryImages: stored } }
    );
    res.status(201).json({ success: true, message: "Gallery image uploaded.", data: await ownerDashboardData(userId) });
  } catch (error) { next(error); }
}

export async function deleteRestaurantGalleryImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = ownerId(req);
    const documentId = String(req.params.documentId ?? "").trim();
    const existing = await Restaurant.findOne({ ownerId: userId, status: { $in: ["APPROVED", "ACTIVE"] } })
      .select("+galleryImages.storagePath")
      .lean();
    if (!existing) throw new AuthError(403, "FORBIDDEN", "An approved restaurant is required.");
    const removedDoc = (existing.galleryImages ?? []).find((img: any) => img.documentId === documentId) as any;
    await Restaurant.findOneAndUpdate(
      { _id: existing._id, ownerId: userId, status: { $in: ["APPROVED", "ACTIVE"] } },
      { $pull: { galleryImages: { documentId } } },
      { new: true }
    );
    if (removedDoc?.storagePath) {
      void getPrivateDocumentStorage().delete("restaurant-documents", removedDoc.storagePath).catch(() => undefined);
    }
    res.json({ success: true, message: "Gallery image removed.", data: await ownerDashboardData(userId) });
  } catch (error) { next(error); }
}

export async function getRestaurantOwnerDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const restaurant = await Restaurant.findOne({ ownerId: ownerId(req) })
      .select("+logo.storagePath +coverImage.storagePath +businessRegistrationDocument.storagePath +ownerIdentityDocument.storagePath +additionalDocument.storagePath")
      .lean();
    if (!restaurant) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant application was not found.");
    const documents = [restaurant.logo, restaurant.coverImage, restaurant.businessRegistrationDocument, restaurant.ownerIdentityDocument, restaurant.additionalDocument].filter(Boolean) as any[];
    const document = documents.find((item) => item.documentId === req.params.documentId);
    if (!document) throw new AdminRestaurantError(404, "NOT_FOUND", "Document was not submitted.");
    const file = await readRestaurantDocument(document.storagePath, document.mimeType, document.originalName);
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `inline; filename="${file.originalName.replace(/[^A-Za-z0-9_.-]/g, "_")}"`);
    res.send(file.buffer);
  } catch (error) { next(error); }
}

export async function getRestaurantAdminDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const restaurant = await Restaurant.findById(req.params.restaurantId)
      .select("+logo.storagePath +coverImage.storagePath +businessRegistrationDocument.storagePath +ownerIdentityDocument.storagePath +additionalDocument.storagePath")
      .lean();
    if (!restaurant) throw new AdminRestaurantError(404, "NOT_FOUND", "Restaurant was not found.");
    const documents = [restaurant.logo, restaurant.coverImage, restaurant.businessRegistrationDocument, restaurant.ownerIdentityDocument, restaurant.additionalDocument].filter(Boolean) as any[];
    const document = documents.find((item) => item.documentId === req.params.documentId);
    if (!document) throw new AdminRestaurantError(404, "NOT_FOUND", "Document was not submitted.");
    const file = await readRestaurantDocument(document.storagePath, document.mimeType, document.originalName);
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `inline; filename="${file.originalName.replace(/[^A-Za-z0-9_.-]/g, "_")}"`);
    res.send(file.buffer);
  } catch (error) { next(error); }
}

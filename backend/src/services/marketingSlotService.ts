import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { RestaurantMarketingSlot } from "../models/RestaurantMarketingSlot";
import { Restaurant } from "../models/Restaurant";
import { getObjectStorageProvider, ObjectStorageError, type ObjectStorageNamespace } from "../utils/objectStorage";
import { safeDocumentOriginalName } from "../utils/documentValidation";
import { resolveStripeConfig } from "../config/env";
import { getStripeClient } from "./stripePaymentService";
import { RiderError } from "../utils/riderErrors";

export const MAX_MARKETING_SLOTS = 10;
export const WEEKLY_MARKETING_FEE_CENTS = 1000;

const MARKETING_NAMESPACE: ObjectStorageNamespace = "marketing-slots";
const LEGACY_MARKETING_UPLOAD_DIR = path.resolve(process.cwd(), "storage", "marketing-slots");
const SAFE_MARKETING_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}\.(?:jpg|jpeg|png|webp|mp4|webm)$/i;
const ALLOWED_IMAGE_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_VIDEO_MIME = new Set(["video/mp4", "video/webm"]);

function detectMimeByMagicBytes(buffer: Buffer, declaredMime: string): string | null {
  if (buffer.length < 12) return null;
  // JPEG
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  // PNG
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  // WEBP (RIFF....WEBP)
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  // MP4 (....ftyp)
  if (buffer.subarray(4, 8).toString("ascii") === "ftyp") return "video/mp4";
  // WEBM (EBML header 0x1A 0x45 0xDF 0xA3)
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return declaredMime === "video/webm" ? "video/webm" : "video/webm";
  }
  return null;
}

function activeSlotsFilter(now = new Date()) {
  return {
    status: "ACTIVE" as const,
    paymentStatus: "PAID" as const,
    startsAt: { $lte: now },
    $or: [{ endsAt: null }, { endsAt: { $gt: now } }]
  };
}

function slotDto(slot: any, restaurantName?: string) {
  return {
    id: slot._id.toString(),
    restaurantId: slot.restaurantId.toString(),
    ...(restaurantName ? { restaurantName } : {}),
    title: slot.title,
    mediaType: slot.mediaType as "IMAGE" | "VIDEO",
    mediaUrl: `/api/site-settings/marketing-media/${slot._id.toString()}`,
    durationWeeks: slot.durationWeeks ?? 1,
    feeCents: slot.feeCents,
    status: slot.status,
    paymentStatus: slot.paymentStatus,
    startsAt: slot.startsAt,
    endsAt: slot.endsAt ?? null,
    createdAt: slot.createdAt
  };
}

export async function getActiveMarketingSlotCount(): Promise<number> {
  return RestaurantMarketingSlot.countDocuments(activeSlotsFilter());
}

export async function listActivePublicMarketingSlots() {
  const now = new Date();
  const slots = await RestaurantMarketingSlot.find(activeSlotsFilter(now))
    .sort({ startsAt: -1, createdAt: -1 })
    .limit(MAX_MARKETING_SLOTS)
    .lean();

  if (!slots.length) return { imagePromotions: [], adVideos: [] };

  const restaurantIds = [...new Set(slots.map((s) => s.restaurantId))];
  const restaurants = await Restaurant.find({
    _id: { $in: restaurantIds },
    status: { $in: ["APPROVED", "ACTIVE"] }
  })
    .select("name")
    .lean();
  const validRestIds = new Set(restaurants.map((r) => r._id.toString()));

  const imagePromotions: Array<{ id: string; imageUrl: string; altText: string; linkUrl: string }> = [];
  const adVideos: Array<{ id: string; url: string; mimeType: string; title: string }> = [];

  for (const slot of slots) {
    const restId = slot.restaurantId.toString();
    if (!validRestIds.has(restId)) continue;
    const url = `/api/site-settings/marketing-media/${slot._id.toString()}`;
    if (slot.mediaType === "VIDEO") {
      adVideos.push({
        id: `mkt-vid-${slot._id.toString()}`,
        url,
        mimeType: slot.media?.mimeType || "video/mp4",
        title: slot.title
      });
    } else {
      imagePromotions.push({
        id: `mkt-img-${slot._id.toString()}`,
        imageUrl: url,
        altText: slot.title,
        linkUrl: `/restaurants/${encodeURIComponent(restId)}`
      });
    }
  }

  return { imagePromotions, adVideos };
}

export async function readPublicMarketingMedia(slotId: string): Promise<{ buffer: Buffer; mimeType: string; size: number }> {
  if (!mongoose.Types.ObjectId.isValid(slotId)) {
    throw new RiderError(404, "NOT_FOUND", "Marketing media not found.");
  }
  const slot = await RestaurantMarketingSlot.findOne({
    _id: slotId,
    status: "ACTIVE",
    paymentStatus: "PAID"
  }).select("+media.storagePath").lean();
  if (!slot || !slot.media?.storagePath) {
    throw new RiderError(404, "NOT_FOUND", "Marketing media not found.");
  }

  const rawStoragePath = slot.media.storagePath;
  const candidateKey = SAFE_MARKETING_KEY.test(rawStoragePath)
    ? rawStoragePath
    : path.basename(rawStoragePath);

  if (SAFE_MARKETING_KEY.test(candidateKey)) {
    try {
      const buffer = await getObjectStorageProvider().get(MARKETING_NAMESPACE, candidateKey);
      return { buffer, mimeType: slot.media.mimeType, size: buffer.length };
    } catch (error) {
      if (!(error instanceof ObjectStorageError) || (error.code !== "OBJECT_NOT_FOUND" && error.code !== "INVALID_KEY")) {
        throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Marketing media storage is temporarily unavailable.");
      }
    }
  }

  // Backward-compatible local fallback for pre-migration legacy paths under storage/marketing-slots
  const resolvedLegacy = path.resolve(LEGACY_MARKETING_UPLOAD_DIR, path.basename(rawStoragePath));
  if (
    resolvedLegacy.startsWith(`${LEGACY_MARKETING_UPLOAD_DIR}${path.sep}`) &&
    fs.existsSync(resolvedLegacy)
  ) {
    const buffer = await fs.promises.readFile(resolvedLegacy);
    return { buffer, mimeType: slot.media.mimeType, size: buffer.length };
  }

  throw new RiderError(404, "NOT_FOUND", "Marketing media file missing.");
}

export async function listOwnedMarketingSlots(ownerId: string) {
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");

  const [slots, activeSlotCount] = await Promise.all([
    RestaurantMarketingSlot.find({ restaurantId: restaurant._id }).sort({ createdAt: -1 }).lean(),
    getActiveMarketingSlotCount()
  ]);

  return {
    slots: slots.map((s) => slotDto(s, restaurant.name)),
    activeSlotCount,
    maxSlots: MAX_MARKETING_SLOTS,
    isFull: activeSlotCount >= MAX_MARKETING_SLOTS,
    weeklyFeeCents: WEEKLY_MARKETING_FEE_CENTS
  };
}

export async function createOwnedMarketingSlot(
  ownerId: string,
  body: Record<string, unknown>,
  file: Express.Multer.File | undefined
) {
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");

  const activeCount = await getActiveMarketingSlotCount();
  if (activeCount >= MAX_MARKETING_SLOTS) {
    throw new RiderError(409, "CONFLICT", `Slot is full (${activeCount}/${MAX_MARKETING_SLOTS} active). Please wait for a slot to become free.`);
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length < 3 || title.length > 120) {
    throw new RiderError(400, "VALIDATION_ERROR", "Title must be 3–120 characters.", ["title"]);
  }

  const mediaType = body.mediaType === "VIDEO" ? "VIDEO" : "IMAGE";
  const durationWeeks = Number(body.durationWeeks ?? 1);
  if (!Number.isSafeInteger(durationWeeks) || durationWeeks < 1 || durationWeeks > 52) {
    throw new RiderError(400, "VALIDATION_ERROR", "Duration must be between 1 and 52 weeks.", ["durationWeeks"]);
  }

  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new RiderError(400, "VALIDATION_ERROR", "Please upload an image or video file.", ["file"]);
  }

  const detectedMime = detectMimeByMagicBytes(file.buffer, file.mimetype);
  if (mediaType === "IMAGE" && (!detectedMime || !ALLOWED_IMAGE_MIME.has(detectedMime))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Upload a valid JPEG, PNG, or WebP image.", ["file"]);
  }
  if (mediaType === "VIDEO" && (!detectedMime || !ALLOWED_VIDEO_MIME.has(detectedMime))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Upload a valid MP4 or WebM video.", ["file"]);
  }

  const fileId = randomUUID();
  const ext = detectedMime === "image/png" ? "png" : detectedMime === "image/webp" ? "webp" : detectedMime === "video/mp4" ? "mp4" : detectedMime === "video/webm" ? "webm" : "jpg";
  const storageKey = `${fileId}.${ext}`;
  try {
    await getObjectStorageProvider().put(MARKETING_NAMESPACE, storageKey, file.buffer, {
      contentType: detectedMime!
    });
  } catch {
    throw new ObjectStorageError("STORAGE_UNAVAILABLE", "Marketing media storage is temporarily unavailable.");
  }

  const feeCents = durationWeeks * WEEKLY_MARKETING_FEE_CENTS;
  const created = await RestaurantMarketingSlot.create({
    restaurantId: restaurant._id,
    title,
    mediaType,
    media: {
      fileId,
      storagePath: storageKey,
      originalName: safeDocumentOriginalName(file.originalname || `marketing.${ext}`),
      mimeType: detectedMime!,
      size: file.buffer.length
    },
    durationWeeks,
    feeCents,
    status: "PENDING_PAYMENT",
    paymentStatus: "UNPAID"
  });

  return slotDto(created, restaurant.name);
}

export async function getOwnedMarketingSlotById(ownerId: string, slotId: string) {
  if (!mongoose.Types.ObjectId.isValid(slotId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Marketing slot ID is invalid.", ["slotId"]);
  }
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  const slot = await RestaurantMarketingSlot.findOne({ _id: slotId, restaurantId: restaurant._id }).lean();
  if (!slot) throw new RiderError(404, "NOT_FOUND", "Marketing slot not found.");
  return slotDto(slot, restaurant.name);
}

export async function payAndActivateOwnedMarketingSlot(ownerId: string, slotId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(slotId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Marketing slot ID is invalid.", ["slotId"]);
  }
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  const slot = await RestaurantMarketingSlot.findOne({ _id: slotId, restaurantId: restaurant._id }).lean();
  if (!slot) throw new RiderError(404, "NOT_FOUND", "Marketing slot not found.");

  if (slot.paymentStatus === "PAID" && slot.status === "ACTIVE") {
    return slotDto(slot, restaurant.name);
  }

  const activeCount = await getActiveMarketingSlotCount();
  if (activeCount >= MAX_MARKETING_SLOTS) {
    throw new RiderError(409, "CONFLICT", `Slot is full (${activeCount}/${MAX_MARKETING_SLOTS} active). Please wait for a slot to become free before paying.`);
  }

  if (!resolveStripeConfig().enabled) {
    throw new RiderError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Online marketing billing requires configured Stripe payments. Contact Super Admin for manual activation.");
  }
  const body = (typeof input === "object" && input !== null && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const paymentIntentId = typeof body.paymentIntentId === "string" ? body.paymentIntentId.trim() : "";
  if (!paymentIntentId) {
    throw new RiderError(400, "VALIDATION_ERROR", "A verified Stripe PaymentIntent is required to activate this marketing slot.", ["paymentIntentId"]);
  }
  const stripe = getStripeClient();
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
  if (intent.status !== "succeeded") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Stripe payment has not succeeded yet.");
  }
  if (intent.currency !== "usd" || intent.amount_received < slot.feeCents) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Stripe payment amount does not cover this marketing slot fee.");
  }
  if (intent.metadata?.slotId && intent.metadata.slotId !== slot._id.toString()) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Stripe PaymentIntent belongs to another marketing slot.");
  }

  const now = new Date();
  const weeks = Math.max(1, Number(slot.durationWeeks ?? 1));
  const endsAt = new Date(now.getTime() + weeks * 7 * 24 * 60 * 60 * 1000);

  const updated = await RestaurantMarketingSlot.findOneAndUpdate(
    { _id: slot._id, restaurantId: restaurant._id, paymentStatus: "UNPAID" },
    {
      $set: {
        paymentStatus: "PAID",
        status: "ACTIVE",
        startsAt: now,
        endsAt
      }
    },
    { returnDocument: "after" }
  ).lean();

  if (!updated) throw new RiderError(404, "NOT_FOUND", "Marketing slot not found.");
  return slotDto(updated, restaurant.name);
}

export async function toggleOwnedMarketingSlot(ownerId: string, slotId: string, active: boolean) {
  if (!mongoose.Types.ObjectId.isValid(slotId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Marketing slot ID is invalid.", ["slotId"]);
  }
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  const slot = await RestaurantMarketingSlot.findOne({ _id: slotId, restaurantId: restaurant._id }).lean();
  if (!slot) throw new RiderError(404, "NOT_FOUND", "Marketing slot not found.");
  if (active && slot.paymentStatus !== "PAID") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Pay for this marketing slot before activating it.");
  }
  if (active && slot.status !== "ACTIVE") {
    const activeCount = await getActiveMarketingSlotCount();
    if (activeCount >= MAX_MARKETING_SLOTS) {
      throw new RiderError(409, "CONFLICT", `Slot is full (${activeCount}/${MAX_MARKETING_SLOTS} active).`);
    }
  }
  const updated = await RestaurantMarketingSlot.findOneAndUpdate(
    { _id: slotId, restaurantId: restaurant._id },
    { $set: { status: active ? "ACTIVE" : "PAUSED" } },
    { returnDocument: "after" }
  ).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Marketing slot not found.");
  return slotDto(updated, restaurant.name);
}

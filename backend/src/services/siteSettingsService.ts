import { randomBytes } from "node:crypto";
import { isIPv4 } from "node:net";
import { SiteSettings } from "../models/SiteSettings";
import { DocumentValidationError, decodePrivateDocument, documentExtension, safeDocumentOriginalName, validatePrivateDocumentSignature } from "../utils/documentValidation";
import { getPrivateDocumentStorage, PrivateDocumentStorageError } from "../utils/privateDocumentStorage";
import { logger } from "../utils/logger";
import { RiderError } from "../utils/riderErrors";
import { listActivePublicMarketingSlots } from "./marketingSlotService";

const SETTINGS_KEY = "homepage";
const PLATFORM_ASSETS = "platform-assets";
const HERO_IMAGE_URL = "/api/site-settings/hero-image";
const PROMOTION_IMAGE_URL = "/api/site-settings/promotional-images";
const CATEGORY_IMAGE_URL = "/api/site-settings/category-images";
const HOMEPAGE_AD_VIDEO_URL = "/api/site-settings/homepage-ad-video";
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_HOMEPAGE_AD_VIDEO_TYPES = new Set(["video/mp4", "video/webm"]);
const MAX_HOMEPAGE_AD_VIDEO_BYTES = 30 * 1024 * 1024;
const MAX_HOMEPAGE_PROMOTIONS = 12;
const MAX_HOMEPAGE_CATEGORY_IMAGES = 36;

export interface HomepagePromotion {
  id: string;
  imageUrl: string;
  altText: string;
  linkUrl: string | null;
}

export interface HomepageAdVideo {
  id: string;
  url: string;
  fileName: string;
}

interface StoredHomepageAdVideo {
  videoId: string;
  originalName: string;
}

interface HomepagePromotionInput {
  fileName: string;
  mimeType: string;
  base64: string;
  altText: string;
  linkUrl: string | null;
}

interface HomepagePromotionUpdateInput {
  image?: {
    fileName: string;
    mimeType: string;
    base64: string;
  };
  altText: string;
  linkUrl: string | null;
}

export interface HomepageContent {
  heroEyebrow: string;
  heroTitle: string;
  heroHighlight: string;
  heroDescription: string;
  searchPlaceholder: string;
  searchButtonLabel: string;
  heroNote: string;
  categoriesEyebrow: string;
  categoriesTitle: string;
  categories: Array<{ name: string; emoji: string; imageUrl: string | null }>;
  accountBannerEyebrow: string;
  accountBannerTitle: string;
  accountBannerDescription: string;
  accountBannerButtonLabel: string;
  reorderBannerEnabled: boolean;
  reorderBannerEyebrow: string;
  reorderBannerTitle: string;
  reorderBannerButtonLabel: string;
  reorderBannerLinkUrl: string;
  reorderBannerImageAlt: string;
  featuredEyebrow: string;
  featuredTitle: string;
  featuredBrowseLabel: string;
  exploreEyebrow: string;
  exploreTitle: string;
  exploreBrowseLabel: string;
  restaurantsEyebrow: string;
  restaurantsTitle: string;
  restaurantsBrowseLabel: string;
  howItWorksEyebrow: string;
  howItWorksTitle: string;
  howItWorksDescription: string;
  steps: Array<{ title: string; description: string }>;
  footerText: string;
}

export const DEFAULT_HOMEPAGE_CONTENT: HomepageContent = {
  heroEyebrow: "YOUR NEIGHBORHOOD FOOD MARKETPLACE",
  heroTitle: "Good Food.",
  heroHighlight: "Great Mood.",
  heroDescription: "Discover restaurants on BiteWay, find dishes you love, and choose delivery or pickup at checkout.",
  searchPlaceholder: "Search dishes and restaurants",
  searchButtonLabel: "Search menu",
  heroNote: "Browse real menus from restaurants currently on BiteWay.",
  categoriesEyebrow: "WHAT ARE YOU CRAVING?",
  categoriesTitle: "Find your flavour",
  categories: [
    { name: "Pizza", emoji: "🍕", imageUrl: null },
    { name: "Burgers", emoji: "🍔", imageUrl: null },
    { name: "Sushi", emoji: "🍣", imageUrl: null },
    { name: "Healthy", emoji: "🥗", imageUrl: null },
    { name: "Desserts", emoji: "🍰", imageUrl: null },
    { name: "Coffee", emoji: "☕", imageUrl: null }
  ],
  accountBannerEyebrow: "A LITTLE MORE BITEWAY",
  accountBannerTitle: "Your orders, all in one place.",
  accountBannerDescription: "Create an account to keep saved addresses and order updates close at hand.",
  accountBannerButtonLabel: "Create account",
  reorderBannerEnabled: true,
  reorderBannerEyebrow: "HEY, THERE!",
  reorderBannerTitle: "Your go-to order is waiting.",
  reorderBannerButtonLabel: "Reorder",
  reorderBannerLinkUrl: "/orders",
  reorderBannerImageAlt: "A delicious BiteWay meal",
  featuredEyebrow: "FROM OUR RESTAURANT MENUS",
  featuredTitle: "Featured dishes",
  featuredBrowseLabel: "View full menu",
  exploreEyebrow: "MORE FROM BITEWAY",
  exploreTitle: "Explore the menu",
  exploreBrowseLabel: "See everything",
  restaurantsEyebrow: "REAL RESTAURANTS ON BITEWAY",
  restaurantsTitle: "Restaurants to explore",
  restaurantsBrowseLabel: "View all restaurants",
  howItWorksEyebrow: "A SIMPLE WAY TO ORDER",
  howItWorksTitle: "Your next meal, in three simple steps.",
  howItWorksDescription: "Choose from real restaurant menus, build your cart, and follow recorded order updates from your account.",
  steps: [
    { title: "Find a restaurant", description: "Browse menus and choose what you’re craving." },
    { title: "Build your order", description: "Add available items to your cart and choose pickup or delivery at checkout." },
    { title: "Follow your order", description: "See recorded order updates in your order history." }
  ],
  footerText: "BiteWay · Good food brings us together."
};

const HOMEPAGE_TEXT_LIMITS: Record<Exclude<keyof HomepageContent, "categories" | "steps" | "reorderBannerEnabled" | "reorderBannerLinkUrl">, number> = {
  heroEyebrow: 80,
  heroTitle: 100,
  heroHighlight: 100,
  heroDescription: 240,
  searchPlaceholder: 100,
  searchButtonLabel: 40,
  heroNote: 180,
  categoriesEyebrow: 80,
  categoriesTitle: 100,
  accountBannerEyebrow: 80,
  accountBannerTitle: 100,
  accountBannerDescription: 240,
  accountBannerButtonLabel: 50,
  reorderBannerEyebrow: 80,
  reorderBannerTitle: 100,
  reorderBannerButtonLabel: 50,
  reorderBannerImageAlt: 120,
  featuredEyebrow: 80,
  featuredTitle: 100,
  featuredBrowseLabel: 50,
  exploreEyebrow: 80,
  exploreTitle: 100,
  exploreBrowseLabel: 50,
  restaurantsEyebrow: 80,
  restaurantsTitle: 100,
  restaurantsBrowseLabel: 50,
  howItWorksEyebrow: 80,
  howItWorksTitle: 100,
  howItWorksDescription: 240,
  footerText: 160
};

function publicImageUrl(imageId: string): string {
  return `${HERO_IMAGE_URL}?v=${encodeURIComponent(imageId)}`;
}

function publicPromotionImageUrl(id: string, imageId: string): string {
  return `${PROMOTION_IMAGE_URL}/${encodeURIComponent(id)}?v=${encodeURIComponent(imageId)}`;
}

function publicCategoryImageUrl(imageId: string): string {
  return `${CATEGORY_IMAGE_URL}/${encodeURIComponent(imageId)}`;
}

function publicHomepageAdVideoUrl(videoId: string): string {
  return `${HOMEPAGE_AD_VIDEO_URL}/${encodeURIComponent(videoId)}?v=${encodeURIComponent(videoId)}`;
}

export function buildHomepageAdVideoPlaylist(
  legacyVideo: StoredHomepageAdVideo | null | undefined,
  uploadedVideos: StoredHomepageAdVideo[] = []
): HomepageAdVideo[] {
  return [
    ...(legacyVideo ? [legacyVideo] : []),
    ...uploadedVideos
  ].map((video) => ({
    id: video.videoId,
    url: publicHomepageAdVideoUrl(video.videoId),
    fileName: video.originalName
  }));
}

export function validateHomepageAdVideoInput(input: unknown): { fileName: string; mimeType: string; base64: string } {
  if (
    !isRecord(input) ||
    Object.keys(input).some((key) => !["fileName", "mimeType", "base64"].includes(key)) ||
    typeof input.fileName !== "string" ||
    input.fileName.length < 1 ||
    input.fileName.length > 180 ||
    typeof input.mimeType !== "string" ||
    !ALLOWED_HOMEPAGE_AD_VIDEO_TYPES.has(input.mimeType) ||
    typeof input.base64 !== "string"
  ) {
    throw new RiderError(400, "VALIDATION_ERROR", "Choose an MP4 or WebM homepage ad video up to 30 MB.", ["video"]);
  }
  return { fileName: input.fileName, mimeType: input.mimeType, base64: input.base64 };
}

export function decodeHomepageAdVideo(base64: string): Buffer {
  const maxBase64Length = Math.ceil(MAX_HOMEPAGE_AD_VIDEO_BYTES / 3) * 4;
  if (
    base64.length > maxBase64Length ||
    !isValidBase64(base64)
  ) {
    throw new RiderError(400, "VALIDATION_ERROR", "Homepage ad video data must be valid base64 and no larger than 30 MB.", ["video"]);
  }
  const buffer = Buffer.from(base64, "base64");
  if (buffer.length < 1 || buffer.length > MAX_HOMEPAGE_AD_VIDEO_BYTES || buffer.toString("base64") !== base64) {
    throw new RiderError(400, "VALIDATION_ERROR", "Homepage ad video must be between 1 byte and 30 MB.", ["video"]);
  }
  return buffer;
}

function validateHomepageAdVideoSignature(data: Buffer, mimeType: string): void {
  const valid = mimeType === "video/mp4"
    ? data.length >= 12 && data.toString("ascii", 4, 8) === "ftyp"
    : mimeType === "video/webm"
      ? data.length >= 4 && data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
      : false;
  if (!valid) throw new DocumentValidationError("Video content does not match its declared type.");
}

function isBase64CharacterCode(code: number): boolean {
  return (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 47;
}

function isValidBase64(base64: string): boolean {
  if (base64.length === 0 || base64.length % 4 !== 0) return false;

  const paddingLength = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const contentLength = base64.length - paddingLength;
  if (paddingLength === 1 && contentLength % 4 !== 3) return false;
  if (paddingLength === 2 && contentLength % 4 !== 2) return false;

  for (let index = 0; index < contentLength; index += 1) {
    if (!isBase64CharacterCode(base64.charCodeAt(index))) return false;
  }
  for (let index = contentLength; index < base64.length; index += 1) {
    if (base64.charCodeAt(index) !== 61) return false;
  }

  return true;
}

function categoryImageIdFromUrl(imageUrl: string): string | null {
  const match = /^\/api\/site-settings\/category-images\/([a-f0-9]{32})$/.exec(imageUrl);
  return match?.[1] ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseHomepageText(value: unknown, key: string, maxLength: number): string {
  if (typeof value !== "string" || value.trim().length < 1 || value.trim().length > maxLength) {
    throw new RiderError(400, "VALIDATION_ERROR", "Homepage text is invalid or too long.", [key]);
  }
  return value.trim();
}

function isPrivateIpv4Address(hostname: string): boolean {
  if (!isIPv4(hostname)) return false;
  const [first, second] = hostname.split(".").map(Number);
  return first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

function isSafeHomepagePromotionLink(linkUrl: string): boolean {
  if (linkUrl.length === 0) return true;
  if (linkUrl.startsWith("/") && !linkUrl.startsWith("//") && !linkUrl.includes("\\")) return true;
  if (process.env.NODE_ENV === "production" || linkUrl.includes("\\")) return false;

  try {
    const url = new URL(linkUrl);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "localhost" || isPrivateIpv4Address(url.hostname)) &&
      !url.username &&
      !url.password;
  } catch {
    return false;
  }
}

export function validateHomepageContent(input: unknown): HomepageContent {
  if (!isRecord(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Homepage content is invalid.", ["content"]);
  }
  const allowedFields = new Set([...Object.keys(HOMEPAGE_TEXT_LIMITS), "categories", "steps", "reorderBannerEnabled", "reorderBannerLinkUrl"]);
  if (Object.keys(input).some((key) => !allowedFields.has(key))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Homepage content contains an unknown field.", ["content"]);
  }

  const textContent = Object.fromEntries(
    Object.entries(HOMEPAGE_TEXT_LIMITS).map(([key, maxLength]) => [key, parseHomepageText(input[key], key, maxLength)])
  ) as Pick<HomepageContent, keyof typeof HOMEPAGE_TEXT_LIMITS>;

  if (typeof input.reorderBannerEnabled !== "boolean") {
    throw new RiderError(400, "VALIDATION_ERROR", "Homepage reorder banner visibility is invalid.", ["reorderBannerEnabled"]);
  }
  const reorderBannerLinkUrl = parseHomepageText(input.reorderBannerLinkUrl, "reorderBannerLinkUrl", 300);
  if (!isSafeHomepagePromotionLink(reorderBannerLinkUrl)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Use a same-site path for the homepage reorder button.", ["reorderBannerLinkUrl"]);
  }

  if (!Array.isArray(input.categories) || input.categories.length < 1 || input.categories.length > 12) {
    throw new RiderError(400, "VALIDATION_ERROR", "Add between 1 and 12 homepage categories.", ["categories"]);
  }
  const categoryNames = new Set<string>();
  const categories = input.categories.map((category, index) => {
    if (!isRecord(category) || Object.keys(category).some((key) => key !== "name" && key !== "emoji" && key !== "imageUrl")) {
      throw new RiderError(400, "VALIDATION_ERROR", "Homepage category is invalid.", [`categories.${index}`]);
    }
    const name = parseHomepageText(category.name, `categories.${index}.name`, 60);
    const emoji = parseHomepageText(category.emoji, `categories.${index}.emoji`, 8);
    const imageUrl = category.imageUrl === undefined || category.imageUrl === null
      ? null
      : typeof category.imageUrl === "string" && categoryImageIdFromUrl(category.imageUrl)
        ? category.imageUrl
        : null;
    if (category.imageUrl !== undefined && category.imageUrl !== null && imageUrl === null) {
      throw new RiderError(400, "VALIDATION_ERROR", "Homepage category image is invalid.", [`categories.${index}.imageUrl`]);
    }
    const normalizedName = name.toLocaleLowerCase();
    if (categoryNames.has(normalizedName)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Homepage category names must be unique.", [`categories.${index}.name`]);
    }
    categoryNames.add(normalizedName);
    return { name, emoji, imageUrl };
  });

  if (!Array.isArray(input.steps) || input.steps.length !== 3) {
    throw new RiderError(400, "VALIDATION_ERROR", "Exactly three homepage ordering steps are required.", ["steps"]);
  }
  const steps = input.steps.map((step, index) => {
    if (!isRecord(step) || Object.keys(step).some((key) => key !== "title" && key !== "description")) {
      throw new RiderError(400, "VALIDATION_ERROR", "Homepage step is invalid.", [`steps.${index}`]);
    }
    return {
      title: parseHomepageText(step.title, `steps.${index}.title`, 80),
      description: parseHomepageText(step.description, `steps.${index}.description`, 240)
    };
  });

  return { ...textContent, reorderBannerEnabled: input.reorderBannerEnabled, reorderBannerLinkUrl, categories, steps };
}

function parseHomepageImageInput(input: unknown, imageType: string): { fileName: string; mimeType: string; base64: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", `Homepage ${imageType} information is invalid.`, ["image"]);
  }
  const body = input as Record<string, unknown>;
  if (
    Object.keys(body).some((key) => !["fileName", "mimeType", "base64"].includes(key)) ||
    typeof body.fileName !== "string" ||
    body.fileName.length < 1 ||
    body.fileName.length > 180 ||
    typeof body.mimeType !== "string" ||
    !ALLOWED_IMAGE_TYPES.has(body.mimeType) ||
    typeof body.base64 !== "string"
  ) {
    throw new RiderError(400, "VALIDATION_ERROR", `Use a JPEG, PNG, or WebP homepage ${imageType} up to 10 MB.`, ["image"]);
  }
  return { fileName: body.fileName, mimeType: body.mimeType, base64: body.base64 };
}

export function validateHomepageCategoryImageInput(input: unknown): { fileName: string; mimeType: string; base64: string } {
  return parseHomepageImageInput(input, "category image");
}

export function validateHomepagePromotionInput(input: unknown): HomepagePromotionInput {
  if (!isRecord(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Promotion image information is invalid.", ["promotion"]);
  }
  const allowedFields = new Set(["fileName", "mimeType", "base64", "altText", "linkUrl"]);
  if (
    Object.keys(input).some((key) => !allowedFields.has(key)) ||
    typeof input.fileName !== "string" ||
    input.fileName.length < 1 ||
    input.fileName.length > 180 ||
    typeof input.mimeType !== "string" ||
    !ALLOWED_IMAGE_TYPES.has(input.mimeType) ||
    typeof input.base64 !== "string" ||
    typeof input.altText !== "string" ||
    input.altText.trim().length < 1 ||
    input.altText.trim().length > 120 ||
    !(input.linkUrl === undefined || input.linkUrl === null || typeof input.linkUrl === "string")
  ) {
    throw new RiderError(400, "VALIDATION_ERROR", "Use a JPEG, PNG, or WebP promotion image with descriptive alt text.", ["promotion"]);
  }
  const linkUrl = typeof input.linkUrl === "string" ? input.linkUrl.trim() : "";
  if (linkUrl.length > 300 || !isSafeHomepagePromotionLink(linkUrl)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Use a same-site path, or a localhost/private LAN IP URL during local development.", ["linkUrl"]);
  }
  return {
    fileName: input.fileName,
    mimeType: input.mimeType,
    base64: input.base64,
    altText: input.altText.trim(),
    linkUrl: linkUrl || null
  };
}

export function validateHomepagePromotionUpdateInput(input: unknown): HomepagePromotionUpdateInput {
  if (!isRecord(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Promotion update information is invalid.", ["promotion"]);
  }
  const allowedFields = new Set(["fileName", "mimeType", "base64", "altText", "linkUrl"]);
  const imageFields = ["fileName", "mimeType", "base64"] as const;
  const hasImage = imageFields.some((field) => Object.prototype.hasOwnProperty.call(input, field));
  if (
    Object.keys(input).some((key) => !allowedFields.has(key)) ||
    typeof input.altText !== "string" ||
    input.altText.trim().length < 1 ||
    input.altText.trim().length > 120 ||
    !(input.linkUrl === undefined || input.linkUrl === null || typeof input.linkUrl === "string")
  ) {
    throw new RiderError(400, "VALIDATION_ERROR", "Provide descriptive alt text and a complete valid replacement image if changing the image.", ["promotion"]);
  }
  let image: HomepagePromotionUpdateInput["image"];
  if (hasImage) {
    const fileName = input.fileName;
    const mimeType = input.mimeType;
    const base64 = input.base64;
    if (
      typeof fileName !== "string" ||
      fileName.length < 1 ||
      fileName.length > 180 ||
      typeof mimeType !== "string" ||
      !ALLOWED_IMAGE_TYPES.has(mimeType) ||
      typeof base64 !== "string"
    ) {
      throw new RiderError(400, "VALIDATION_ERROR", "Replacement image information is invalid.", ["promotion"]);
    }
    image = { fileName, mimeType, base64 };
  }
  const linkUrl = typeof input.linkUrl === "string" ? input.linkUrl.trim() : "";
  if (linkUrl.length > 300 || !isSafeHomepagePromotionLink(linkUrl)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Use a same-site path, or a localhost/private LAN IP URL during local development.", ["linkUrl"]);
  }
  return {
    ...(image ? { image } : {}),
    altText: input.altText.trim(),
    linkUrl: linkUrl || null
  };
}

function publicPromotions(promotions: Array<{
  id: string;
  image: { imageId: string };
  altText: string;
  linkUrl?: string | null;
}> = []): HomepagePromotion[] {
  return promotions.map((promotion) => ({
    id: promotion.id,
    imageUrl: publicPromotionImageUrl(promotion.id, promotion.image.imageId),
    altText: promotion.altText,
    linkUrl: promotion.linkUrl ?? null
  }));
}

async function getHeroImageRecord() {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("+heroImage.storagePath")
    .lean();
  return settings?.heroImage ?? null;
}

export async function getPublicHomepageSettings(): Promise<{
  imageUrl: string | null;
  content: HomepageContent;
  promotions: HomepagePromotion[];
  adVideos: HomepageAdVideo[];
  adVideoUrl: string | null;
  adVideoEnabled: boolean;
}> {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("+heroImage.storagePath +promotions.image.storagePath")
    .lean();
  const content = { ...DEFAULT_HOMEPAGE_CONTENT, ...(settings?.homepageContent ?? {}) } as HomepageContent;
  const adminAdVideos = buildHomepageAdVideoPlaylist(settings?.homepageAdVideo, settings?.homepageAdVideos);
  const adminPromotions = publicPromotions(settings?.promotions);
  const marketing = await listActivePublicMarketingSlots();
  const promotions = [...marketing.imagePromotions, ...adminPromotions].slice(0, MAX_HOMEPAGE_PROMOTIONS);
  const adVideos = [...marketing.adVideos.map((v) => ({ ...v, fileName: v.title, uploadedAt: new Date().toISOString() })), ...adminAdVideos];
  return {
    imageUrl: settings?.heroImage ? publicImageUrl(settings.heroImage.imageId) : null,
    content: {
      ...content,
      categories: content.categories.map((category) => ({
        name: category.name,
        emoji: category.emoji,
        imageUrl: category.imageUrl ?? null
      }))
    },
    promotions,
    adVideos,
    adVideoUrl: adVideos[0]?.url ?? null,
    adVideoEnabled: settings?.homepageAdVideoEnabled === true || marketing.adVideos.length > 0
  };
}

export async function updateHomepageContent(input: unknown): Promise<HomepageContent> {
  if (!isRecord(input) || Object.keys(input).some((key) => key !== "content")) {
    throw new RiderError(400, "VALIDATION_ERROR", "Homepage content request is invalid.", ["content"]);
  }
  const content = validateHomepageContent(input.content);
  const previousSettings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("+categoryImages.image.storagePath")
    .lean();
  const availableImageIds = new Set((previousSettings?.categoryImages ?? []).map((image) => image.id));
  const nextImageIds = new Set(content.categories
    .map((category) => category.imageUrl ? categoryImageIdFromUrl(category.imageUrl) : null)
    .filter((imageId): imageId is string => imageId !== null));
  if ([...nextImageIds].some((imageId) => !availableImageIds.has(imageId))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Upload the selected category image before saving homepage content.", ["categories"]);
  }

  const previousImageIds = new Set((previousSettings?.homepageContent?.categories ?? [])
    .map((category) => category.imageUrl ? categoryImageIdFromUrl(category.imageUrl) : null)
    .filter((imageId): imageId is string => imageId !== null));
  const obsoleteImageIds = [...previousImageIds].filter((imageId) => !nextImageIds.has(imageId));
  const obsoleteImages = (previousSettings?.categoryImages ?? [])
    .filter((image) => obsoleteImageIds.includes(image.id));
  const update: Record<string, unknown> = { $set: { homepageContent: content } };
  if (obsoleteImageIds.length > 0) {
    update.$pull = { categoryImages: { id: { $in: obsoleteImageIds } } };
  }
  await SiteSettings.findOneAndUpdate(
    { key: SETTINGS_KEY },
    update,
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  ).exec();
  for (const image of obsoleteImages) {
    try {
      await getPrivateDocumentStorage().delete(PLATFORM_ASSETS, image.image.storagePath);
    } catch (error) {
      logger.error("site.category_image_old_file_cleanup_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError"
      });
    }
  }
  return content;
}

export async function getPublicHeroSettings(): Promise<{ imageUrl: string | null }> {
  const image = await getHeroImageRecord();
  return { imageUrl: image ? publicImageUrl(image.imageId) : null };
}

export async function readPublicHeroImage(): Promise<{ buffer: Buffer; mimeType: string; size: number }> {
  const image = await getHeroImageRecord();
  if (!image || !ALLOWED_IMAGE_TYPES.has(image.mimeType)) {
    throw new RiderError(404, "NOT_FOUND", "Homepage hero image was not found.");
  }

  const buffer = await getPrivateDocumentStorage().get(PLATFORM_ASSETS, image.storagePath);
  if (buffer.length !== image.size) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  try {
    validatePrivateDocumentSignature(buffer, image.mimeType);
  } catch (error) {
    if (error instanceof DocumentValidationError) {
      throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
    }
    throw error;
  }
  return { buffer, mimeType: image.mimeType, size: buffer.length };
}

export async function readPublicHomepagePromotion(slideId: string): Promise<{ buffer: Buffer; mimeType: string; size: number }> {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("+promotions.image.storagePath")
    .lean();
  const promotion = settings?.promotions?.find((item) => item.id === slideId);
  const image = promotion?.image;
  if (!image || !ALLOWED_IMAGE_TYPES.has(image.mimeType)) {
    throw new RiderError(404, "NOT_FOUND", "Homepage promotion was not found.");
  }
  const buffer = await getPrivateDocumentStorage().get(PLATFORM_ASSETS, image.storagePath);
  if (buffer.length !== image.size) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  try {
    validatePrivateDocumentSignature(buffer, image.mimeType);
  } catch (error) {
    if (error instanceof DocumentValidationError) {
      throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
    }
    throw error;
  }
  return { buffer, mimeType: image.mimeType, size: buffer.length };
}

export async function readPublicHomepageCategoryImage(imageId: string): Promise<{ buffer: Buffer; mimeType: string; size: number }> {
  if (!/^[a-f0-9]{32}$/.test(imageId)) {
    throw new RiderError(404, "NOT_FOUND", "Homepage category image was not found.");
  }
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("+categoryImages.image.storagePath")
    .lean();
  const categoryImage = settings?.categoryImages?.find((image) => image.id === imageId)?.image;
  if (!categoryImage || !ALLOWED_IMAGE_TYPES.has(categoryImage.mimeType)) {
    throw new RiderError(404, "NOT_FOUND", "Homepage category image was not found.");
  }
  const buffer = await getPrivateDocumentStorage().get(PLATFORM_ASSETS, categoryImage.storagePath);
  if (buffer.length !== categoryImage.size) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  try {
    validatePrivateDocumentSignature(buffer, categoryImage.mimeType);
  } catch (error) {
    if (error instanceof DocumentValidationError) {
      throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
    }
    throw error;
  }
  return { buffer, mimeType: categoryImage.mimeType, size: buffer.length };
}

export async function addHomepageCategoryImage(input: unknown): Promise<{ imageUrl: string }> {
  const file = validateHomepageCategoryImageInput(input);
  const buffer = decodePrivateDocument(file.base64);
  validatePrivateDocumentSignature(buffer, file.mimeType);
  const imageId = randomBytes(16).toString("hex");
  const storagePath = `${imageId}${documentExtension(file.mimeType)}`;
  const storage = getPrivateDocumentStorage();
  await storage.put(PLATFORM_ASSETS, storagePath, buffer);

  const categoryImage = {
    id: imageId,
    image: {
      imageId,
      storagePath,
      originalName: safeDocumentOriginalName(file.fileName),
      mimeType: file.mimeType,
      size: buffer.length,
      uploadedAt: new Date()
    }
  };
  try {
    await SiteSettings.findOneAndUpdate(
      { key: SETTINGS_KEY },
      { $setOnInsert: { key: SETTINGS_KEY } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).exec();
    const updated = await SiteSettings.findOneAndUpdate(
      {
        key: SETTINGS_KEY,
        $expr: { $lt: [{ $size: { $ifNull: ["$categoryImages", []] } }, MAX_HOMEPAGE_CATEGORY_IMAGES] }
      },
      { $push: { categoryImages: categoryImage } },
      { new: true, runValidators: true }
    ).exec();
    if (!updated) {
      throw new RiderError(400, "VALIDATION_ERROR", `The homepage can have at most ${MAX_HOMEPAGE_CATEGORY_IMAGES} pending or active category images.`, ["categoryImages"]);
    }
  } catch (error) {
    try {
      await storage.delete(PLATFORM_ASSETS, storagePath);
    } catch (cleanupError) {
      logger.error("site.category_image_upload_cleanup_failed", {
        errorName: cleanupError instanceof Error ? cleanupError.name : "UnknownError"
      });
    }
    throw error;
  }

  return { imageUrl: publicCategoryImageUrl(imageId) };
}

export async function addHomepagePromotion(input: unknown): Promise<HomepagePromotion> {
  const promotionInput = validateHomepagePromotionInput(input);
  const buffer = decodePrivateDocument(promotionInput.base64);
  validatePrivateDocumentSignature(buffer, promotionInput.mimeType);
  const id = randomBytes(16).toString("hex");
  const imageId = randomBytes(16).toString("hex");
  const storagePath = `${imageId}${documentExtension(promotionInput.mimeType)}`;
  const storage = getPrivateDocumentStorage();
  await storage.put(PLATFORM_ASSETS, storagePath, buffer);

  const promotion = {
    id,
    image: {
      imageId,
      storagePath,
      originalName: safeDocumentOriginalName(promotionInput.fileName),
      mimeType: promotionInput.mimeType,
      size: buffer.length,
      uploadedAt: new Date()
    },
    altText: promotionInput.altText,
    linkUrl: promotionInput.linkUrl
  };

  try {
    await SiteSettings.findOneAndUpdate(
      { key: SETTINGS_KEY },
      { $setOnInsert: { key: SETTINGS_KEY } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).exec();
    const updated = await SiteSettings.findOneAndUpdate(
      {
        key: SETTINGS_KEY,
        $expr: { $lt: [{ $size: { $ifNull: ["$promotions", []] } }, MAX_HOMEPAGE_PROMOTIONS] }
      },
      { $push: { promotions: promotion } },
      { new: true, runValidators: true }
    ).exec();
    if (!updated) {
      throw new RiderError(400, "VALIDATION_ERROR", `The homepage can have at most ${MAX_HOMEPAGE_PROMOTIONS} promotional images.`, ["promotions"]);
    }
  } catch (error) {
    try {
      await storage.delete(PLATFORM_ASSETS, storagePath);
    } catch (cleanupError) {
      logger.error("site.promotion_upload_cleanup_failed", {
        errorName: cleanupError instanceof Error ? cleanupError.name : "UnknownError"
      });
    }
    throw error;
  }

  return {
    id,
    imageUrl: publicPromotionImageUrl(id, imageId),
    altText: promotion.altText,
    linkUrl: promotion.linkUrl
  };
}

export async function updateHomepagePromotion(slideId: string, input: unknown): Promise<HomepagePromotion> {
  const promotionInput = validateHomepagePromotionUpdateInput(input);
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("+promotions.image.storagePath")
    .lean();
  const promotion = settings?.promotions?.find((item) => item.id === slideId);
  if (!promotion) {
    throw new RiderError(404, "NOT_FOUND", "Homepage promotion was not found.");
  }

  let replacementImage: {
    imageId: string;
    storagePath: string;
    originalName: string;
    mimeType: string;
    size: number;
    uploadedAt: Date;
  } | undefined;
  let replacementStoragePath: string | undefined;
  let storage: ReturnType<typeof getPrivateDocumentStorage> | undefined;

  if (promotionInput.image) {
    const buffer = decodePrivateDocument(promotionInput.image.base64);
    validatePrivateDocumentSignature(buffer, promotionInput.image.mimeType);
    const imageId = randomBytes(16).toString("hex");
    replacementStoragePath = `${imageId}${documentExtension(promotionInput.image.mimeType)}`;
    storage = getPrivateDocumentStorage();
    await storage.put(PLATFORM_ASSETS, replacementStoragePath, buffer);
    replacementImage = {
      imageId,
      storagePath: replacementStoragePath,
      originalName: safeDocumentOriginalName(promotionInput.image.fileName),
      mimeType: promotionInput.image.mimeType,
      size: buffer.length,
      uploadedAt: new Date()
    };
  }

  try {
    const set: Record<string, unknown> = {
      "promotions.$.altText": promotionInput.altText,
      "promotions.$.linkUrl": promotionInput.linkUrl
    };
    if (replacementImage) set["promotions.$.image"] = replacementImage;

    const updated = await SiteSettings.findOneAndUpdate(
      {
        key: SETTINGS_KEY,
        promotions: { $elemMatch: { id: slideId, "image.imageId": promotion.image.imageId } }
      },
      { $set: set },
      { new: true, runValidators: true }
    ).exec();
    if (!updated) {
      throw new RiderError(409, "CONFLICT", "Homepage promotion changed while it was being edited. Reload and retry.");
    }
  } catch (error) {
    if (replacementStoragePath && storage) {
      try {
        await storage.delete(PLATFORM_ASSETS, replacementStoragePath);
      } catch (cleanupError) {
        logger.error("site.promotion_update_cleanup_failed", {
          errorName: cleanupError instanceof Error ? cleanupError.name : "UnknownError"
        });
      }
    }
    throw error;
  }

  if (replacementStoragePath && storage) {
    try {
      await storage.delete(PLATFORM_ASSETS, promotion.image.storagePath);
    } catch (cleanupError) {
      logger.error("site.promotion_old_image_cleanup_failed", {
        errorName: cleanupError instanceof Error ? cleanupError.name : "UnknownError"
      });
    }
  }

  return {
    id: slideId,
    imageUrl: publicPromotionImageUrl(slideId, replacementImage?.imageId ?? promotion.image.imageId),
    altText: promotionInput.altText,
    linkUrl: promotionInput.linkUrl
  };
}

export async function removeHomepagePromotion(slideId: string): Promise<void> {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("+promotions.image.storagePath")
    .lean();
  const promotion = settings?.promotions?.find((item) => item.id === slideId);
  if (!promotion) {
    throw new RiderError(404, "NOT_FOUND", "Homepage promotion was not found.");
  }
  const updated = await SiteSettings.findOneAndUpdate(
    { key: SETTINGS_KEY, promotions: { $elemMatch: { id: slideId } } },
    { $pull: { promotions: { id: slideId } } },
    { new: true }
  ).exec();
  if (!updated) {
    throw new RiderError(404, "NOT_FOUND", "Homepage promotion was not found.");
  }
  try {
    await getPrivateDocumentStorage().delete(PLATFORM_ASSETS, promotion.image.storagePath);
  } catch (error) {
    logger.error("site.promotion_delete_cleanup_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
  }
}

export async function readPublicHomepageAdVideo(videoId: string): Promise<{ buffer: Buffer; mimeType: string; size: number }> {
  if (!/^[a-f0-9]{32}$/.test(videoId)) {
    throw new RiderError(404, "NOT_FOUND", "Homepage ad video was not found.");
  }
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("+homepageAdVideo.storagePath +homepageAdVideos.storagePath")
    .lean();
  const video = settings?.homepageAdVideo?.videoId === videoId
    ? settings.homepageAdVideo
    : settings?.homepageAdVideos?.find((item) => item.videoId === videoId);
  if (!video || video.videoId !== videoId || !ALLOWED_HOMEPAGE_AD_VIDEO_TYPES.has(video.mimeType)) {
    throw new RiderError(404, "NOT_FOUND", "Homepage ad video was not found.");
  }
  const buffer = await getPrivateDocumentStorage().get(PLATFORM_ASSETS, video.storagePath);
  if (buffer.length !== video.size) {
    throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
  }
  try {
    validateHomepageAdVideoSignature(buffer, video.mimeType);
  } catch (error) {
    if (error instanceof DocumentValidationError) {
      throw new PrivateDocumentStorageError("DOCUMENT_UNAVAILABLE", "The requested document is unavailable.");
    }
    throw error;
  }
  return { buffer, mimeType: video.mimeType, size: buffer.length };
}

export async function addHomepageAdVideo(input: unknown): Promise<{ adVideo: HomepageAdVideo; adVideoUrl: string }> {
  const file = validateHomepageAdVideoInput(input);
  const buffer = decodeHomepageAdVideo(file.base64);
  validateHomepageAdVideoSignature(buffer, file.mimeType);

  const storage = getPrivateDocumentStorage();
  const videoId = randomBytes(16).toString("hex");
  const storagePath = `${videoId}${file.mimeType === "video/mp4" ? ".mp4" : ".webm"}`;
  await storage.put(PLATFORM_ASSETS, storagePath, buffer);

  const homepageAdVideo = {
    videoId,
    storagePath,
    originalName: safeDocumentOriginalName(file.fileName),
    mimeType: file.mimeType,
    size: buffer.length,
    uploadedAt: new Date()
  };
  try {
    await SiteSettings.findOneAndUpdate(
      { key: SETTINGS_KEY },
      { $push: { homepageAdVideos: homepageAdVideo }, $set: { homepageAdVideoEnabled: true } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: false }
    ).exec();
  } catch (error) {
    try {
      await storage.delete(PLATFORM_ASSETS, storagePath);
    } catch (cleanupError) {
      logger.error("site.homepage_ad_video_upload_cleanup_failed", {
        errorName: cleanupError instanceof Error ? cleanupError.name : "UnknownError"
      });
    }
    throw error;
  }

  const url = publicHomepageAdVideoUrl(videoId);
  return {
    adVideo: { id: videoId, url, fileName: homepageAdVideo.originalName },
    adVideoUrl: url
  };
}

export async function updateHomepageAdVideoEnabled(input: unknown): Promise<{ adVideoEnabled: boolean }> {
  if (!isRecord(input) || Object.keys(input).some((key) => key !== "enabled") || typeof input.enabled !== "boolean") {
    throw new RiderError(400, "VALIDATION_ERROR", "Homepage ad video visibility setting is invalid.", ["enabled"]);
  }
  if (input.enabled) {
    const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
      .select("homepageAdVideo.videoId homepageAdVideos.videoId")
      .lean();
    if (!settings?.homepageAdVideo?.videoId && !settings?.homepageAdVideos?.length) {
      throw new RiderError(400, "VALIDATION_ERROR", "Upload a homepage ad video before enabling the section.", ["enabled"]);
    }
  }
  await SiteSettings.findOneAndUpdate(
    { key: SETTINGS_KEY },
    { $set: { homepageAdVideoEnabled: input.enabled } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  ).exec();
  return { adVideoEnabled: input.enabled };
}

export async function removeHomepageAdVideo(videoId?: string): Promise<void> {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY })
    .select("+homepageAdVideo.storagePath +homepageAdVideos.storagePath")
    .lean();
  const videoRecords = [
    ...(settings?.homepageAdVideo ? [settings.homepageAdVideo] : []),
    ...(settings?.homepageAdVideos ?? [])
  ];

  if (videoId) {
    const legacyVideo = settings?.homepageAdVideo?.videoId === videoId ? settings.homepageAdVideo : null;
    const video = legacyVideo ?? settings?.homepageAdVideos?.find((item) => item.videoId === videoId);
    if (!video) {
      throw new RiderError(404, "NOT_FOUND", "Homepage ad video was not found.");
    }

    const result = legacyVideo
      ? await SiteSettings.findOneAndUpdate(
        { key: SETTINGS_KEY, "homepageAdVideo.videoId": videoId },
        { $unset: { homepageAdVideo: 1 } },
        { new: true }
      ).exec()
      : await SiteSettings.findOneAndUpdate(
        { key: SETTINGS_KEY, "homepageAdVideos.videoId": videoId },
        { $pull: { homepageAdVideos: { videoId } } },
        { new: true }
      ).exec();
    if (!result) {
      throw new RiderError(404, "NOT_FOUND", "Homepage ad video was not found.");
    }

    await SiteSettings.updateOne(
      {
        key: SETTINGS_KEY,
        "homepageAdVideo.videoId": { $exists: false },
        $or: [
          { homepageAdVideos: { $exists: false } },
          { homepageAdVideos: { $size: 0 } }
        ]
      },
      { $set: { homepageAdVideoEnabled: false } }
    ).exec();

    try {
      await getPrivateDocumentStorage().delete(PLATFORM_ASSETS, video.storagePath);
    } catch (error) {
      logger.error("site.homepage_ad_video_delete_cleanup_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError"
      });
    }
    return;
  }

  if (settings) {
    await SiteSettings.findOneAndUpdate(
      { key: SETTINGS_KEY },
      { $unset: { homepageAdVideo: 1 }, $set: { homepageAdVideos: [], homepageAdVideoEnabled: false } },
      { new: true, runValidators: true }
    ).exec();
  }

  for (const video of videoRecords) {
    if (!video.storagePath) continue;
    try {
      await getPrivateDocumentStorage().delete(PLATFORM_ASSETS, video.storagePath);
    } catch (error) {
      logger.error("site.homepage_ad_video_delete_cleanup_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError"
      });
    }
  }
}

export async function updateHomepageHeroImage(input: unknown): Promise<{ imageUrl: string }> {
  const file = parseHomepageImageInput(input, "hero image");
  const storage = getPrivateDocumentStorage();
  const previous = await getHeroImageRecord();
  const buffer = decodePrivateDocument(file.base64);
  validatePrivateDocumentSignature(buffer, file.mimeType);

  const imageId = randomBytes(16).toString("hex");
  const storagePath = `${imageId}${documentExtension(file.mimeType)}`;
  await storage.put(PLATFORM_ASSETS, storagePath, buffer);

  const heroImage = {
    imageId,
    storagePath,
    originalName: safeDocumentOriginalName(file.fileName),
    mimeType: file.mimeType,
    size: buffer.length,
    uploadedAt: new Date()
  };

  try {
    await SiteSettings.findOneAndUpdate(
      { key: SETTINGS_KEY },
      { $set: { heroImage } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    ).exec();
  } catch (error) {
    try {
      await storage.delete(PLATFORM_ASSETS, storagePath);
    } catch (cleanupError) {
      logger.error("site.hero_image_upload_cleanup_failed", {
        errorName: cleanupError instanceof Error ? cleanupError.name : "UnknownError"
      });
    }
    throw error;
  }

  if (previous?.storagePath) {
    try {
      await storage.delete(PLATFORM_ASSETS, previous.storagePath);
    } catch (cleanupError) {
      logger.error("site.hero_image_old_file_cleanup_failed", {
        errorName: cleanupError instanceof Error ? cleanupError.name : "UnknownError"
      });
    }
  }

  return { imageUrl: publicImageUrl(imageId) };
}

export interface PlatformConfig {
  deliveryFeeCents: number;
  platformFeePercent: number;
  orderingEnabled: boolean;
  maintenanceMessage: string;
  stripeEnabled?: boolean;
}

function isStripePaymentConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim() && process.env.STRIPE_WEBHOOK_SECRET?.trim());
}

export async function getPlatformConfig(): Promise<PlatformConfig> {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY }).select("platformConfig").lean();
  const cfg = (settings as any)?.platformConfig;
  return {
    deliveryFeeCents: Number.isSafeInteger(cfg?.deliveryFeeCents) ? cfg.deliveryFeeCents : 0,
    platformFeePercent: typeof cfg?.platformFeePercent === "number" && Number.isFinite(cfg.platformFeePercent)
      ? cfg.platformFeePercent
      : typeof cfg?.taxRatePercent === "number" && Number.isFinite(cfg.taxRatePercent)
        ? cfg.taxRatePercent
        : 0,
    orderingEnabled: cfg?.orderingEnabled !== false,
    maintenanceMessage: typeof cfg?.maintenanceMessage === "string" ? cfg.maintenanceMessage : "",
    stripeEnabled: isStripePaymentConfigured()
  };
}

export async function updatePlatformConfig(input: unknown): Promise<PlatformConfig> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const deliveryFeeCents = Number(body.deliveryFeeCents ?? 0);
  const platformFeePercent = Number(body.platformFeePercent ?? body.taxRatePercent ?? 0);
  const orderingEnabled = body.orderingEnabled !== false;
  const maintenanceMessage = typeof body.maintenanceMessage === "string" ? body.maintenanceMessage.trim().slice(0, 300) : "";

  if (!Number.isSafeInteger(deliveryFeeCents) || deliveryFeeCents < 0 || deliveryFeeCents > 50000) {
    throw new RiderError(400, "VALIDATION_ERROR", "deliveryFeeCents must be an integer between 0 and 50000.", ["deliveryFeeCents"]);
  }
  if (!Number.isFinite(platformFeePercent) || platformFeePercent < 0 || platformFeePercent > 50) {
    throw new RiderError(400, "VALIDATION_ERROR", "platformFeePercent must be between 0 and 50.", ["platformFeePercent"]);
  }

  const nextConfig: Omit<PlatformConfig, "stripeEnabled"> = {
    deliveryFeeCents,
    platformFeePercent,
    orderingEnabled,
    maintenanceMessage
  };
  await SiteSettings.findOneAndUpdate(
    { key: SETTINGS_KEY },
    { $set: { platformConfig: nextConfig } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  );
  return { ...nextConfig, stripeEnabled: isStripePaymentConfigured() };
}

export interface PlatformAnnouncement {
  enabled: boolean;
  text: string;
  linkUrl: string;
  tone: "INFO" | "PROMO" | "WARNING";
}

export async function getPlatformAnnouncement(): Promise<PlatformAnnouncement> {
  const settings = await SiteSettings.findOne({ key: SETTINGS_KEY }).select("platformAnnouncement").lean();
  const ann = (settings as any)?.platformAnnouncement;
  return {
    enabled: Boolean(ann?.enabled),
    text: typeof ann?.text === "string" ? ann.text : "",
    linkUrl: typeof ann?.linkUrl === "string" ? ann.linkUrl : "",
    tone: ann?.tone === "PROMO" || ann?.tone === "WARNING" ? ann.tone : "INFO"
  };
}

export async function updatePlatformAnnouncement(administratorId: string, input: unknown): Promise<PlatformAnnouncement> {
  if (!isRecord(input)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  const unsupported = Object.keys(input).filter((k) => !["enabled", "text", "linkUrl", "tone"].includes(k));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  const enabled = input.enabled === true;
  const text = typeof input.text === "string" ? input.text.trim().slice(0, 240) : "";
  const linkUrl = typeof input.linkUrl === "string" ? input.linkUrl.trim().slice(0, 300) : "";
  const tone = input.tone === "PROMO" || input.tone === "WARNING" ? input.tone : "INFO";
  if (enabled && text.length < 3) {
    throw new RiderError(400, "VALIDATION_ERROR", "Announcement text must be at least 3 characters when enabled.", ["text"]);
  }
  if (linkUrl && !isSafeHomepagePromotionLink(linkUrl)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Use a safe relative site path (e.g. /restaurants) for announcement link.", ["linkUrl"]);
  }
  const nextAnnouncement: PlatformAnnouncement = { enabled, text, linkUrl, tone };
  await SiteSettings.findOneAndUpdate(
    { key: SETTINGS_KEY },
    { $set: { platformAnnouncement: nextAnnouncement } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  );
  const { AdminAuditLog } = await import("../models/AdminAuditLog");
  await AdminAuditLog.create({
    administratorId,
    action: "ANNOUNCEMENT_UPDATE",
    entityType: "SITE_SETTINGS",
    entityId: SETTINGS_KEY,
    at: new Date(),
    reason: enabled ? `Published announcement: ${text}` : "Disabled platform announcement",
    metadata: nextAnnouncement
  });
  return nextAnnouncement;
}

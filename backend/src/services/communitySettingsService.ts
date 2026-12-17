import { CommunitySettings } from "../models/CommunitySettings";
import { CommunityPost } from "../models/CommunityPost";
import { CommunityComment } from "../models/CommunityComment";
import { CommunityLike } from "../models/CommunityLike";
import { CommunityReport } from "../models/CommunityReport";
import { CommunityError } from "../utils/communityErrors";

export interface CommunitySettingsDto {
  publicFeedVisible: boolean;
  maxImageSizeMb: number;
  maxImagesPerPost: number;
  allowedImageFormats: string[];
  maxCaptionLength: number;
  allowComments: boolean;
  postingPermissions: {
    customer: boolean;
    restaurantOwner: boolean;
    rider: boolean;
  };
  allowFollows: boolean;
  blockedHashtags: string[];
  maxHashtagsPerPost: number;
  blockedKeywords: string[];
  autoHideOnReportCount: number;
  rateLimits: {
    postsPerHour: number;
    commentsPerHour: number;
    likesPerMinute: number;
    reportsPerHour: number;
  };
  announcementBanner: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  updatedAt: Date;
}

export async function getOrCreateCommunitySettings() {
  let doc = await CommunitySettings.findOne({ key: "default" });
  if (!doc) {
    try {
      doc = await CommunitySettings.create({ key: "default" });
    } catch (err) {
      if (typeof err === "object" && err !== null && "code" in err && err.code === 11000) {
        doc = await CommunitySettings.findOne({ key: "default" });
      } else {
        throw err;
      }
    }
  }
  if (!doc) throw new Error("Unable to load community settings.");
  return doc;
}

export function toSettingsDto(doc: any): CommunitySettingsDto {
  return {
    publicFeedVisible: Boolean(doc.publicFeedVisible),
    maxImageSizeMb: Number(doc.maxImageSizeMb ?? 5),
    maxImagesPerPost: Number(doc.maxImagesPerPost ?? 6),
    allowedImageFormats: Array.isArray(doc.allowedImageFormats) ? doc.allowedImageFormats : ["image/jpeg", "image/png", "image/webp"],
    maxCaptionLength: Number(doc.maxCaptionLength ?? 2200),
    allowComments: Boolean(doc.allowComments),
    postingPermissions: {
      customer: doc.postingPermissions?.customer !== false,
      restaurantOwner: doc.postingPermissions?.restaurantOwner !== false,
      rider: doc.postingPermissions?.rider !== false
    },
    allowFollows: Boolean(doc.allowFollows),
    blockedHashtags: Array.isArray(doc.blockedHashtags) ? doc.blockedHashtags : [],
    maxHashtagsPerPost: Number(doc.maxHashtagsPerPost ?? 15),
    blockedKeywords: Array.isArray(doc.blockedKeywords) ? doc.blockedKeywords : [],
    autoHideOnReportCount: Number(doc.autoHideOnReportCount ?? 5),
    rateLimits: {
      postsPerHour: Number(doc.rateLimits?.postsPerHour ?? 20),
      commentsPerHour: Number(doc.rateLimits?.commentsPerHour ?? 60),
      likesPerMinute: Number(doc.rateLimits?.likesPerMinute ?? 60),
      reportsPerHour: Number(doc.rateLimits?.reportsPerHour ?? 15)
    },
    announcementBanner: String(doc.announcementBanner ?? ""),
    maintenanceMode: Boolean(doc.maintenanceMode),
    maintenanceMessage: String(doc.maintenanceMessage ?? "BiteWay Community is temporarily undergoing maintenance."),
    updatedAt: doc.updatedAt
  };
}

export async function getPublicCommunityConfig() {
  const settings = toSettingsDto(await getOrCreateCommunitySettings());
  return {
    publicFeedVisible: settings.publicFeedVisible,
    maxImageSizeMb: settings.maxImageSizeMb,
    maxImagesPerPost: settings.maxImagesPerPost,
    allowedImageFormats: settings.allowedImageFormats,
    maxCaptionLength: settings.maxCaptionLength,
    allowComments: settings.allowComments,
    postingPermissions: settings.postingPermissions,
    allowFollows: settings.allowFollows,
    maxHashtagsPerPost: settings.maxHashtagsPerPost,
    announcementBanner: settings.announcementBanner,
    maintenanceMode: settings.maintenanceMode,
    maintenanceMessage: settings.maintenanceMessage
  };
}

export function assertCommunityOperational(settings: CommunitySettingsDto): void {
  if (settings.maintenanceMode) {
    throw new CommunityError(
      503,
      "MAINTENANCE_MODE",
      settings.maintenanceMessage || "BiteWay Community is temporarily undergoing maintenance."
    );
  }
}

export function sanitizeCommunityText(raw: string): string {
  // Remove ASCII control characters except newline/tab, collapse excessive blank lines
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

export function assertTextPassesModerationRules(
  text: string,
  settings: CommunitySettingsDto,
  field = "content"
): void {
  if (!text || settings.blockedKeywords.length === 0) return;
  const lower = text.toLowerCase();
  for (const kw of settings.blockedKeywords) {
    const clean = kw.trim().toLowerCase();
    if (clean && lower.includes(clean)) {
      throw new CommunityError(
        400,
        "VALIDATION_ERROR",
        "Your submission contains a term restricted by BiteWay Community guidelines.",
        [field]
      );
    }
  }
}

export async function enforceCommunityActionRateLimit(
  userId: string,
  action: "post" | "comment" | "like" | "report",
  settings: CommunitySettingsDto
): Promise<void> {
  const now = Date.now();
  if (action === "post") {
    const since = new Date(now - 60 * 60 * 1000);
    const count = await CommunityPost.countDocuments({ authorId: userId, createdAt: { $gte: since } });
    if (count >= settings.rateLimits.postsPerHour) {
      throw new CommunityError(429, "RATE_LIMITED", "You have reached the hourly post limit. Please try again later.");
    }
  } else if (action === "comment") {
    const since = new Date(now - 60 * 60 * 1000);
    const count = await CommunityComment.countDocuments({ authorId: userId, createdAt: { $gte: since } });
    if (count >= settings.rateLimits.commentsPerHour) {
      throw new CommunityError(429, "RATE_LIMITED", "You have reached the hourly comment limit. Please try again later.");
    }
  } else if (action === "like") {
    const since = new Date(now - 60 * 1000);
    const count = await CommunityLike.countDocuments({ userId, createdAt: { $gte: since } });
    if (count >= settings.rateLimits.likesPerMinute) {
      throw new CommunityError(429, "RATE_LIMITED", "You are liking posts too quickly. Please wait a moment.");
    }
  } else if (action === "report") {
    const since = new Date(now - 60 * 60 * 1000);
    const count = await CommunityReport.countDocuments({ reporterId: userId, createdAt: { $gte: since } });
    if (count >= settings.rateLimits.reportsPerHour) {
      throw new CommunityError(429, "RATE_LIMITED", "You have submitted too many reports recently. Please try again later.");
    }
  }
}

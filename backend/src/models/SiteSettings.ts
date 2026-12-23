import { Schema, model } from "mongoose";

const siteImageSchema = new Schema({
  imageId: { type: String, required: true },
  storagePath: { type: String, required: true, select: false },
  originalName: { type: String, required: true },
  mimeType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"], required: true },
  size: { type: Number, required: true, min: 1 },
  uploadedAt: { type: Date, required: true }
}, { _id: false });

const siteVideoSchema = new Schema({
  videoId: { type: String, required: true },
  storagePath: { type: String, required: true, select: false },
  originalName: { type: String, required: true },
  mimeType: { type: String, enum: ["video/mp4", "video/webm"], required: true },
  size: { type: Number, required: true, min: 1 },
  uploadedAt: { type: Date, required: true }
}, { _id: false });

const homepageCategorySchema = new Schema({
  name: { type: String, required: true, trim: true, minlength: 1, maxlength: 60 },
  emoji: { type: String, required: true, trim: true, minlength: 1, maxlength: 8 },
  imageUrl: { type: String, default: null, match: /^\/api\/site-settings\/category-images\/[a-f0-9]{32}$/ }
}, { _id: false });

const homepageCategoryImageSchema = new Schema({
  id: { type: String, required: true },
  image: { type: siteImageSchema, required: true }
}, { _id: false });

const heroShowcaseItemSchema = new Schema({
  id: { type: String, required: true },
  menuItemId: { type: Schema.Types.ObjectId, ref: "MenuItem", required: true },
  customTitle: { type: String, trim: true, maxlength: 80, default: null },
  customSubtitle: { type: String, trim: true, maxlength: 140, default: null },
  badgeText: { type: String, trim: true, maxlength: 32, default: null },
  ratingOverride: { type: Number, min: 1, max: 5, default: null },
  reviewCountOverride: { type: Number, min: 0, max: 100000, default: null },
  customImageUrl: { type: String, default: null, match: /^\/api\/site-settings\/hero-showcase-images\/[a-f0-9]{32}$/ },
  isActive: { type: Boolean, default: true },
  displayOrder: { type: Number, default: 0, min: 0, max: 50 }
}, { _id: false });

const heroShowcaseConfigSchema = new Schema({
  enabled: { type: Boolean, default: true },
  autoPlay: { type: Boolean, default: true },
  intervalMs: { type: Number, default: 4200, min: 2000, max: 15000 },
  items: { type: [heroShowcaseItemSchema], default: [], validate: (value: unknown[]) => value.length <= 10 }
}, { _id: false });

const homepageStepSchema = new Schema({
  title: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
  description: { type: String, required: true, trim: true, minlength: 1, maxlength: 240 }
}, { _id: false });

const homepagePromotionSchema = new Schema({
  id: { type: String, required: true },
  image: { type: siteImageSchema, required: true },
  altText: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
  linkUrl: { type: String, default: null, maxlength: 300 }
}, { _id: false });

const homepageContentSchema = new Schema({
  heroEyebrow: { type: String, required: true, trim: true, maxlength: 80 },
  heroTitle: { type: String, required: true, trim: true, maxlength: 100 },
  heroHighlight: { type: String, required: true, trim: true, maxlength: 100 },
  heroDescription: { type: String, required: true, trim: true, maxlength: 240 },
  searchPlaceholder: { type: String, required: true, trim: true, maxlength: 100 },
  searchButtonLabel: { type: String, required: true, trim: true, maxlength: 40 },
  heroNote: { type: String, required: true, trim: true, maxlength: 180 },
  categoriesEyebrow: { type: String, required: true, trim: true, maxlength: 80 },
  categoriesTitle: { type: String, required: true, trim: true, maxlength: 100 },
  categories: { type: [homepageCategorySchema], required: true, validate: (value: unknown[]) => value.length >= 1 && value.length <= 12 },
  accountBannerEyebrow: { type: String, required: true, trim: true, maxlength: 80 },
  accountBannerTitle: { type: String, required: true, trim: true, maxlength: 100 },
  accountBannerDescription: { type: String, required: true, trim: true, maxlength: 240 },
  accountBannerButtonLabel: { type: String, required: true, trim: true, maxlength: 50 },
  reorderBannerEnabled: { type: Boolean, required: true },
  reorderBannerEyebrow: { type: String, required: true, trim: true, maxlength: 80 },
  reorderBannerTitle: { type: String, required: true, trim: true, maxlength: 100 },
  reorderBannerButtonLabel: { type: String, required: true, trim: true, maxlength: 50 },
  reorderBannerLinkUrl: { type: String, required: true, trim: true, maxlength: 300 },
  reorderBannerImageAlt: { type: String, required: true, trim: true, maxlength: 120 },
  featuredEyebrow: { type: String, required: true, trim: true, maxlength: 80 },
  featuredTitle: { type: String, required: true, trim: true, maxlength: 100 },
  featuredBrowseLabel: { type: String, required: true, trim: true, maxlength: 50 },
  exploreEyebrow: { type: String, required: true, trim: true, maxlength: 80 },
  exploreTitle: { type: String, required: true, trim: true, maxlength: 100 },
  exploreBrowseLabel: { type: String, required: true, trim: true, maxlength: 50 },
  restaurantsEyebrow: { type: String, required: true, trim: true, maxlength: 80 },
  restaurantsTitle: { type: String, required: true, trim: true, maxlength: 100 },
  restaurantsBrowseLabel: { type: String, required: true, trim: true, maxlength: 50 },
  howItWorksEyebrow: { type: String, required: true, trim: true, maxlength: 80 },
  howItWorksTitle: { type: String, required: true, trim: true, maxlength: 100 },
  howItWorksDescription: { type: String, required: true, trim: true, maxlength: 240 },
  steps: { type: [homepageStepSchema], required: true, validate: (value: unknown[]) => value.length === 3 },
  footerText: { type: String, required: true, trim: true, maxlength: 160 }
}, { _id: false, strict: "throw" });

const siteSettingsSchema = new Schema({
  key: { type: String, required: true, unique: true, immutable: true },
  heroImage: { type: siteImageSchema, default: undefined },
  homepageAdVideo: { type: siteVideoSchema, default: undefined },
  homepageAdVideos: { type: [siteVideoSchema], default: [] },
  homepageAdVideoEnabled: { type: Boolean, default: false },
  homepageContent: { type: homepageContentSchema, default: undefined },
  promotions: { type: [homepagePromotionSchema], default: [] },
  categoryImages: { type: [homepageCategoryImageSchema], default: [] },
  heroShowcaseImages: { type: [homepageCategoryImageSchema], default: [] },
  heroShowcaseConfig: {
    type: heroShowcaseConfigSchema,
    default: () => ({ enabled: true, autoPlay: true, intervalMs: 4200, items: [] })
  },
  platformAnnouncement: {
    type: new Schema({
      enabled: { type: Boolean, default: false },
      text: { type: String, trim: true, maxlength: 240, default: "" },
      linkUrl: { type: String, trim: true, maxlength: 300, default: "" },
      tone: { type: String, enum: ["INFO", "PROMO", "WARNING"], default: "INFO" }
    }, { _id: false }),
    default: () => ({ enabled: false, text: "", linkUrl: "", tone: "INFO" })
  },
  platformConfig: {
    type: new Schema({
      deliveryFeeCents: { type: Number, default: 0, min: 0, max: 50000 },
      platformFeePercent: { type: Number, default: undefined, min: 0, max: 50 },
      taxRatePercent: { type: Number, default: undefined, min: 0, max: 50 },
      orderingEnabled: { type: Boolean, default: true },
      maintenanceMessage: { type: String, trim: true, maxlength: 300, default: "" }
    }, { _id: false }),
    default: () => ({ deliveryFeeCents: 0, platformFeePercent: 0, orderingEnabled: true, maintenanceMessage: "" })
  },
  featureFlags: {
    type: new Schema({
      globalSearchEnabled: { type: Boolean, default: true },
      aiSearchEnabled: { type: Boolean, default: true },
      aiImageSearchEnabled: { type: Boolean, default: true },
      aiFoodAssistantEnabled: { type: Boolean, default: true },
      aiOwnerAssistantEnabled: { type: Boolean, default: true },
      aiRiderAssistantEnabled: { type: Boolean, default: true },
      liveChatEnabled: { type: Boolean, default: true },
      rewardsEnabled: { type: Boolean, default: true }
    }, { _id: false }),
    default: () => ({
      globalSearchEnabled: true,
      aiSearchEnabled: true,
      aiImageSearchEnabled: true,
      aiFoodAssistantEnabled: true,
      aiOwnerAssistantEnabled: true,
      aiRiderAssistantEnabled: true,
      liveChatEnabled: true,
      rewardsEnabled: true
    })
  },
  aiRuntimeConfig: {
    type: new Schema({
      enabled: { type: Boolean, default: true },
      dailyRequestLimitPerUser: { type: Number, default: 50, min: 1, max: 1000 },
      hourlyRequestLimitPerUser: { type: Number, default: 20, min: 1, max: 300 },
      cacheTtlSeconds: { type: Number, default: 300, min: 0, max: 86400 },
      requestTimeoutMs: { type: Number, default: 12000, min: 2000, max: 30000 }
    }, { _id: false }),
    default: () => ({
      enabled: true,
      dailyRequestLimitPerUser: 50,
      hourlyRequestLimitPerUser: 20,
      cacheTtlSeconds: 300,
      requestTimeoutMs: 12000
    })
  }
}, { timestamps: true });

export const SiteSettings = model("SiteSettings", siteSettingsSchema);

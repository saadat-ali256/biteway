import { Schema, model } from "mongoose";

const communitySettingsSchema = new Schema({
  key: { type: String, required: true, unique: true, default: "default", immutable: true },
  publicFeedVisible: { type: Boolean, default: true, required: true },
  maxImageSizeMb: { type: Number, default: 5, min: 1, max: 20, required: true },
  maxImagesPerPost: { type: Number, default: 6, min: 1, max: 12, required: true },
  allowedImageFormats: {
    type: [String],
    default: ["image/jpeg", "image/png", "image/webp"],
    required: true
  },
  maxCaptionLength: { type: Number, default: 2200, min: 50, max: 5000, required: true },
  allowComments: { type: Boolean, default: true, required: true },
  postingPermissions: {
    customer: { type: Boolean, default: true, required: true },
    restaurantOwner: { type: Boolean, default: true, required: true },
    rider: { type: Boolean, default: true, required: true }
  },
  allowFollows: { type: Boolean, default: true, required: true },
  blockedHashtags: { type: [String], default: [] },
  maxHashtagsPerPost: { type: Number, default: 15, min: 1, max: 30, required: true },
  blockedKeywords: { type: [String], default: [] },
  autoHideOnReportCount: { type: Number, default: 5, min: 0, max: 100, required: true },
  rateLimits: {
    postsPerHour: { type: Number, default: 20, min: 1, max: 200, required: true },
    commentsPerHour: { type: Number, default: 60, min: 1, max: 500, required: true },
    likesPerMinute: { type: Number, default: 60, min: 1, max: 500, required: true },
    reportsPerHour: { type: Number, default: 15, min: 1, max: 200, required: true }
  },
  announcementBanner: { type: String, trim: true, maxlength: 300, default: "" },
  maintenanceMode: { type: Boolean, default: false, required: true },
  maintenanceMessage: {
    type: String,
    trim: true,
    maxlength: 300,
    default: "BiteWay Community is temporarily undergoing maintenance."
  }
}, { timestamps: true });

export const CommunitySettings = model("CommunitySettings", communitySettingsSchema);

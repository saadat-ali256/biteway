import { Schema, model } from "mongoose";

export const COMMUNITY_REPORT_TARGET_TYPES = ["POST", "COMMENT", "PROFILE"] as const;
export type CommunityReportTargetType = typeof COMMUNITY_REPORT_TARGET_TYPES[number];

export const COMMUNITY_REPORT_CATEGORIES = [
  "SPAM",
  "INAPPROPRIATE_CONTENT",
  "HARASSMENT",
  "FAKE_ACCOUNT",
  "COPYRIGHT",
  "OTHER"
] as const;
export type CommunityReportCategory = typeof COMMUNITY_REPORT_CATEGORIES[number];

export const COMMUNITY_REPORT_STATUSES = ["PENDING", "UNDER_REVIEW", "RESOLVED", "REJECTED"] as const;
export type CommunityReportStatus = typeof COMMUNITY_REPORT_STATUSES[number];

const communityReportSchema = new Schema({
  reporterId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  targetType: { type: String, enum: COMMUNITY_REPORT_TARGET_TYPES, required: true, index: true },
  targetId: { type: Schema.Types.ObjectId, required: true, index: true },
  targetUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  category: { type: String, enum: COMMUNITY_REPORT_CATEGORIES, required: true, index: true },
  description: { type: String, trim: true, maxlength: 500, default: "" },
  status: { type: String, enum: COMMUNITY_REPORT_STATUSES, default: "PENDING", required: true, index: true },
  reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  reviewedAt: { type: Date, default: null },
  decisionNote: { type: String, trim: true, maxlength: 500, default: "" },
  actionTaken: { type: String, trim: true, maxlength: 120, default: "" }
}, { timestamps: true });

communityReportSchema.index({ status: 1, createdAt: -1 });
communityReportSchema.index({ reporterId: 1, targetType: 1, targetId: 1, status: 1 });
communityReportSchema.index({ targetUserId: 1, createdAt: -1 });

export const CommunityReport = model("CommunityReport", communityReportSchema);

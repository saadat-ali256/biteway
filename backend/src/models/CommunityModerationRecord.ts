import { Schema, model } from "mongoose";

const communityModerationRecordSchema = new Schema({
  targetUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  targetProfileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", default: null },
  targetType: { type: String, enum: ["PROFILE", "POST", "COMMENT", "IMAGE", "FOLLOW", "REPORT"], required: true, index: true },
  targetId: { type: String, required: true, index: true },
  action: { type: String, required: true, trim: true, maxlength: 80 },
  reason: { type: String, required: true, trim: true, maxlength: 500 },
  adminId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  reportId: { type: Schema.Types.ObjectId, ref: "CommunityReport", default: null },
  createdAt: { type: Date, default: Date.now, required: true, index: true }
}, { timestamps: false });

communityModerationRecordSchema.index({ targetUserId: 1, createdAt: -1 });

export const CommunityModerationRecord = model("CommunityModerationRecord", communityModerationRecordSchema);

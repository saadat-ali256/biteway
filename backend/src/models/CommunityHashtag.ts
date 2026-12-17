import { Schema, model } from "mongoose";

export const COMMUNITY_HASHTAG_STATUSES = ["ACTIVE", "HIDDEN", "REMOVED"] as const;
export type CommunityHashtagStatus = typeof COMMUNITY_HASHTAG_STATUSES[number];

const communityHashtagSchema = new Schema({
  tag: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 50 },
  postsCount: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: COMMUNITY_HASHTAG_STATUSES, default: "ACTIVE", required: true, index: true },
  isFeatured: { type: Boolean, default: false, index: true },
  isTrendingPinned: { type: Boolean, default: false, index: true },
  mergedInto: { type: String, trim: true, lowercase: true, default: null },
  lastUsedAt: { type: Date, default: Date.now }
}, { timestamps: true });

communityHashtagSchema.index({ status: 1, isTrendingPinned: -1, postsCount: -1, lastUsedAt: -1 });

export const CommunityHashtag = model("CommunityHashtag", communityHashtagSchema);

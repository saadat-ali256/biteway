import { Schema, model } from "mongoose";

export const COMMUNITY_ROLES = ["CUSTOMER", "RESTAURANT_OWNER", "RIDER", "SUPER_ADMIN"] as const;
export type CommunityRole = typeof COMMUNITY_ROLES[number];

export const COMMUNITY_PROFILE_STATUSES = ["ACTIVE", "RESTRICTED", "SUSPENDED", "DELETED"] as const;
export type CommunityProfileStatus = typeof COMMUNITY_PROFILE_STATUSES[number];

const communityProfileSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
  communityRole: { type: String, enum: COMMUNITY_ROLES, required: true, index: true },
  displayName: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
  username: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    minlength: 3,
    maxlength: 30,
    match: /^[a-z0-9_.-]+$/
  },
  bio: { type: String, trim: true, maxlength: 300, default: "" },
  avatarImageId: { type: Schema.Types.ObjectId, ref: "CommunityImage", default: null },
  avatarUrl: { type: String, default: null },
  coverImageId: { type: Schema.Types.ObjectId, ref: "CommunityImage", default: null },
  coverUrl: { type: String, default: null },
  linkedRestaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", default: null },
  status: { type: String, enum: COMMUNITY_PROFILE_STATUSES, default: "ACTIVE", required: true, index: true },
  canPost: { type: Boolean, default: true, required: true },
  canComment: { type: Boolean, default: true, required: true },
  suspensionReason: { type: String, trim: true, maxlength: 500, default: "" },
  suspendedAt: { type: Date, default: null },
  suspendedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  isSuggested: { type: Boolean, default: false, index: true },
  postsCount: { type: Number, default: 0, min: 0 },
  followersCount: { type: Number, default: 0, min: 0 },
  followingCount: { type: Number, default: 0, min: 0 },
  likesReceivedCount: { type: Number, default: 0, min: 0 },
  commentsReceivedCount: { type: Number, default: 0, min: 0 },
  lastActiveAt: { type: Date, default: Date.now }
}, { timestamps: true });

communityProfileSchema.index({ username: 1 }, { unique: true, name: "unique_community_username" });
communityProfileSchema.index({ communityRole: 1, status: 1, createdAt: -1 });
communityProfileSchema.index({ status: 1, isSuggested: -1, followersCount: -1 });
communityProfileSchema.index({ displayName: "text", username: "text", bio: "text" });

export const CommunityProfile = model("CommunityProfile", communityProfileSchema);

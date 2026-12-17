import { Schema, model } from "mongoose";
import { COMMUNITY_ROLES } from "./CommunityProfile";

export const COMMUNITY_POST_STATUSES = ["PUBLISHED", "HIDDEN", "UNPUBLISHED", "DELETED"] as const;
export type CommunityPostStatus = typeof COMMUNITY_POST_STATUSES[number];

const postImageRefSchema = new Schema({
  imageId: { type: Schema.Types.ObjectId, ref: "CommunityImage", required: true },
  url: { type: String, required: true },
  thumbnailUrl: { type: String, required: true },
  width: { type: Number, default: 0, min: 0 },
  height: { type: Number, default: 0, min: 0 },
  order: { type: Number, default: 0, min: 0 }
}, { _id: false });

const communityPostSchema = new Schema({
  authorId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  authorProfileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", required: true, index: true },
  authorRole: { type: String, enum: COMMUNITY_ROLES, required: true, index: true },
  caption: { type: String, trim: true, maxlength: 5000, default: "" },
  hashtags: { type: [String], default: [], index: true },
  mentions: { type: [String], default: [] },
  taggedRestaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", default: null, index: true },
  images: { type: [postImageRefSchema], default: [] },
  status: { type: String, enum: COMMUNITY_POST_STATUSES, default: "PUBLISHED", required: true, index: true },
  isPinned: { type: Boolean, default: false },
  isFeatured: { type: Boolean, default: false },
  likesCount: { type: Number, default: 0, min: 0 },
  commentsCount: { type: Number, default: 0, min: 0 },
  sharesCount: { type: Number, default: 0, min: 0 },
  moderationReason: { type: String, trim: true, maxlength: 500, default: "" },
  moderatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  moderatedAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: Schema.Types.ObjectId, ref: "User", default: null }
}, { timestamps: true });

communityPostSchema.index({ status: 1, createdAt: -1 });
communityPostSchema.index({ authorId: 1, status: 1, createdAt: -1 });
communityPostSchema.index({ hashtags: 1, status: 1, createdAt: -1 });
communityPostSchema.index({ taggedRestaurantId: 1, status: 1, createdAt: -1 });
communityPostSchema.index({ status: 1, likesCount: -1, commentsCount: -1, createdAt: -1 });
communityPostSchema.index({ isPinned: -1, isFeatured: -1, createdAt: -1 });
communityPostSchema.index({ caption: "text", hashtags: "text" });

export const CommunityPost = model("CommunityPost", communityPostSchema);

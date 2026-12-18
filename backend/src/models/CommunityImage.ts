import { Schema, model } from "mongoose";

export const COMMUNITY_IMAGE_KINDS = ["AVATAR", "COVER", "POST"] as const;
export type CommunityImageKind = typeof COMMUNITY_IMAGE_KINDS[number];

export const COMMUNITY_IMAGE_STATUSES = ["ACTIVE", "REMOVED", "DELETED"] as const;
export type CommunityImageStatus = typeof COMMUNITY_IMAGE_STATUSES[number];

const communityImageSchema = new Schema({
  ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  profileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", required: true, index: true },
  postId: { type: Schema.Types.ObjectId, ref: "CommunityPost", default: null, index: true },
  kind: { type: String, enum: COMMUNITY_IMAGE_KINDS, required: true, index: true },
  storageProvider: { type: String, enum: ["local", "s3"], default: "local", required: true },
  storageKey: { type: String, required: true, unique: true },
  thumbnailKey: { type: String, default: null },
  originalName: { type: String, required: true, maxlength: 140 },
  mimeType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"], required: true },
  sizeBytes: { type: Number, required: true, min: 1 },
  width: { type: Number, default: 0, min: 0 },
  height: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: COMMUNITY_IMAGE_STATUSES, default: "ACTIVE", required: true, index: true },
  removedReason: { type: String, trim: true, maxlength: 500, default: "" },
  removedBy: { type: Schema.Types.ObjectId, ref: "User", default: null }
}, { timestamps: true });

communityImageSchema.index({ ownerId: 1, createdAt: -1 });
communityImageSchema.index({ status: 1, postId: 1, kind: 1 });

export const CommunityImage = model("CommunityImage", communityImageSchema);

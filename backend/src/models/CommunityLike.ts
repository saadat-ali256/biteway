import { Schema, model } from "mongoose";

const communityLikeSchema = new Schema({
  postId: { type: Schema.Types.ObjectId, ref: "CommunityPost", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  profileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", required: true },
  createdAt: { type: Date, default: Date.now, required: true }
}, { timestamps: false });

communityLikeSchema.index({ postId: 1, userId: 1 }, { unique: true, name: "unique_community_post_like" });
communityLikeSchema.index({ userId: 1, createdAt: -1 });
communityLikeSchema.index({ postId: 1, createdAt: -1 });

export const CommunityLike = model("CommunityLike", communityLikeSchema);

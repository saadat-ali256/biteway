import { Schema, model } from "mongoose";

const communityFollowSchema = new Schema({
  followerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  followerProfileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", required: true },
  followingUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  followingProfileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", required: true },
  createdAt: { type: Date, default: Date.now, required: true }
}, { timestamps: false });

communityFollowSchema.index(
  { followerUserId: 1, followingUserId: 1 },
  { unique: true, name: "unique_community_follow" }
);
communityFollowSchema.index({ followingUserId: 1, createdAt: -1 });
communityFollowSchema.index({ followerUserId: 1, createdAt: -1 });

export const CommunityFollow = model("CommunityFollow", communityFollowSchema);

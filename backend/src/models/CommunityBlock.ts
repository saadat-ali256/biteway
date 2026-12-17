import { Schema, model } from "mongoose";

const communityBlockSchema = new Schema(
  {
    blockerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    blockerProfileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", required: true },
    blockedUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    blockedProfileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", required: true },
    createdAt: { type: Date, default: Date.now, index: true }
  },
  { versionKey: false }
);

communityBlockSchema.index({ blockerUserId: 1, blockedUserId: 1 }, { unique: true });
communityBlockSchema.index({ blockedUserId: 1, blockerUserId: 1 });

export const CommunityBlock = model("CommunityBlock", communityBlockSchema);

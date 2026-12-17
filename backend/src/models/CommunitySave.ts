import { Schema, model } from "mongoose";

const communitySaveSchema = new Schema(
  {
    postId: { type: Schema.Types.ObjectId, ref: "CommunityPost", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    profileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", required: true },
    createdAt: { type: Date, default: Date.now, index: true }
  },
  { versionKey: false }
);

communitySaveSchema.index({ postId: 1, userId: 1 }, { unique: true });
communitySaveSchema.index({ userId: 1, createdAt: -1 });

export const CommunitySave = model("CommunitySave", communitySaveSchema);

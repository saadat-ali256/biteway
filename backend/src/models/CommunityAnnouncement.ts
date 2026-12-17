import { Schema, model } from "mongoose";
import { COMMUNITY_ROLES } from "./CommunityProfile";

const communityAnnouncementSchema = new Schema({
  title: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  message: { type: String, required: true, trim: true, minlength: 2, maxlength: 600 },
  targetRoles: {
    type: [String],
    enum: COMMUNITY_ROLES,
    default: ["CUSTOMER", "RESTAURANT_OWNER", "RIDER"]
  },
  isVisible: { type: Boolean, default: true, index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  recipientCount: { type: Number, default: 0, min: 0 },
  deliveredCount: { type: Number, default: 0, min: 0 },
  failedCount: { type: Number, default: 0, min: 0 }
}, { timestamps: true });

communityAnnouncementSchema.index({ isVisible: 1, createdAt: -1 });

export const CommunityAnnouncement = model("CommunityAnnouncement", communityAnnouncementSchema);

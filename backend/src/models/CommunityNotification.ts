import { Schema, model } from "mongoose";

export const COMMUNITY_NOTIFICATION_TYPES = [
  "LIKE",
  "COMMENT",
  "REPLY",
  "FOLLOW",
  "MENTION",
  "MODERATION",
  "ANNOUNCEMENT"
] as const;

export type CommunityNotificationType = typeof COMMUNITY_NOTIFICATION_TYPES[number];

const communityNotificationSchema = new Schema({
  recipientId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  actorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
  actorProfileId: { type: Schema.Types.ObjectId, ref: "CommunityProfile", default: null },
  type: { type: String, enum: COMMUNITY_NOTIFICATION_TYPES, required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  message: { type: String, required: true, trim: true, maxlength: 500 },
  postId: { type: Schema.Types.ObjectId, ref: "CommunityPost", default: null },
  commentId: { type: Schema.Types.ObjectId, ref: "CommunityComment", default: null },
  announcementId: { type: Schema.Types.ObjectId, ref: "CommunityAnnouncement", default: null, index: true },
  link: { type: String, required: true, trim: true, maxlength: 300 },
  isRead: { type: Boolean, default: false, required: true },
  readAt: { type: Date, default: null },
  deliveryStatus: { type: String, enum: ["DELIVERED", "FAILED"], default: "DELIVERED", required: true, index: true },
  failureReason: { type: String, trim: true, maxlength: 300, default: null },
  createdAt: { type: Date, default: Date.now, required: true, index: true }
}, { timestamps: false });

communityNotificationSchema.index({ recipientId: 1, createdAt: -1 });
communityNotificationSchema.index({ recipientId: 1, isRead: 1, createdAt: -1 });
communityNotificationSchema.index({ deliveryStatus: 1, createdAt: -1 });

export const CommunityNotification = model("CommunityNotification", communityNotificationSchema);

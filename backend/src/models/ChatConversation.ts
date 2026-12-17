import { Schema, model } from "mongoose";

export const CHAT_CHANNEL_TYPES = [
  "CUSTOMER_RESTAURANT",
  "CUSTOMER_RIDER",
  "RIDER_RESTAURANT",
  "CUSTOMER_SUPPORT",
  "RESTAURANT_SUPPORT",
  "RIDER_SUPPORT",
  "ADMIN_DIRECT"
] as const;

export type ChatChannelType = (typeof CHAT_CHANNEL_TYPES)[number];

export const CHAT_CONVERSATION_STATUSES = ["OPEN", "CLOSED"] as const;
export type ChatConversationStatus = (typeof CHAT_CONVERSATION_STATUSES)[number];

const chatParticipantSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    role: { type: String, required: true, trim: true },
    displayName: { type: String, required: true, trim: true, maxlength: 100 },
    lastReadAt: { type: Date, default: null },
    lastDeliveredAt: { type: Date, default: null }
  },
  { _id: false }
);

const chatConversationSchema = new Schema(
  {
    channelType: { type: String, enum: CHAT_CHANNEL_TYPES, required: true, index: true },
    uniqueKey: { type: String, trim: true, maxlength: 200, default: undefined },
    participants: { type: [chatParticipantSchema], required: true, default: [] },
    participantUserIds: { type: [Schema.Types.ObjectId], ref: "User", required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null, index: true },
    deliveryId: { type: Schema.Types.ObjectId, ref: "Delivery", default: null, index: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", default: null, index: true },
    subject: { type: String, trim: true, maxlength: 160, default: "" },
    supportCategory: {
      type: String,
      enum: ["ORDER", "PAYMENT", "REFUND", "DELIVERY", "ACCOUNT", "GENERAL"],
      default: "GENERAL"
    },
    status: { type: String, enum: CHAT_CONVERSATION_STATUSES, default: "OPEN", required: true, index: true },
    assignedAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    closedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    closedAt: { type: Date, default: null },
    reopenedAt: { type: Date, default: null },
    lastMessageText: { type: String, trim: true, maxlength: 240, default: "" },
    lastMessageSenderId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    lastMessageAt: { type: Date, default: Date.now, index: true },
    reportsCount: { type: Number, default: 0, min: 0 }
  },
  { timestamps: true }
);

chatConversationSchema.index({ uniqueKey: 1 }, { unique: true, sparse: true });
chatConversationSchema.index({ participantUserIds: 1, lastMessageAt: -1 });
chatConversationSchema.index({ channelType: 1, status: 1, lastMessageAt: -1 });
chatConversationSchema.index({ assignedAdminId: 1, status: 1, lastMessageAt: -1 });

export const ChatConversation = model("ChatConversation", chatConversationSchema);

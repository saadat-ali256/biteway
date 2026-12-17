import { Schema, model } from "mongoose";

const chatReceiptSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    at: { type: Date, required: true, default: Date.now }
  },
  { _id: false }
);

const chatAttachmentSchema = new Schema(
  {
    attachmentId: { type: String, required: true },
    storageKey: { type: String, required: true, select: false },
    originalName: { type: String, required: true, maxlength: 140 },
    mimeType: { type: String, enum: ["image/jpeg", "image/png", "image/webp", "application/pdf"], required: true },
    size: { type: Number, required: true, min: 1, max: 5 * 1024 * 1024 }
  },
  { _id: false }
);

const chatMessageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: "ChatConversation", required: true, index: true },
    senderId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    senderRole: { type: String, required: true, trim: true },
    senderName: { type: String, required: true, trim: true, maxlength: 100 },
    clientMessageId: { type: String, trim: true, maxlength: 100, default: undefined },
    body: { type: String, trim: true, maxlength: 2000, default: "" },
    attachment: { type: chatAttachmentSchema, default: null },
    deliveredTo: { type: [chatReceiptSchema], default: [] },
    readBy: { type: [chatReceiptSchema], default: [] },
    isReported: { type: Boolean, default: false, index: true },
    isHiddenByModeration: { type: Boolean, default: false },
    moderationReason: { type: String, trim: true, maxlength: 400, default: "" },
    moderatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null }
  },
  { timestamps: true }
);

chatMessageSchema.index({ conversationId: 1, createdAt: -1, _id: -1 });
chatMessageSchema.index(
  { conversationId: 1, clientMessageId: 1 },
  { unique: true, partialFilterExpression: { clientMessageId: { $type: "string" } } }
);
chatMessageSchema.index({ body: "text" });

export const ChatMessage = model("ChatMessage", chatMessageSchema);

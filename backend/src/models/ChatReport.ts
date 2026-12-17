import { Schema, model } from "mongoose";

export const CHAT_REPORT_REASONS = [
  "SPAM",
  "HARASSMENT",
  "FRAUD",
  "INAPPROPRIATE",
  "PRIVACY",
  "OTHER"
] as const;

export const CHAT_REPORT_STATUSES = ["PENDING", "REVIEWED", "ACTION_TAKEN", "DISMISSED"] as const;

const chatReportSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: "ChatConversation", required: true, index: true },
    messageId: { type: Schema.Types.ObjectId, ref: "ChatMessage", default: null },
    reporterId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    reporterRole: { type: String, required: true, trim: true },
    reportedUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reason: { type: String, enum: CHAT_REPORT_REASONS, required: true },
    details: { type: String, trim: true, maxlength: 600, default: "" },
    status: { type: String, enum: CHAT_REPORT_STATUSES, default: "PENDING", required: true, index: true },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    resolutionNote: { type: String, trim: true, maxlength: 400, default: "" }
  },
  { timestamps: true }
);

chatReportSchema.index({ status: 1, createdAt: -1 });
chatReportSchema.index({ conversationId: 1, reporterId: 1, messageId: 1 });

export const ChatReport = model("ChatReport", chatReportSchema);

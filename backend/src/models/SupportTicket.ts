import { Schema, model } from "mongoose";

const supportMessageSchema = new Schema({
  senderRole: { type: String, enum: ["USER", "AI_ASSISTANT", "ADMIN"], required: true },
  content: { type: String, required: true, trim: true, maxlength: 2000 },
  at: { type: Date, default: Date.now, required: true }
}, { _id: false });

const supportTicketSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  userRole: { type: String, enum: ["CUSTOMER", "RESTAURANT", "RESTAURANT_OWNER", "RIDER", "ADMIN", "SUPER_ADMIN"], required: true },
  orderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
  subject: { type: String, required: true, trim: true, minlength: 3, maxlength: 160 },
  category: { type: String, enum: ["ORDER", "PAYMENT", "REFUND", "DELIVERY", "GENERAL"], default: "GENERAL" },
  status: { type: String, enum: ["OPEN", "ESCALATED", "RESOLVED"], default: "OPEN", required: true },
  messages: { type: [supportMessageSchema], default: [] }
}, { timestamps: true });

supportTicketSchema.index({ status: 1, updatedAt: -1 });
supportTicketSchema.index({ userId: 1, updatedAt: -1 });

export const SupportTicket = model("SupportTicket", supportTicketSchema);

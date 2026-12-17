import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

export const REFUND_REQUEST_STATUS = {
  PENDING: "PENDING",
  PROCESSING: "PROCESSING",
  SUCCEEDED: "SUCCEEDED",
  FAILED: "FAILED",
  REJECTED: "REJECTED"
} as const;

const refundRequestSchema = new Schema({
  orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, immutable: true, index: true },
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true, index: true },
  amount: {
    type: Number,
    required: true,
    min: 1,
    validate: { validator: isValidCents, message: "Refund amount must be positive USD cents." },
    immutable: true
  },
  reason: { type: String, required: true, trim: true, minlength: 5, maxlength: 1000, immutable: true },
  status: { type: String, enum: Object.values(REFUND_REQUEST_STATUS), default: REFUND_REQUEST_STATUS.PENDING, required: true },
  reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  reviewedAt: { type: Date, default: null },
  reviewReason: { type: String, trim: true, maxlength: 1000 },
  providerRefundId: { type: String, trim: true, maxlength: 200, default: null },
  failureReason: { type: String, trim: true, maxlength: 500, default: null }
}, { timestamps: true });

refundRequestSchema.index(
  { orderId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: [REFUND_REQUEST_STATUS.PENDING, REFUND_REQUEST_STATUS.PROCESSING] } },
    name: "one_open_refund_request_per_order"
  }
);
refundRequestSchema.index({ status: 1, createdAt: 1 });
refundRequestSchema.index({ customerId: 1, createdAt: -1 });

export const RefundRequest = model("RefundRequest", refundRequestSchema);

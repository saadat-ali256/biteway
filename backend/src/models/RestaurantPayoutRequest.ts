import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

const payoutAccountSnapshotSchema = new Schema({
  methodType: { type: String, enum: ["BANK_IBAN", "EASYPAISA", "JAZZCASH"], required: true, immutable: true },
  accountType: { type: String, enum: ["SAVINGS", "CURRENT", "MOBILE_WALLET"], required: true, immutable: true },
  accountHolderName: { type: String, required: true, trim: true, immutable: true },
  bankName: { type: String, trim: true, default: "", immutable: true },
  maskedAccountNumber: { type: String, required: true, trim: true, immutable: true }
}, { _id: false });

const payoutHistorySchema = new Schema({
  status: { type: String, enum: ["PENDING", "APPROVED", "PROCESSING", "PAID", "REJECTED", "FAILED"], required: true, immutable: true },
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  actorRole: { type: String, enum: ["RESTAURANT_OWNER", "RESTAURANT", "SUPER_ADMIN", "SYSTEM"], required: true, immutable: true },
  at: { type: Date, required: true, immutable: true },
  reason: { type: String, trim: true, maxlength: 1000, immutable: true }
}, { _id: false });

const restaurantPayoutRequestSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, immutable: true, index: true },
  ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true, index: true },
  amountCents: { type: Number, required: true, min: 1, immutable: true, validate: { validator: isValidCents } },
  currency: { type: String, enum: ["USD"], default: "USD", required: true, immutable: true },
  status: { type: String, enum: ["PENDING", "APPROVED", "PROCESSING", "PAID", "REJECTED", "FAILED"], required: true, default: "PENDING" },
  idempotencyKey: { type: String, required: true, immutable: true, unique: true, maxlength: 120 },
  note: { type: String, trim: true, maxlength: 500, immutable: true },
  payoutAccountId: { type: Schema.Types.ObjectId, ref: "PayoutAccount", default: null },
  payoutAccountSnapshot: { type: payoutAccountSnapshotSchema, default: undefined },
  requestedAt: { type: Date, required: true, immutable: true, default: Date.now },
  reviewedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  reviewedAt: { type: Date, default: null },
  reviewReason: { type: String, trim: true, maxlength: 1000 },
  approvedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  approvedAt: { type: Date, default: null },
  processingBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  processingAt: { type: Date, default: null },
  transferMode: { type: String, enum: ["MANUAL", "PROVIDER"], default: "MANUAL" },
  payoutReference: { type: String, trim: true, maxlength: 200 },
  payoutMethod: { type: String, enum: ["BANK_IBAN", "EASYPAISA", "JAZZCASH", "BANK_TRANSFER", "CHECK", "CASH", "OTHER"] },
  failureReason: { type: String, trim: true, maxlength: 1000 },
  paidAt: { type: Date, default: null },
  history: { type: [payoutHistorySchema], required: true, default: [] }
}, { timestamps: true });

restaurantPayoutRequestSchema.index({ restaurantId: 1, status: 1, requestedAt: -1 });
restaurantPayoutRequestSchema.index({ status: 1, requestedAt: -1 });
restaurantPayoutRequestSchema.index({ restaurantId: 1, requestedAt: -1, _id: -1 });
restaurantPayoutRequestSchema.index({ requestedAt: -1, _id: -1 });

export const RestaurantPayoutRequest = model("RestaurantPayoutRequest", restaurantPayoutRequestSchema);

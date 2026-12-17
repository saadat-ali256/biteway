import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

const allocationSchema = new Schema({
  collectionEventId: { type: Schema.Types.ObjectId, ref: "PaymentHistory", required: true, immutable: true },
  orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, immutable: true },
  deliveryId: { type: Schema.Types.ObjectId, ref: "Delivery", default: null, immutable: true },
  orderReference: { type: String, required: true, immutable: true },
  collectedAmount: { type: Number, required: true, immutable: true, validate: { validator: isValidCents } },
  amount: { type: Number, required: true, immutable: true, validate: { validator: isValidCents } },
  collectedAt: { type: Date, required: true, immutable: true }
}, { _id: false });

const historySchema = new Schema({
  status: { type: String, enum: ["PENDING", "CONFIRMED", "REJECTED"], required: true, immutable: true },
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  actorRole: { type: String, enum: ["RIDER", "SUPER_ADMIN", "RESTAURANT_OWNER", "RESTAURANT"], required: true, immutable: true },
  at: { type: Date, required: true, immutable: true },
  reason: { type: String, trim: true, maxlength: 1000, immutable: true }
}, { _id: false });

const riderCashReturnSchema = new Schema({
  riderId: { type: Schema.Types.ObjectId, ref: "RiderProfile", required: true, immutable: true, index: true },
  riderUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  riderName: { type: String, required: true, immutable: true, trim: true },
  riderEmail: { type: String, required: true, immutable: true, trim: true, lowercase: true },
  amount: {
    type: Number,
    required: true,
    min: 1,
    immutable: true,
    validate: { validator: isValidCents, message: "Cash return amount must be positive USD cents." }
  },
  currency: { type: String, enum: ["USD"], default: "USD", required: true, immutable: true },
  status: { type: String, enum: ["PENDING", "CONFIRMED", "REJECTED"], required: true, default: "PENDING" },
  idempotencyKey: { type: String, required: true, immutable: true, unique: true, maxlength: 120 },
  note: { type: String, trim: true, maxlength: 200, immutable: true },
  allocations: { type: [allocationSchema], required: true, immutable: true },
  history: { type: [historySchema], required: true, default: [] },
  submittedAt: { type: Date, required: true, immutable: true },
  confirmedAt: { type: Date, default: null },
  confirmedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  rejectedAt: { type: Date, default: null },
  rejectedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  rejectionReason: { type: String, trim: true, maxlength: 1000 }
}, { timestamps: true });

riderCashReturnSchema.index({ riderId: 1, status: 1, submittedAt: -1 });
riderCashReturnSchema.index({ status: 1, submittedAt: -1 });
riderCashReturnSchema.index({ "allocations.orderReference": 1 });

export const RiderCashReturn = model("RiderCashReturn", riderCashReturnSchema);

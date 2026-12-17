import { Schema, model } from "mongoose";

const referralSchema = new Schema({
  referrerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  referredCustomerId: { type: Schema.Types.ObjectId, ref: "User", default: undefined },
  code: { type: String, required: true, uppercase: true, trim: true, maxlength: 24, immutable: true },
  status: { type: String, enum: ["PENDING", "QUALIFIED", "REWARDED", "CANCELLED"], default: "PENDING", required: true },
  firstEligibleOrderId: { type: Schema.Types.ObjectId, ref: "Order", default: null },
  rewardedAt: { type: Date, default: null },
  expiresAt: { type: Date, required: true }
}, { timestamps: true });

referralSchema.index({ code: 1 }, { unique: true, name: "referral_code_unique" });
referralSchema.index({ referrerId: 1, createdAt: -1 });
referralSchema.index(
  { referredCustomerId: 1 },
  { unique: true, partialFilterExpression: { referredCustomerId: { $type: "objectId" } }, name: "referral_one_customer" }
);

export const Referral = model("Referral", referralSchema);

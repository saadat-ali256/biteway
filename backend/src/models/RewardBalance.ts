import { Schema, model } from "mongoose";

const rewardBalanceSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true, immutable: true },
  balance: { type: Number, required: true, default: 0, min: 0, validate: { validator: Number.isSafeInteger } },
  lifetimeEarned: { type: Number, required: true, default: 0, min: 0, validate: { validator: Number.isSafeInteger } },
  lifetimeRedeemed: { type: Number, required: true, default: 0, min: 0, validate: { validator: Number.isSafeInteger } }
}, { timestamps: true });

export const RewardBalance = model("RewardBalance", rewardBalanceSchema);

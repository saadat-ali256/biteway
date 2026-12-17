import { Schema, model } from "mongoose";

const payoutAccountSchema = new Schema({
  ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  ownerRole: { type: String, enum: ["RESTAURANT_OWNER", "RIDER"], required: true, index: true },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", default: null, index: true },
  riderId: { type: Schema.Types.ObjectId, ref: "RiderProfile", default: null, index: true },
  methodType: { type: String, enum: ["BANK_IBAN", "EASYPAISA", "JAZZCASH"], required: true },
  accountType: { type: String, enum: ["SAVINGS", "CURRENT", "MOBILE_WALLET"], required: true, default: "CURRENT" },
  accountHolderName: { type: String, required: true, trim: true, maxlength: 120 },
  bankName: { type: String, trim: true, maxlength: 120, default: "" },
  accountNumberEncrypted: { type: String, required: true, select: false },
  maskedAccountNumber: { type: String, required: true, trim: true, maxlength: 40 },
  isDefault: { type: Boolean, default: false, required: true },
  isActive: { type: Boolean, default: true, required: true }
}, { timestamps: true });

payoutAccountSchema.index({ ownerUserId: 1, ownerRole: 1, isActive: 1, isDefault: -1 });

export const PayoutAccount = model("PayoutAccount", payoutAccountSchema);

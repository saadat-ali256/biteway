import { Schema, model } from "mongoose";

const marketingPreferenceSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true, immutable: true },
  promotionalEmail: { type: Boolean, default: false, required: true },
  promotionalPush: { type: Boolean, default: false, required: true },
  abandonedCartEmail: { type: Boolean, default: false, required: true },
  consentVersion: { type: String, required: true, default: "2026-12-08", immutable: true },
  consentUpdatedAt: { type: Date, default: Date.now, required: true },
  consentHistory: [{
    _id: false,
    promotionalEmail: { type: Boolean, required: true },
    promotionalPush: { type: Boolean, required: true },
    abandonedCartEmail: { type: Boolean, required: true },
    consentVersion: { type: String, required: true },
    changedAt: { type: Date, required: true }
  }]
}, { timestamps: true });

export const MarketingPreference = model("MarketingPreference", marketingPreferenceSchema);

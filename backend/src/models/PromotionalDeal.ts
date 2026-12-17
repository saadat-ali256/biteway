import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

const promotionalDealSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
  title: { type: String, required: true, trim: true, minlength: 3, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 300, default: "" },
  badgeText: { type: String, trim: true, maxlength: 40, default: "DEAL" },
  discountPercent: { type: Number, min: 0, max: 90, default: 10 },
  durationWeeks: { type: Number, min: 1, max: 52, default: 1 },
  budgetCents: { type: Number, required: true, min: 100, validate: { validator: isValidCents } },
  status: { type: String, enum: ["PENDING_PAYMENT", "ACTIVE", "PAUSED", "ENDED"], default: "PENDING_PAYMENT", required: true },
  paymentStatus: { type: String, enum: ["UNPAID", "PAID"], default: "UNPAID", required: true },
  stripeCheckoutSessionId: { type: String, trim: true, maxlength: 200, default: null },
  impressions: { type: Number, default: 0, min: 0 },
  clicks: { type: Number, default: 0, min: 0 },
  startsAt: { type: Date, default: Date.now },
  endsAt: { type: Date, default: null }
}, { timestamps: true });

promotionalDealSchema.index({ status: 1, createdAt: -1 });
promotionalDealSchema.index({ status: 1, startsAt: 1, endsAt: 1 });

export const PromotionalDeal = model("PromotionalDeal", promotionalDealSchema);

import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

const couponSchema = new Schema({
  code: { type: String, required: true, unique: true, trim: true, uppercase: true, minlength: 3, maxlength: 40 },
  title: { type: String, trim: true, minlength: 3, maxlength: 120, default: "BiteWay Offer" },
  description: { type: String, trim: true, maxlength: 200, default: "" },
  discountType: { type: String, enum: ["PERCENT", "FIXED_CENTS", "BUY_ONE_GET_ONE"], required: true },
  discountValue: { type: Number, required: true, min: 1 },
  minOrderCents: { type: Number, default: 0, min: 0, validate: { validator: isValidCents } },
  maxDiscountCents: { type: Number, default: null, min: 1 },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", default: null },
  productIds: { type: [{ type: Schema.Types.ObjectId, ref: "MenuItem" }], default: [] },
  categories: { type: [String], default: [] },
  startsAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, default: null },
  usageLimit: { type: Number, default: null, min: 1 },
  perCustomerUsageLimit: { type: Number, default: null, min: 1 },
  usedCount: { type: Number, default: 0, min: 0 },
  isProductDeal: { type: Boolean, default: false },
  reviewStatus: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"], default: "APPROVED" },
  reviewReason: { type: String, trim: true, maxlength: 200, default: "" },
  reviewedAt: { type: Date, default: null },
  isActive: { type: Boolean, default: true },
  deletedAt: { type: Date, default: null }
}, { timestamps: true });

couponSchema.index({ isActive: 1, expiresAt: 1 });
couponSchema.index({ restaurantId: 1, isActive: 1 });

export const Coupon = model("Coupon", couponSchema);

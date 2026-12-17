import { Schema, model } from "mongoose";

const couponCustomerUsageSchema = new Schema({
  couponId: { type: Schema.Types.ObjectId, ref: "Coupon", required: true },
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  usedCount: { type: Number, required: true, min: 0, default: 0 }
}, { timestamps: true });

couponCustomerUsageSchema.index({ couponId: 1, customerId: 1 }, { unique: true });

export const CouponCustomerUsage = model("CouponCustomerUsage", couponCustomerUsageSchema);

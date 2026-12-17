import { Schema, model } from "mongoose";

const reviewSchema = new Schema({
  orderId: { type: Schema.Types.ObjectId, ref: "Order", required: false, immutable: true },
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, immutable: true },
  menuItemId: { type: Schema.Types.ObjectId, ref: "MenuItem", default: null, immutable: true },
  rating: { type: Number, required: true, min: 1, max: 5 },
  comment: { type: String, trim: true, maxlength: 1000, default: "" },
  restaurantReply: { type: String, trim: true, maxlength: 1000, default: null },
  repliedAt: { type: Date, default: null },
  status: { type: String, enum: ["VISIBLE", "HIDDEN"], default: "VISIBLE", required: true }
}, { timestamps: true });

reviewSchema.index({ orderId: 1 }, { unique: true, partialFilterExpression: { orderId: { $type: "objectId" } } });
reviewSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
reviewSchema.index({ restaurantId: 1, menuItemId: 1, status: 1, createdAt: -1 });
reviewSchema.index({ customerId: 1, createdAt: -1 });

export const Review = model("Review", reviewSchema);

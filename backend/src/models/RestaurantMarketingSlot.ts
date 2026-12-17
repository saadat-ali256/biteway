import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

const marketingMediaSchema = new Schema(
  {
    fileId: { type: String, required: true },
    storagePath: { type: String, required: true, select: false },
    originalName: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 0 }
  },
  { _id: false }
);

const restaurantMarketingSlotSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 120 },
    mediaType: { type: String, enum: ["IMAGE", "VIDEO"], required: true, default: "IMAGE" },
    media: { type: marketingMediaSchema, required: true },
    durationWeeks: { type: Number, min: 1, max: 52, default: 1, required: true },
    feeCents: { type: Number, required: true, min: 100, validate: { validator: isValidCents } },
    status: {
      type: String,
      enum: ["PENDING_PAYMENT", "ACTIVE", "PAUSED", "ENDED"],
      default: "PENDING_PAYMENT",
      required: true
    },
    paymentStatus: { type: String, enum: ["UNPAID", "PAID"], default: "UNPAID", required: true },
    startsAt: { type: Date, default: Date.now },
    endsAt: { type: Date, default: null }
  },
  { timestamps: true }
);

restaurantMarketingSlotSchema.index({ status: 1, paymentStatus: 1, startsAt: 1, endsAt: 1 });

export const RestaurantMarketingSlot = model("RestaurantMarketingSlot", restaurantMarketingSlotSchema);

import { Schema, model } from "mongoose";

const pointSchema = new Schema({
  type: { type: String, enum: ["Point"], default: "Point", required: true },
  coordinates: { type: [Number], required: true, validate: { validator: (value: number[]) => value.length === 2 } }
}, { _id: false });

const customerDeliveryLocationSchema = new Schema({
  orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, unique: true, immutable: true },
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  location: { type: pointSchema, required: true, select: false },
  consentedAt: { type: Date, required: true, immutable: true },
  expiresAt: { type: Date, required: true }
}, { timestamps: true });

customerDeliveryLocationSchema.index({ location: "2dsphere" });
customerDeliveryLocationSchema.index({ customerId: 1, updatedAt: -1 });
customerDeliveryLocationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const CustomerDeliveryLocation = model("CustomerDeliveryLocation", customerDeliveryLocationSchema);

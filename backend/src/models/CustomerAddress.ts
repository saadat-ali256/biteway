import { Schema, model } from "mongoose";

const customerAddressSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  label: { type: String, enum: ["HOME", "WORK", "CUSTOM"], default: "HOME", required: true, trim: true },
  customLabel: { type: String, trim: true, maxlength: 30 },
  recipientName: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  phone: { type: String, required: true, trim: true, minlength: 7, maxlength: 25 },
  country: { type: String, trim: true, minlength: 2, maxlength: 80 },
  city: { type: String, trim: true, minlength: 2, maxlength: 80 },
  area: { type: String, trim: true, maxlength: 100 },
  streetAddress: { type: String, required: true, trim: true, minlength: 3, maxlength: 300 },
  building: { type: String, trim: true, maxlength: 100 },
  apartment: { type: String, trim: true, maxlength: 100 },
  postalCode: { type: String, trim: true, maxlength: 20 },
  deliveryInstructions: { type: String, trim: true, maxlength: 500 },
  isDefault: { type: Boolean, default: false, required: true }
}, { timestamps: true });

customerAddressSchema.index(
  { customerId: 1, isDefault: 1 },
  { unique: true, partialFilterExpression: { isDefault: true }, name: "one_default_address_per_customer" }
);
customerAddressSchema.index({ customerId: 1, createdAt: -1 });

export const CustomerAddress = model("CustomerAddress", customerAddressSchema);

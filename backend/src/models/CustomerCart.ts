import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

const cartSelectionSchema = new Schema({
  groupId: { type: Schema.Types.ObjectId, ref: "CustomizationGroup", required: true },
  groupName: { type: String, required: true, trim: true, maxlength: 80 },
  categoryType: { type: String, trim: true, maxlength: 40, default: "CUSTOM" },
  optionId: { type: Schema.Types.ObjectId, required: true },
  optionName: { type: String, required: true, trim: true, maxlength: 80 },
  priceCents: {
    type: Number,
    required: true,
    min: 0,
    validate: { validator: isValidCents }
  }
}, { _id: false });

const customerCartSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", default: null },
  items: [{
    _id: false,
    lineId: { type: String, trim: true, maxlength: 80 },
    menuItemId: { type: Schema.Types.ObjectId, ref: "MenuItem", required: true },
    quantity: { type: Number, required: true, min: 1, max: 100 },
    specialInstructions: { type: String, trim: true, maxlength: 300, default: "" },
    configHash: { type: String, trim: true, maxlength: 128 },
    quotedUnitPriceCents: { type: Number, min: 0, validate: { validator: isValidCents } },
    selections: { type: [cartSelectionSchema], default: [] }
  }]
}, { timestamps: true });

export const CustomerCart = model("CustomerCart", customerCartSchema);

import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

export const CUSTOMIZATION_CATEGORY_TYPES = [
  "SIZE_VARIANT",
  "TOPPING",
  "SAUCE",
  "EXTRA_INGREDIENT",
  "INGREDIENT_REMOVAL",
  "PREPARATION",
  "SPICE_LEVEL",
  "DRINK",
  "SIDE_ITEM",
  "CUSTOM"
] as const;

export type CustomizationCategoryType = (typeof CUSTOMIZATION_CATEGORY_TYPES)[number];

export const CUSTOMIZATION_SELECTION_TYPES = ["SINGLE", "MULTI"] as const;
export type CustomizationSelectionType = (typeof CUSTOMIZATION_SELECTION_TYPES)[number];

const customizationOptionSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, trim: true, maxlength: 200, default: "" },
  priceCents: {
    type: Number,
    required: true,
    min: 0,
    validate: { validator: isValidCents, message: "Option price must be a non-negative safe integer in cents." }
  },
  isDefault: { type: Boolean, default: false },
  isAvailable: { type: Boolean, default: true },
  isActive: { type: Boolean, default: true },
  adminDisabled: { type: Boolean, default: false },
  adminDisabledReason: { type: String, trim: true, maxlength: 300, default: null },
  adminDisabledAt: { type: Date, default: null },
  displayOrder: { type: Number, default: 0, min: 0 }
}, { _id: true });

const pricingHistoryEntrySchema = new Schema({
  actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  actorRole: { type: String, enum: ["RESTAURANT_OWNER", "RESTAURANT", "SUPER_ADMIN", "ADMIN"], required: true },
  action: { type: String, required: true, trim: true, maxlength: 60 },
  summary: { type: String, required: true, trim: true, maxlength: 400 },
  priceChanges: [{
    _id: false,
    optionName: { type: String, required: true, trim: true, maxlength: 80 },
    previousPriceCents: { type: Number, default: null },
    newPriceCents: { type: Number, default: null }
  }],
  at: { type: Date, required: true, default: Date.now }
}, { _id: false });

const customizationGroupSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
  name: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
  description: { type: String, trim: true, maxlength: 300, default: "" },
  categoryType: { type: String, enum: CUSTOMIZATION_CATEGORY_TYPES, default: "CUSTOM", required: true },
  selectionType: { type: String, enum: CUSTOMIZATION_SELECTION_TYPES, default: "MULTI", required: true },
  isRequired: { type: Boolean, default: false },
  minSelections: { type: Number, default: 0, min: 0, max: 50 },
  maxSelections: { type: Number, default: 1, min: 1, max: 50 },
  displayOrder: { type: Number, default: 0, min: 0 },
  isActive: { type: Boolean, default: true },
  adminDisabled: { type: Boolean, default: false },
  adminDisabledReason: { type: String, trim: true, maxlength: 300, default: null },
  adminDisabledBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  adminDisabledAt: { type: Date, default: null },
  options: { type: [customizationOptionSchema], default: [] },
  pricingHistory: { type: [pricingHistoryEntrySchema], default: [] }
}, { timestamps: true });

customizationGroupSchema.index({ restaurantId: 1, displayOrder: 1, _id: 1 });
customizationGroupSchema.index({ restaurantId: 1, isActive: 1, adminDisabled: 1 });
customizationGroupSchema.index({ _id: 1, restaurantId: 1 });

export const CustomizationGroup = model("CustomizationGroup", customizationGroupSchema);

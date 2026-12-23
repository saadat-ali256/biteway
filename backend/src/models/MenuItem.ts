import { Schema, model } from "mongoose";
import { isValidCents } from "../utils/money";

const menuItemSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
  name: { type: String, required: true },
  description: String,
  category: { type: String, trim: true },
  importKey: { type: String, trim: true, sparse: true, unique: true },
  isSuggested: { type: Boolean, default: false },
  isEstimated: { type: Boolean, default: false },
  sourceType: { type: String, enum: ["OFFICIAL", "THIRD_PARTY", "AI_SUGGESTED", "UNVERIFIED"], default: "UNVERIFIED" },
  approvalStatus: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"] },
  catalogPreviewEnabled: { type: Boolean, default: false },
  sourceUrl: { type: String, trim: true },
  verificationDate: { type: Date },
  verificationStatus: { type: String, enum: ["UNVERIFIED", "PENDING", "VERIFIED", "REJECTED"], default: "UNVERIFIED" },
  priceStatus: { type: String, enum: ["VERIFIED", "ESTIMATED", "MISSING"] },
  estimatedPriceCents: { type: Number, min: 0, validate: { validator: isValidCents } },
  priceSource: { type: String, trim: true, maxlength: 1000 },
  priceApprovalStatus: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"] },
  imageSourceUrl: { type: String, trim: true },
  imageSourceType: { type: String, enum: ["OFFICIAL", "LICENSED", "AI_GENERATED", "UNAVAILABLE"], default: "UNAVAILABLE" },
  imageLicense: { type: String, trim: true, maxlength: 1000 },
  imageAltText: { type: String, trim: true, maxlength: 300 },
  price: {
    type: Number,
    required: true,
    min: 0,
    validate: { validator: isValidCents, message: "Price must be stored as non-negative USD cents." }
  },
  isAvailable: { type: Boolean, default: true },
  stockQuantity: { type: Number, default: null, min: 0 },
  lowStockThreshold: { type: Number, default: 5, min: 0 },
  ingredients: { type: [String], default: [] },
  allergens: { type: [String], default: [] },
  cuisineTags: { type: [String], default: [] },
  dietaryTags: { type: [String], default: [] },
  spiceLevel: { type: String, enum: ["NONE", "MILD", "MEDIUM", "HOT"], default: "NONE" },
  isDeal: { type: Boolean, default: false },
  discountPercent: { type: Number, default: 0, min: 0, max: 90 },
  addons: {
    type: [{
      _id: false,
      name: { type: String, required: true, trim: true, maxlength: 80 },
      priceCents: {
        type: Number,
        required: true,
        min: 0,
        validate: { validator: isValidCents, message: "Add-on price must be non-negative USD cents." }
      }
    }],
    default: []
  },
  customizationGroupIds: {
    type: [{ type: Schema.Types.ObjectId, ref: "CustomizationGroup" }],
    default: []
  },
  image: {
    type: new Schema({
      imageId: { type: String, required: true },
      storagePath: { type: String, required: true, select: false },
      originalName: { type: String, required: true },
      mimeType: { type: String, required: true },
      size: { type: Number, required: true, min: 0 },
      uploadedAt: { type: Date, required: true }
    }, { _id: false }),
    default: undefined
  }
}, { timestamps: true });

menuItemSchema.index({ restaurantId: 1, category: 1, isAvailable: 1 });
menuItemSchema.index({ customizationGroupIds: 1 });
menuItemSchema.index({ isDeal: 1, isAvailable: 1 });
menuItemSchema.index({ isAvailable: 1, price: 1, category: 1 });
menuItemSchema.index(
  { name: "text", description: "text", category: "text", ingredients: "text", cuisineTags: "text" },
  { name: "menu_item_search_text" }
);

export const MenuItem = model("MenuItem", menuItemSchema);

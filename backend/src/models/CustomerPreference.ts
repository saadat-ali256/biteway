import { Schema, model } from "mongoose";

const recentlyViewedItemSchema = new Schema(
  {
    itemType: { type: String, enum: ["RESTAURANT", "MENU_ITEM"], required: true },
    itemId: { type: Schema.Types.ObjectId, required: true },
    viewedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const customerPreferenceSchema = new Schema(
  {
    customerId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true, index: true },
    favoriteRestaurantIds: { type: [{ type: Schema.Types.ObjectId, ref: "Restaurant" }], default: [] },
    favoriteMenuItemIds: { type: [{ type: Schema.Types.ObjectId, ref: "MenuItem" }], default: [] },
    recentlyViewed: { type: [recentlyViewedItemSchema], default: [] },
    dietaryPreferences: { type: [String], default: [] },
    preferredCuisines: { type: [String], default: [] },
    preferredMaxBudgetCents: { type: Number, default: null, min: 100, max: 500_000 },
    privacySettings: {
      trackRecentlyViewed: { type: Boolean, default: true },
      allowPersonalizedRecommendations: { type: Boolean, default: true }
    }
  },
  { timestamps: true }
);

export const CustomerPreference = model("CustomerPreference", customerPreferenceSchema);

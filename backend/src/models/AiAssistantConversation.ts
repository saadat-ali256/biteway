import { Schema, model } from "mongoose";

const recommendedDishSnapshotSchema = new Schema(
  {
    id: { type: String, required: true },
    restaurantId: { type: String, required: true },
    restaurantName: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String, default: null },
    category: { type: String, default: null },
    priceCents: { type: Number, required: true, min: 0 },
    isAvailable: { type: Boolean, required: true },
    spiceLevel: { type: String, default: null },
    dietaryTags: { type: [String], default: [] },
    averageRating: { type: Number, default: null },
    reviewCount: { type: Number, default: 0 }
  },
  { _id: false }
);

const recommendedRestaurantSnapshotSchema = new Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    cuisineCategory: { type: String, default: null },
    address: { type: String, required: true },
    operatingHours: { type: String, default: null },
    isAvailable: { type: Boolean, required: true },
    averageRating: { type: Number, default: null },
    reviewCount: { type: Number, default: 0 }
  },
  { _id: false }
);

const assistantMessageSchema = new Schema(
  {
    role: { type: String, enum: ["user", "assistant"], required: true },
    text: { type: String, required: true, maxlength: 4000 },
    language: { type: String, enum: ["english", "roman_urdu", "urdu"], default: "english" },
    recommendedDishes: { type: [recommendedDishSnapshotSchema], default: [] },
    recommendedRestaurants: { type: [recommendedRestaurantSnapshotSchema], default: [] },
    followUps: { type: [String], default: [] },
    fallbackUsed: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now }
  },
  { _id: true }
);

const aiAssistantConversationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 100, default: "Food Assistant Chat" },
    language: { type: String, enum: ["english", "roman_urdu", "urdu"], default: "english" },
    preferences: {
      maxBudgetCents: { type: Number, default: null },
      cuisine: { type: String, trim: true, maxlength: 60, default: "" },
      dietary: { type: String, trim: true, maxlength: 40, default: "" },
      spiceLevel: { type: String, enum: ["MILD", "MEDIUM", "HOT", null], default: null }
    },
    messages: { type: [assistantMessageSchema], default: [] }
  },
  { timestamps: true }
);

aiAssistantConversationSchema.index({ userId: 1, updatedAt: -1 });

export const AiAssistantConversation = model("AiAssistantConversation", aiAssistantConversationSchema);

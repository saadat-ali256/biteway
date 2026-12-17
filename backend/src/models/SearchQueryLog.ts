import { Schema, model } from "mongoose";

const searchQueryLogSchema = new Schema(
  {
    normalizedQuery: { type: String, required: true, trim: true, lowercase: true, maxlength: 160, index: true },
    displayQuery: { type: String, required: true, trim: true, maxlength: 160 },
    detectedLanguage: {
      type: String,
      enum: ["english", "roman_urdu", "urdu"],
      default: "english",
      required: true
    },
    scope: { type: String, default: "all", trim: true, maxlength: 40 },
    userId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
    hitCount: { type: Number, default: 1, min: 1 },
    lastResultCount: { type: Number, default: 0, min: 0 },
    lastSearchedAt: { type: Date, default: Date.now, index: true }
  },
  { timestamps: true }
);

searchQueryLogSchema.index({ userId: 1, normalizedQuery: 1 }, { unique: true, partialFilterExpression: { userId: { $type: "objectId" } } });
searchQueryLogSchema.index({ userId: 1, lastSearchedAt: -1 });
searchQueryLogSchema.index({ normalizedQuery: 1, userId: 1 });
searchQueryLogSchema.index({ lastResultCount: 1, hitCount: -1, lastSearchedAt: -1 });

export const SearchQueryLog = model("SearchQueryLog", searchQueryLogSchema);

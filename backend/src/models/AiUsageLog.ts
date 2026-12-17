import { Schema, model } from "mongoose";

export const AI_USAGE_FEATURES = [
  "SMART_SEARCH",
  "IMAGE_SEARCH",
  "FOOD_ASSISTANT",
  "SUPPORT_ASSISTANT",
  "OWNER_ASSISTANT",
  "RIDER_ASSISTANT",
  "HEALTH_CHECK"
] as const;

export type AiUsageFeature = typeof AI_USAGE_FEATURES[number];

export const AI_USAGE_STATUSES = [
  "SUCCESS",
  "CACHED",
  "FALLBACK",
  "RATE_LIMITED",
  "DISABLED",
  "ERROR"
] as const;

export type AiUsageStatus = typeof AI_USAGE_STATUSES[number];

const aiUsageLogSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true },
  clientIpHash: { type: String, trim: true, maxlength: 64, default: null, index: true },
  feature: { type: String, enum: AI_USAGE_FEATURES, required: true, index: true },
  provider: { type: String, trim: true, maxlength: 32, default: "gemini", required: true },
  model: { type: String, trim: true, maxlength: 80, required: true },
  status: { type: String, enum: AI_USAGE_STATUSES, required: true, index: true },
  cached: { type: Boolean, default: false, required: true },
  latencyMs: { type: Number, default: 0, min: 0 },
  promptTokens: { type: Number, default: 0, min: 0 },
  outputTokens: { type: Number, default: 0, min: 0 },
  errorCode: { type: String, trim: true, maxlength: 80, default: null },
  createdAt: { type: Date, default: Date.now, required: true, index: true }
}, { timestamps: false });

aiUsageLogSchema.index({ userId: 1, createdAt: -1 });
aiUsageLogSchema.index({ feature: 1, status: 1, createdAt: -1 });

export const AiUsageLog = model("AiUsageLog", aiUsageLogSchema);

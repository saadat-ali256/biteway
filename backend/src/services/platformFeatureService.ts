import { AdminAuditLog } from "../models/AdminAuditLog";
import { AiUsageLog } from "../models/AiUsageLog";
import { SiteSettings } from "../models/SiteSettings";
import { resolveAiConfig } from "../config/env";
import { RiderError } from "../utils/riderErrors";

const SETTINGS_KEY = "homepage";

export interface PlatformFeatureFlags {
  globalSearchEnabled: boolean;
  aiSearchEnabled: boolean;
  aiImageSearchEnabled: boolean;
  aiFoodAssistantEnabled: boolean;
  aiOwnerAssistantEnabled: boolean;
  aiRiderAssistantEnabled: boolean;
  liveChatEnabled: boolean;
  rewardsEnabled: boolean;
}

export interface AiRuntimeConfig {
  enabled: boolean;
  dailyRequestLimitPerUser: number;
  hourlyRequestLimitPerUser: number;
  cacheTtlSeconds: number;
  requestTimeoutMs: number;
}

export const DEFAULT_FEATURE_FLAGS: PlatformFeatureFlags = {
  globalSearchEnabled: true,
  aiSearchEnabled: true,
  aiImageSearchEnabled: true,
  aiFoodAssistantEnabled: true,
  aiOwnerAssistantEnabled: true,
  aiRiderAssistantEnabled: true,
  liveChatEnabled: true,
  rewardsEnabled: true
};

export const DEFAULT_AI_RUNTIME_CONFIG: AiRuntimeConfig = {
  enabled: true,
  dailyRequestLimitPerUser: 50,
  hourlyRequestLimitPerUser: 20,
  cacheTtlSeconds: 300,
  requestTimeoutMs: 12000
};

export async function getPlatformFeatureFlags(): Promise<PlatformFeatureFlags> {
  const doc = await SiteSettings.findOne({ key: SETTINGS_KEY }).select("featureFlags").lean();
  const f = (doc as any)?.featureFlags;
  return {
    globalSearchEnabled: f?.globalSearchEnabled !== false,
    aiSearchEnabled: f?.aiSearchEnabled !== false,
    aiImageSearchEnabled: f?.aiImageSearchEnabled !== false,
    aiFoodAssistantEnabled: f?.aiFoodAssistantEnabled !== false,
    aiOwnerAssistantEnabled: f?.aiOwnerAssistantEnabled !== false,
    aiRiderAssistantEnabled: f?.aiRiderAssistantEnabled !== false,
    liveChatEnabled: f?.liveChatEnabled !== false,
    rewardsEnabled: f?.rewardsEnabled !== false
  };
}

export async function getAiRuntimeConfig(): Promise<AiRuntimeConfig> {
  const doc = await SiteSettings.findOne({ key: SETTINGS_KEY }).select("aiRuntimeConfig").lean();
  const c = (doc as any)?.aiRuntimeConfig;
  return {
    enabled: c?.enabled !== false,
    dailyRequestLimitPerUser: Number.isSafeInteger(c?.dailyRequestLimitPerUser) ? c.dailyRequestLimitPerUser : DEFAULT_AI_RUNTIME_CONFIG.dailyRequestLimitPerUser,
    hourlyRequestLimitPerUser: Number.isSafeInteger(c?.hourlyRequestLimitPerUser) ? c.hourlyRequestLimitPerUser : DEFAULT_AI_RUNTIME_CONFIG.hourlyRequestLimitPerUser,
    cacheTtlSeconds: Number.isSafeInteger(c?.cacheTtlSeconds) ? c.cacheTtlSeconds : DEFAULT_AI_RUNTIME_CONFIG.cacheTtlSeconds,
    requestTimeoutMs: Number.isSafeInteger(c?.requestTimeoutMs) ? c.requestTimeoutMs : DEFAULT_AI_RUNTIME_CONFIG.requestTimeoutMs
  };
}

export async function getPublicPlatformFeatures() {
  const [flags, aiRuntime] = await Promise.all([getPlatformFeatureFlags(), getAiRuntimeConfig()]);
  const envAi = resolveAiConfig();
  return {
    features: flags,
    ai: {
      enabled: envAi.enabled && aiRuntime.enabled && envAi.hasApiKey,
      configured: envAi.hasApiKey,
      provider: envAi.provider,
      model: envAi.model
    }
  };
}

export async function getAdminInfrastructureOverview() {
  const [flags, aiRuntime] = await Promise.all([getPlatformFeatureFlags(), getAiRuntimeConfig()]);
  const envAi = resolveAiConfig();
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [total24h, success24h, cached24h, fallback24h, error24h, rateLimited24h, recentErrors, recentRequests, tokenAgg] = await Promise.all([
    AiUsageLog.countDocuments({ createdAt: { $gte: since24h } }),
    AiUsageLog.countDocuments({ createdAt: { $gte: since24h }, status: "SUCCESS" }),
    AiUsageLog.countDocuments({ createdAt: { $gte: since24h }, status: "CACHED" }),
    AiUsageLog.countDocuments({ createdAt: { $gte: since24h }, status: "FALLBACK" }),
    AiUsageLog.countDocuments({ createdAt: { $gte: since24h }, status: "ERROR" }),
    AiUsageLog.countDocuments({ createdAt: { $gte: since24h }, status: "RATE_LIMITED" }),
    AiUsageLog.find({ status: { $in: ["ERROR", "FALLBACK"] } })
      .sort({ createdAt: -1 })
      .limit(20)
      .select("feature model status errorCode latencyMs createdAt")
      .lean(),
    AiUsageLog.find()
      .sort({ createdAt: -1 })
      .limit(25)
      .select("feature model status cached latencyMs promptTokens outputTokens errorCode createdAt")
      .lean(),
    AiUsageLog.aggregate([
      { $match: { createdAt: { $gte: since24h } } },
      { $group: { _id: null, promptTokens: { $sum: "$promptTokens" }, outputTokens: { $sum: "$outputTokens" } } }
    ])
  ]);

  return {
    featureFlags: flags,
    aiRuntimeConfig: aiRuntime,
    envStatus: {
      provider: envAi.provider,
      model: envAi.model,
      envEnabled: envAi.enabled,
      apiKeyConfigured: envAi.hasApiKey
    },
    usage24h: {
      total: total24h,
      success: success24h,
      cached: cached24h,
      fallback: fallback24h,
      error: error24h,
      rateLimited: rateLimited24h,
      promptTokens: tokenAgg[0]?.promptTokens ?? 0,
      outputTokens: tokenAgg[0]?.outputTokens ?? 0
    },
    recentIssues: recentErrors.map((e) => ({
      id: e._id.toString(),
      feature: e.feature,
      model: e.model,
      status: e.status,
      errorCode: e.errorCode ?? null,
      latencyMs: e.latencyMs,
      createdAt: e.createdAt
    })),
    recentRequests: recentRequests.map((r) => ({
      id: r._id.toString(),
      feature: r.feature,
      model: r.model,
      status: r.status,
      cached: Boolean(r.cached),
      latencyMs: r.latencyMs,
      promptTokens: r.promptTokens ?? 0,
      outputTokens: r.outputTokens ?? 0,
      errorCode: r.errorCode ?? null,
      createdAt: r.createdAt
    }))
  };
}

export async function updateAdminInfrastructureConfig(
  administratorId: string,
  input: unknown
) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const currentFlags = await getPlatformFeatureFlags();
  const currentAi = await getAiRuntimeConfig();

  const nextFlags: PlatformFeatureFlags = { ...currentFlags };
  if (typeof body.featureFlags === "object" && body.featureFlags !== null) {
    const f = body.featureFlags as Record<string, unknown>;
    for (const key of Object.keys(DEFAULT_FEATURE_FLAGS) as Array<keyof PlatformFeatureFlags>) {
      if (typeof f[key] === "boolean") nextFlags[key] = f[key] as boolean;
    }
  }

  const nextAi: AiRuntimeConfig = { ...currentAi };
  if (typeof body.aiRuntimeConfig === "object" && body.aiRuntimeConfig !== null) {
    const c = body.aiRuntimeConfig as Record<string, unknown>;
    if (typeof c.enabled === "boolean") nextAi.enabled = c.enabled;
    if (typeof c.dailyRequestLimitPerUser === "number" && Number.isSafeInteger(c.dailyRequestLimitPerUser)) {
      if (c.dailyRequestLimitPerUser < 1 || c.dailyRequestLimitPerUser > 1000) {
        throw new RiderError(400, "VALIDATION_ERROR", "dailyRequestLimitPerUser must be 1–1000.", ["dailyRequestLimitPerUser"]);
      }
      nextAi.dailyRequestLimitPerUser = c.dailyRequestLimitPerUser;
    }
    if (typeof c.hourlyRequestLimitPerUser === "number" && Number.isSafeInteger(c.hourlyRequestLimitPerUser)) {
      if (c.hourlyRequestLimitPerUser < 1 || c.hourlyRequestLimitPerUser > 300) {
        throw new RiderError(400, "VALIDATION_ERROR", "hourlyRequestLimitPerUser must be 1–300.", ["hourlyRequestLimitPerUser"]);
      }
      nextAi.hourlyRequestLimitPerUser = c.hourlyRequestLimitPerUser;
    }
    if (typeof c.cacheTtlSeconds === "number" && Number.isSafeInteger(c.cacheTtlSeconds)) {
      if (c.cacheTtlSeconds < 0 || c.cacheTtlSeconds > 86400) {
        throw new RiderError(400, "VALIDATION_ERROR", "cacheTtlSeconds must be 0–86400.", ["cacheTtlSeconds"]);
      }
      nextAi.cacheTtlSeconds = c.cacheTtlSeconds;
    }
    if (typeof c.requestTimeoutMs === "number" && Number.isSafeInteger(c.requestTimeoutMs)) {
      if (c.requestTimeoutMs < 2000 || c.requestTimeoutMs > 30000) {
        throw new RiderError(400, "VALIDATION_ERROR", "requestTimeoutMs must be 2000–30000.", ["requestTimeoutMs"]);
      }
      nextAi.requestTimeoutMs = c.requestTimeoutMs;
    }
  }

  await SiteSettings.findOneAndUpdate(
    { key: SETTINGS_KEY },
    { $set: { featureFlags: nextFlags, aiRuntimeConfig: nextAi } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  );

  await AdminAuditLog.create({
    administratorId,
    action: "INFRASTRUCTURE_UPDATE",
    entityType: "SITE_SETTINGS",
    entityId: "platform-infrastructure-config",
    at: new Date(),
    reason: "Updated platform feature flags and AI runtime configuration",
    metadata: { featureFlags: nextFlags, aiRuntimeConfig: nextAi }
  });

  return { featureFlags: nextFlags, aiRuntimeConfig: nextAi };
}

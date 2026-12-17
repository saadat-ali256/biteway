import { createHash } from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import mongoose from "mongoose";
import { resolveAiConfig } from "../config/env";
import { AiUsageLog, type AiUsageFeature, type AiUsageStatus } from "../models/AiUsageLog";
import { getAiRuntimeConfig, getPlatformFeatureFlags, type PlatformFeatureFlags } from "./platformFeatureService";
import { logger } from "../utils/logger";

export interface AiServiceResult<T> {
  ok: boolean;
  data: T | null;
  cached: boolean;
  fallbackUsed: boolean;
  reason?: string;
  model: string;
}

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

const MAX_CACHE_ENTRIES = 500;
const responseCache = new Map<string, CacheEntry>();

export function clearAiResponseCache(): void {
  responseCache.clear();
}

function hashValue(raw: string): string {
  return createHash("sha256").update(raw).digest("hex").slice(0, 24);
}

export function scrubSensitiveDataFromPrompt(input: string): string {
  return input
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[REDACTED_EMAIL]")
    .replace(/\b(?:\+?\d[\d\s\-()]{7,18}\d)\b/g, "[REDACTED_PHONE]")
    .replace(/\b(?:\d[ -]*){12,18}\d\b/g, "[REDACTED_PAYMENT_ID]")
    .replace(/\b\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4}\b/g, "[REDACTED_CARD]")
    .replace(/\bBearer\s+[A-Za-z0-9._~-]+\b/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_TOKEN]")
    .replace(/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+\b/gi, "[REDACTED_PAYMENT_KEY]")
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, "[REDACTED_URI]")
    .replace(/\b\d{5}-\d{7}-\d\b/g, "[REDACTED_ID]")
    .replace(/\b(?:name|full name|customer|recipient|account(?: id)?|address)\s*[:=]\s*[^\n,;.]{2,80}/gi, "[REDACTED_PERSONAL_DATA]")
    .replace(/\b(?:street|road|avenue|sector|block|apartment|house|building)\b[^\n]{0,120}/gi, "[REDACTED_ADDRESS]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[REDACTED_IP]")
    .slice(0, 12_000);
}

function getCachedValue<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCachedValue(key: string, value: unknown, ttlSeconds: number): void {
  if (ttlSeconds <= 0) return;
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = responseCache.keys().next();
    if (!firstKey.done) responseCache.delete(firstKey.value);
  }
  responseCache.set(key, {
    expiresAt: Date.now() + ttlSeconds * 1000,
    value
  });
}

function featureFlagForUsageFeature(feature: AiUsageFeature, flags: PlatformFeatureFlags): boolean {
  switch (feature) {
    case "SMART_SEARCH":
      return flags.aiSearchEnabled;
    case "IMAGE_SEARCH":
      return flags.aiImageSearchEnabled;
    case "FOOD_ASSISTANT":
    case "SUPPORT_ASSISTANT":
      return flags.aiFoodAssistantEnabled;
    case "OWNER_ASSISTANT":
      return flags.aiOwnerAssistantEnabled;
    case "RIDER_ASSISTANT":
      return flags.aiRiderAssistantEnabled;
    case "HEALTH_CHECK":
      return true;
  }
}

async function logUsage(entry: {
  userId?: string | null;
  clientIp?: string | null;
  feature: AiUsageFeature;
  provider: string;
  model: string;
  status: AiUsageStatus;
  cached?: boolean;
  latencyMs?: number;
  promptTokens?: number;
  outputTokens?: number;
  errorCode?: string | null;
}): Promise<void> {
  if (mongoose.connection.readyState !== 1) return;
  try {
    await AiUsageLog.create({
      userId: entry.userId && mongoose.Types.ObjectId.isValid(entry.userId)
        ? new mongoose.Types.ObjectId(entry.userId)
        : null,
      clientIpHash: entry.clientIp ? hashValue(entry.clientIp) : null,
      feature: entry.feature,
      provider: entry.provider,
      model: entry.model,
      status: entry.status,
      cached: Boolean(entry.cached),
      latencyMs: Math.max(0, Math.round(entry.latencyMs ?? 0)),
      promptTokens: Math.max(0, Math.round(entry.promptTokens ?? 0)),
      outputTokens: Math.max(0, Math.round(entry.outputTokens ?? 0)),
      errorCode: entry.errorCode ?? null,
      createdAt: new Date()
    });
  } catch {
    // Usage logging must never break user flows
  }
}

async function checkAiQuota(
  userId: string | null | undefined,
  clientIp: string | null | undefined,
  hourlyLimit: number,
  dailyLimit: number
): Promise<boolean> {
  if (mongoose.connection.readyState !== 1) return true;
  const now = Date.now();
  const oneHourAgo = new Date(now - 60 * 60 * 1000);
  const oneDayAgo = new Date(now - 24 * 60 * 60 * 1000);

  const actorFilter = userId && mongoose.Types.ObjectId.isValid(userId)
    ? { userId: new mongoose.Types.ObjectId(userId) }
    : clientIp
      ? { clientIpHash: hashValue(clientIp) }
      : null;

  if (!actorFilter) return true;

  const [hourlyCount, dailyCount] = await Promise.all([
    AiUsageLog.countDocuments({ ...actorFilter, status: "SUCCESS", createdAt: { $gte: oneHourAgo } }),
    AiUsageLog.countDocuments({ ...actorFilter, status: "SUCCESS", createdAt: { $gte: oneDayAgo } })
  ]);

  return hourlyCount < hourlyLimit && dailyCount < dailyLimit;
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function isRetryableError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = "status" in err ? Number((err as { status?: unknown }).status) : 0;
  if (status >= 500 && status < 600) return true;
  const msg = "message" in err && typeof (err as { message?: unknown }).message === "string"
    ? (err as { message: string }).message.toLowerCase()
    : "";
  return msg.includes("timeout") || msg.includes("econnreset") || msg.includes("temporarily unavailable");
}

function classifyErrorCode(err: unknown): string {
  if (err && typeof err === "object" && "status" in err) {
    const status = Number((err as { status?: unknown }).status);
    if (status === 429) return "QUOTA_EXCEEDED";
    if (status === 401 || status === 403) return "INVALID_API_KEY";
    if (status === 404) return "MODEL_UNAVAILABLE";
    if (status >= 500) return "PROVIDER_UNAVAILABLE";
  }
  if (err instanceof Error && err.message.toLowerCase().includes("timeout")) return "TIMEOUT";
  return "AI_REQUEST_FAILED";
}

export interface GeminiClientAdapter {
  generateContent(params: {
    model: string;
    systemInstruction?: string;
    parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
    jsonMode?: boolean;
  }): Promise<{ text: string; promptTokens?: number; outputTokens?: number }>;
}

let customClientOverride: GeminiClientAdapter | null = null;

export function setGeminiClientOverride(adapter: GeminiClientAdapter | null): void {
  customClientOverride = adapter;
}

function createSdkAdapter(apiKey: string): GeminiClientAdapter {
  const ai = new GoogleGenAI({ apiKey });
  return {
    async generateContent(params) {
      const response = await ai.models.generateContent({
        model: params.model,
        contents: [{ role: "user", parts: params.parts }],
        config: {
          ...(params.systemInstruction ? { systemInstruction: params.systemInstruction } : {}),
          ...(params.jsonMode ? { responseMimeType: "application/json" } : {}),
          temperature: 0.2,
          maxOutputTokens: 1024
        }
      });
      return {
        text: response.text ?? "",
        promptTokens: response.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0
      };
    }
  };
}

async function runWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("AI request timeout")), timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface GenerateAiOptions<T> {
  feature: AiUsageFeature;
  systemInstruction?: string;
  prompt: string;
  image?: { mimeType: "image/jpeg" | "image/png" | "image/webp"; buffer: Buffer };
  cacheKey?: string;
  userId?: string | null;
  clientIp?: string | null;
  validator: (parsed: unknown) => T | null;
}

export async function generateValidatedAiJson<T>(
  options: GenerateAiOptions<T>
): Promise<AiServiceResult<T>> {
  const envCfg = resolveAiConfig();
  const [flags, runtimeCfg] = await Promise.all([
    mongoose.connection.readyState === 1 ? getPlatformFeatureFlags() : Promise.resolve({
      globalSearchEnabled: true,
      aiSearchEnabled: true,
      aiImageSearchEnabled: true,
      aiFoodAssistantEnabled: true,
      aiOwnerAssistantEnabled: true,
      aiRiderAssistantEnabled: true,
      liveChatEnabled: true,
      rewardsEnabled: true
    }),
    mongoose.connection.readyState === 1 ? getAiRuntimeConfig() : Promise.resolve({
      enabled: true,
      dailyRequestLimitPerUser: 50,
      hourlyRequestLimitPerUser: 20,
      cacheTtlSeconds: 300,
      requestTimeoutMs: 12000
    })
  ]);

  if (!envCfg.enabled || !runtimeCfg.enabled || envCfg.provider !== "gemini" || !featureFlagForUsageFeature(options.feature, flags)) {
    await logUsage({
      userId: options.userId,
      clientIp: options.clientIp,
      feature: options.feature,
      provider: envCfg.provider,
      model: envCfg.model,
      status: "DISABLED"
    });
    return { ok: false, data: null, cached: false, fallbackUsed: true, reason: "AI feature is currently disabled.", model: envCfg.model };
  }

  if (!customClientOverride && !envCfg.hasApiKey) {
    await logUsage({
      userId: options.userId,
      clientIp: options.clientIp,
      feature: options.feature,
      provider: envCfg.provider,
      model: envCfg.model,
      status: "FALLBACK",
      errorCode: "API_KEY_MISSING"
    });
    return { ok: false, data: null, cached: false, fallbackUsed: true, reason: "AI provider key is not configured.", model: envCfg.model };
  }

  if (options.cacheKey && !options.image) {
    const cached = getCachedValue<T>(`${options.feature}:${envCfg.model}:${options.cacheKey}`);
    if (cached !== null) {
      await logUsage({
        userId: options.userId,
        clientIp: options.clientIp,
        feature: options.feature,
        provider: envCfg.provider,
        model: envCfg.model,
        status: "CACHED",
        cached: true
      });
      return { ok: true, data: cached, cached: true, fallbackUsed: false, model: envCfg.model };
    }
  }

  const withinQuota = await checkAiQuota(
    options.userId,
    options.clientIp,
    runtimeCfg.hourlyRequestLimitPerUser,
    runtimeCfg.dailyRequestLimitPerUser
  );
  if (!withinQuota) {
    await logUsage({
      userId: options.userId,
      clientIp: options.clientIp,
      feature: options.feature,
      provider: envCfg.provider,
      model: envCfg.model,
      status: "RATE_LIMITED",
      errorCode: "USER_QUOTA_EXCEEDED"
    });
    return { ok: false, data: null, cached: false, fallbackUsed: true, reason: "Daily or hourly AI usage limit reached.", model: envCfg.model };
  }

  const cleanPrompt = scrubSensitiveDataFromPrompt(options.prompt);
  const cleanSystem = options.systemInstruction ? scrubSensitiveDataFromPrompt(options.systemInstruction) : undefined;
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: cleanPrompt }
  ];
  if (options.image) {
    parts.push({
      inlineData: {
        mimeType: options.image.mimeType,
        data: options.image.buffer.toString("base64")
      }
    });
  }

  const adapter = customClientOverride ?? createSdkAdapter(envCfg.apiKey);
  const start = Date.now();
  let lastError: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await runWithTimeout(
        adapter.generateContent({
          model: envCfg.model,
          systemInstruction: cleanSystem,
          parts,
          jsonMode: true
        }),
        runtimeCfg.requestTimeoutMs
      );
      const parsedRaw = JSON.parse(extractJsonText(response.text));
      const validated = options.validator(parsedRaw);
      if (validated === null) {
        await logUsage({
          userId: options.userId,
          clientIp: options.clientIp,
          feature: options.feature,
          provider: envCfg.provider,
          model: envCfg.model,
          status: "ERROR",
          latencyMs: Date.now() - start,
          errorCode: "INVALID_AI_OUTPUT"
        });
        return { ok: false, data: null, cached: false, fallbackUsed: true, reason: "AI response failed schema validation.", model: envCfg.model };
      }

      if (options.cacheKey && !options.image) {
        setCachedValue(`${options.feature}:${envCfg.model}:${options.cacheKey}`, validated, runtimeCfg.cacheTtlSeconds);
      }

      await logUsage({
        userId: options.userId,
        clientIp: options.clientIp,
        feature: options.feature,
        provider: envCfg.provider,
        model: envCfg.model,
        status: "SUCCESS",
        latencyMs: Date.now() - start,
        promptTokens: response.promptTokens,
        outputTokens: response.outputTokens
      });

      return { ok: true, data: validated, cached: false, fallbackUsed: false, model: envCfg.model };
    } catch (err) {
      lastError = err;
      if (attempt === 0 && isRetryableError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        continue;
      }
      break;
    }
  }

  const errorCode = classifyErrorCode(lastError);
  logger.warn("gemini_ai.request_fallback", {
    feature: options.feature,
    model: envCfg.model,
    errorCode
  });

  await logUsage({
    userId: options.userId,
    clientIp: options.clientIp,
    feature: options.feature,
    provider: envCfg.provider,
    model: envCfg.model,
    status: errorCode === "QUOTA_EXCEEDED" ? "FALLBACK" : "ERROR",
    latencyMs: Date.now() - start,
    errorCode
  });

  return {
    ok: false,
    data: null,
    cached: false,
    fallbackUsed: true,
    reason: errorCode === "QUOTA_EXCEEDED"
      ? "AI quota limit reached. Showing standard BiteWay results."
      : "AI service is temporarily unavailable. Showing standard BiteWay results.",
    model: envCfg.model
  };
}

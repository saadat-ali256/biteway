import dotenv from "dotenv";
import mongoose from "mongoose";
import multer from "multer";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { randomBytes } from "node:crypto";
import app from "../app";
import { resolveAiConfig } from "../config/env";
import { errorHandler } from "../middleware/errorHandler";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { AiUsageLog } from "../models/AiUsageLog";
import { SiteSettings } from "../models/SiteSettings";
import { User } from "../models/User";
import {
  clearAiResponseCache,
  generateValidatedAiJson,
  scrubSensitiveDataFromPrompt,
  setGeminiClientOverride
} from "../services/geminiAiService";
import { normalizeSearchQuery } from "../services/searchFoundationService";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";
import { escapeRegex, hasSuspiciousNoSqlOperators, parsePagination, sanitizePlainText } from "../utils/inputSanitizer";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Phase 1 infrastructure tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Phase 1 infrastructure tests require local MongoDB.");
  }

  // 1. Env AI config resolution checks (never logs key values)
  const prevModel = process.env.GEMINI_MODEL;
  const prevProvider = process.env.AI_PROVIDER;
  const prevEnabled = process.env.AI_ENABLED;
  const prevKey = process.env.GEMINI_API_KEY;
  try {
    delete process.env.GEMINI_MODEL;
    delete process.env.AI_PROVIDER;
    delete process.env.AI_ENABLED;
    const defaultsCfg = resolveAiConfig();
    assert(defaultsCfg.model === "gemini-3.5-flash-lite", "Default Gemini model mismatch.");
    assert(defaultsCfg.provider === "gemini", "Default AI provider mismatch.");
    assert(defaultsCfg.enabled === true, "Default AI enabled flag mismatch.");

    process.env.AI_ENABLED = "false";
    process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
    const disabledCfg = resolveAiConfig();
    assert(disabledCfg.enabled === false, "AI_ENABLED=false was not respected.");
  } finally {
    if (prevModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = prevModel;
    if (prevProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = prevProvider;
    if (prevEnabled === undefined) delete process.env.AI_ENABLED;
    else process.env.AI_ENABLED = prevEnabled;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }

  // 2. Prompt scrubbing & input sanitization checks
  const dirtyPrompt =
    "User john@example.com phone +92 300 1234567 cnic 35202-1234567-1 Bearer secretToken mongodb+srv://user:pass@cluster.example.com/db eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig";
  const scrubbed = scrubSensitiveDataFromPrompt(dirtyPrompt);
  assert(!scrubbed.includes("john@example.com"), "Email was not scrubbed.");
  assert(!scrubbed.includes("300 1234567"), "Phone was not scrubbed.");
  assert(!scrubbed.includes("35202-1234567-1"), "CNIC was not scrubbed.");
  assert(!scrubbed.includes("secretToken"), "Bearer token was not scrubbed.");
  assert(!scrubbed.includes("mongodb+srv://"), "MongoDB URI was not scrubbed.");
  assert(!scrubbed.includes("eyJhbGciOiJIUzI1NiJ9"), "JWT token was not scrubbed.");

  assert(hasSuspiciousNoSqlOperators({ $where: "1==1" }) === true, "Failed to flag $where operator.");
  assert(hasSuspiciousNoSqlOperators({ nested: { "a.b": 1 } }) === true, "Failed to flag dotted key.");
  assert(hasSuspiciousNoSqlOperators({ query: "biryani", page: 1 }) === false, "False positive on clean object.");
  assert(escapeRegex("cheese+burger?") === "cheese\\+burger\\?", "escapeRegex output mismatch.");
  assert(parsePagination({ page: "0", limit: "999" }, { maxLimit: 25 }).limit === 25, "parsePagination cap failed.");
  assert(sanitizePlainText("  hello\u0000  world  ") === "hello world", "sanitizePlainText failed.");

  // 3. Multilingual search normalization checks (English, Roman Urdu, Urdu)
  const enIntent = normalizeSearchQuery("Spicy chiken burger under $15");
  assert(enIntent.normalizedTerms.includes("chicken"), "Typo correction chiken -> chicken failed.");
  assert(enIntent.maxPriceCents === 1500, "Price extraction under $15 failed.");
  assert(enIntent.spicePreference === "MEDIUM", "Spice preference extraction failed.");
  assert(enIntent.detectedLanguage === "english", "English detection failed.");

  const romanIntent = normalizeSearchQuery("mere qareeb sasti biriyani karo");
  assert(romanIntent.normalizedTerms.includes("biryani"), "Typo correction biriyani -> biryani failed.");
  assert(romanIntent.wantsNearby === true, "Roman Urdu qareeb intent failed.");
  assert(romanIntent.wantsCheapest === true, "Roman Urdu sasti intent failed.");
  assert(romanIntent.detectedLanguage === "roman_urdu", "Roman Urdu detection failed.");

  const urduIntent = normalizeSearchQuery("بہترین برگر کم قیمت کھانا");
  assert(urduIntent.detectedLanguage === "urdu", "Urdu detection failed.");
  assert(urduIntent.wantsCheapest === true, "Urdu کم قیمت detection failed.");
  assert(urduIntent.expandedKeywords.includes("burger"), "Urdu برگر -> burger expansion failed.");

  // 4. Multer error handler check
  let multerStatus = 0;
  let multerBody: any = null;
  errorHandler(
    new multer.MulterError("LIMIT_FILE_SIZE"),
    {} as any,
    {
      status(code: number) {
        multerStatus = code;
        return this;
      },
      json(payload: unknown) {
        multerBody = payload;
        return this;
      }
    } as any,
    () => undefined
  );
  assert(
    multerStatus === 400 && multerBody?.error?.code === "VALIDATION_ERROR",
    "MulterError should return 400 VALIDATION_ERROR."
  );

  // 5. MongoDB-backed AI wrapper + HTTP route & RBAC integration checks
  process.env.JWT_SECRET = randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = randomBytes(48).toString("base64url");
  const dbName = `food_delivery_phase1_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let server: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    clearAiResponseCache();

    const suffix = randomBytes(4).toString("hex");
    const superAdmin = await User.create({
      name: "Phase1 SuperAdmin",
      email: `p1-super-${suffix}@example.test`,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const staffAdmin = await User.create({
      name: "Phase1 StaffAdmin",
      email: `p1-admin-${suffix}@example.test`,
      role: "ADMIN",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    const customer = await User.create({
      name: "Phase1 Customer",
      email: `p1-cust-${suffix}@example.test`,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });

    // Adapter-mocked Gemini service tests
    const adapterState = { calls: 0, shouldFailOnce: false };
    const getCalls = (): number => adapterState.calls;
    setGeminiClientOverride({
      async generateContent() {
        adapterState.calls += 1;
        if (adapterState.shouldFailOnce) {
          adapterState.shouldFailOnce = false;
          const err: any = new Error("Upstream 503 service unavailable");
          err.status = 503;
          throw err;
        }
        return {
          text: '```json\n{"keywords":["biryani","rice"],"spice":"HOT"}\n```',
          promptTokens: 25,
          outputTokens: 12
        };
      }
    });

    const validator = (raw: unknown): { keywords: string[]; spice: string } | null => {
      if (typeof raw !== "object" || raw === null) return null;
      const obj = raw as Record<string, unknown>;
      if (!Array.isArray(obj.keywords) || typeof obj.spice !== "string") return null;
      return { keywords: obj.keywords.map(String), spice: obj.spice };
    };

    const firstAi = await generateValidatedAiJson({
      feature: "SMART_SEARCH",
      prompt: "Find spicy biryani",
      cacheKey: "spicy-biryani-v1",
      userId: customer.id,
      validator
    });
    assert(firstAi.ok && !firstAi.cached && firstAi.data?.keywords[0] === "biryani", "First AI call failed.");
    assert(getCalls() === 1, "Adapter should have been called once.");

    const cachedAi = await generateValidatedAiJson({
      feature: "SMART_SEARCH",
      prompt: "Find spicy biryani",
      cacheKey: "spicy-biryani-v1",
      userId: customer.id,
      validator
    });
    assert(cachedAi.ok && cachedAi.cached && getCalls() === 1, "Second AI call should hit cache.");

    adapterState.shouldFailOnce = true;
    const retriedAi = await generateValidatedAiJson({
      feature: "SMART_SEARCH",
      prompt: "Retryable search",
      cacheKey: "retry-key-v1",
      userId: customer.id,
      validator
    });
    assert(retriedAi.ok && getCalls() === 3, "Retryable 503 error did not retry and recover.");

    const invalidOutputAi = await generateValidatedAiJson({
      feature: "SMART_SEARCH",
      prompt: "Bad schema output",
      cacheKey: "bad-schema-v1",
      userId: customer.id,
      validator: () => null
    });
    assert(!invalidOutputAi.ok && invalidOutputAi.fallbackUsed, "Invalid AI output did not trigger fallback.");

    // Quota limit test
    await SiteSettings.findOneAndUpdate(
      { key: "homepage" },
      {
        $set: {
          "aiRuntimeConfig.hourlyRequestLimitPerUser": 2,
          "aiRuntimeConfig.dailyRequestLimitPerUser": 50
        }
      },
      { upsert: true }
    );
    const rateLimitedAi = await generateValidatedAiJson({
      feature: "SMART_SEARCH",
      prompt: "Over quota",
      cacheKey: "over-quota-v1",
      userId: customer.id,
      validator
    });
    assert(!rateLimitedAi.ok && rateLimitedAi.fallbackUsed, "Hourly AI quota limit was not enforced.");

    // Disabled feature flag test
    await SiteSettings.findOneAndUpdate(
      { key: "homepage" },
      { $set: { "featureFlags.aiSearchEnabled": false } },
      { upsert: true }
    );
    const disabledFlagAi = await generateValidatedAiJson({
      feature: "SMART_SEARCH",
      prompt: "Flag disabled",
      cacheKey: "flag-disabled-v1",
      userId: staffAdmin.id,
      validator
    });
    assert(!disabledFlagAi.ok && disabledFlagAi.fallbackUsed, "Disabled aiSearchEnabled flag did not skip AI.");

    // Reset feature flags & quota back cleanly before HTTP tests
    await SiteSettings.findOneAndUpdate(
      { key: "homepage" },
      {
        $set: {
          "featureFlags.aiSearchEnabled": true,
          "aiRuntimeConfig.hourlyRequestLimitPerUser": 20
        }
      }
    );

    const logCount = await AiUsageLog.countDocuments({});
    assert(logCount >= 5, "Expected AiUsageLog documents to be persisted.");

    // Start Express HTTP server for route tests
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const csrf = randomBytes(32).toString("base64url");
    const headers = (userId: string) => ({
      Cookie: `${ACCESS_COOKIE}=${createAccessToken(userId, 0)}; ${CSRF_COOKIE}=${csrf}`,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json"
    });

    // Public health & features endpoints (verify zero secret leakage)
    let res = await fetch(`${baseUrl}/api/health/ai`);
    assert(res.status === 200, "GET /api/health/ai should return 200.");
    const healthJson = (await res.json()) as any;
    const healthRaw = JSON.stringify(healthJson);
    assert(healthJson.status === "ok" && healthJson.ai?.provider === "gemini", "Health AI payload invalid.");
    assert(!healthRaw.includes("AIza") && !("apiKey" in (healthJson.ai ?? {})), "Health endpoint leaked API key field.");

    res = await fetch(`${baseUrl}/api/site-settings/features`);
    assert(res.status === 200, "GET /api/site-settings/features should return 200.");
    const featJson = (await res.json()) as any;
    assert(featJson.success === true && featJson.data?.features?.globalSearchEnabled === true, "Features endpoint failed.");

    // Admin infrastructure RBAC checks
    res = await fetch(`${baseUrl}/api/admin/infrastructure`);
    assert(res.status === 401, "Unauthenticated GET /api/admin/infrastructure must return 401.");

    res = await fetch(`${baseUrl}/api/admin/infrastructure`, { headers: headers(customer.id) });
    assert(res.status === 403, "Customer GET /api/admin/infrastructure must return 403.");

    res = await fetch(`${baseUrl}/api/admin/infrastructure`, { headers: headers(staffAdmin.id) });
    assert(res.status === 403, "Staff ADMIN GET /api/admin/infrastructure must return 403 (SUPER_ADMIN only).");

    res = await fetch(`${baseUrl}/api/admin/infrastructure`, { headers: headers(superAdmin.id) });
    assert(res.status === 200, "SUPER_ADMIN GET /api/admin/infrastructure must return 200.");
    const infraJson = (await res.json()) as any;
    assert(infraJson.data?.usage24h?.total >= 5, "Usage stats missing in /api/admin/infrastructure.");

    res = await fetch(`${baseUrl}/api/admin/infrastructure`, {
      method: "PATCH",
      headers: headers(staffAdmin.id),
      body: JSON.stringify({ featureFlags: { rewardsEnabled: false } })
    });
    assert(res.status === 403, "Staff ADMIN PATCH /api/admin/infrastructure must return 403.");

    res = await fetch(`${baseUrl}/api/admin/infrastructure`, {
      method: "PATCH",
      headers: headers(superAdmin.id),
      body: JSON.stringify({ aiRuntimeConfig: { hourlyRequestLimitPerUser: 9999 } })
    });
    assert(res.status === 400, "Out-of-range hourlyRequestLimitPerUser must return 400.");

    res = await fetch(`${baseUrl}/api/admin/infrastructure`, {
      method: "PATCH",
      headers: headers(superAdmin.id),
      body: JSON.stringify({
        featureFlags: { rewardsEnabled: false },
        aiRuntimeConfig: { hourlyRequestLimitPerUser: 25, cacheTtlSeconds: 600 }
      })
    });
    assert(res.status === 200, "Valid SUPER_ADMIN PATCH /api/admin/infrastructure failed.");
    const patchJson = (await res.json()) as any;
    assert(patchJson.data?.featureFlags?.rewardsEnabled === false, "Updated featureFlag not returned.");
    assert(patchJson.data?.aiRuntimeConfig?.hourlyRequestLimitPerUser === 25, "Updated limit not returned.");

    const auditCount = await AdminAuditLog.countDocuments({ administratorId: superAdmin._id });
    assert(auditCount >= 1, "Expected AdminAuditLog record after SUPER_ADMIN infrastructure update.");

    console.log("Phase 1 infrastructure unit & integration tests passed.");
  } finally {
    setGeminiClientOverride(null);
    clearAiResponseCache();
    await new Promise<void>((resolve) => {
      if (!server) return resolve();
      server.close(() => resolve());
    });
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { assertAuthSecretsConfigured } from "../utils/authTokens";
dotenv.config();
export const PORT = Number(process.env.PORT ?? 4000);
if (!Number.isSafeInteger(PORT) || PORT < 1 || PORT > 65_535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}
export const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN ?? "http://localhost:3000";
const configuredOrigins = CLIENT_ORIGIN
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter((origin) => origin.length > 0 && origin !== "*");
function validOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.origin === origin && (url.protocol === "http:" || url.protocol === "https:");
  } catch {
    return false;
  }
}

if (configuredOrigins.some((origin) => !validOrigin(origin))) {
  throw new Error("CLIENT_ORIGIN must contain only valid HTTP(S) origins.");
}

export const CORS_ORIGINS = process.env.NODE_ENV === "production"
  ? configuredOrigins
  : [...new Set([
      ...configuredOrigins,
      "http://localhost:3000",
      "http://localhost:3001",
      "http://localhost:3100",
      "http://127.0.0.1:3000",
      "http://127.0.0.1:3001",
      "http://172.28.64.1:3000",
      "http://172.28.64.1:3001",
      "https://localhost:3000",
      "https://127.0.0.1:3000",
      "https://192.168.18.182:3000"
    ])];

const LOCAL_DEV_ORIGIN_PATTERN = /^https?:\/\/(?:localhost|127\.0\.0\.1|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}):(?:3000|3001|3100)$/;

export function isAllowedCorsOrigin(origin?: string): boolean {
  if (!origin) return true;
  if (CORS_ORIGINS.includes(origin)) return true;
  if (process.env.NODE_ENV !== "production" && LOCAL_DEV_ORIGIN_PATTERN.test(origin)) {
    return true;
  }
  return false;
}

const trustProxyValue = process.env.TRUST_PROXY_HOPS ?? "0";
if (!/^(?:0|[1-9]\d*)$/.test(trustProxyValue) || Number(trustProxyValue) > 10) {
  throw new Error("TRUST_PROXY_HOPS must be an integer between 0 and 10.");
}
export const TRUST_PROXY_HOPS = Number(trustProxyValue);

export interface StripeConfig {
  enabled: boolean;
  secretKey: string;
  webhookSecret: string;
}

export interface ClerkConfig {
  enabled: boolean;
  secretKey: string;
  publishableKey: string;
}

export interface AiConfig {
  enabled: boolean;
  provider: string;
  model: string;
  apiKey: string;
  hasApiKey: boolean;
}

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export function resolveAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  const provider = (env.AI_PROVIDER?.trim() || "gemini").toLowerCase();
  const enabledRaw = env.AI_ENABLED?.trim().toLowerCase();
  const enabled = enabledRaw === undefined || enabledRaw === "" ? true : enabledRaw === "true";
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const apiKey = env.GEMINI_API_KEY?.trim() ?? "";
  return {
    enabled,
    provider,
    model,
    apiKey,
    hasApiKey: apiKey.length > 0
  };
}

export function resolveStripeConfig(env: NodeJS.ProcessEnv = process.env): StripeConfig {
  const secretKey = env.STRIPE_SECRET_KEY?.trim() ?? "";
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim() ?? "";
  const publishableKey = (env.STRIPE_PUBLISHABLE_KEY?.trim() || env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim()) ?? "";
  if (Boolean(secretKey) !== Boolean(webhookSecret)) {
    throw new Error(
      "Stripe configuration error: STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET must both be set or both be empty."
    );
  }
  if (
    secretKey &&
    publishableKey &&
    ((secretKey.startsWith("sk_test_") && publishableKey.startsWith("pk_live_")) ||
      (secretKey.startsWith("sk_live_") && publishableKey.startsWith("pk_test_")))
  ) {
    throw new Error(
      "Stripe configuration error: STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY mix test and live modes."
    );
  }
  return {
    enabled: Boolean(secretKey && webhookSecret),
    secretKey,
    webhookSecret
  };
}

export function resolveClerkConfig(env: NodeJS.ProcessEnv = process.env): ClerkConfig {
  const secretKey = env.CLERK_SECRET_KEY?.trim() ?? "";
  const publishableKey = (env.CLERK_PUBLISHABLE_KEY?.trim() || env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim()) ?? "";
  if (Boolean(secretKey) !== Boolean(publishableKey)) {
    throw new Error(
      "Clerk configuration error: CLERK_SECRET_KEY and CLERK_PUBLISHABLE_KEY (or NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) must both be set or both be empty."
    );
  }
  return {
    enabled: Boolean(secretKey && publishableKey),
    secretKey,
    publishableKey
  };
}

export interface TlsConfig {
  enabled: boolean;
  keyPath: string;
  certPath: string;
  caPath: string;
}

export function resolveTlsConfig(env: NodeJS.ProcessEnv = process.env): TlsConfig {
  const httpsFlag = env.HTTPS_ENABLED?.trim().toLowerCase();
  const rawKeyPath = env.HTTPS_KEY_PATH?.trim() ?? "";
  const rawCertPath = env.HTTPS_CERT_PATH?.trim() ?? "";
  const rawCaPath = env.HTTPS_CA_PATH?.trim() ?? "";
  const enabled = httpsFlag === "true" || (httpsFlag !== "false" && Boolean(rawKeyPath && rawCertPath));
  if (!enabled) {
    return { enabled: false, keyPath: "", certPath: "", caPath: "" };
  }
  const defaultKey = path.resolve(process.cwd(), "..", "certs", "biteway-lan-key.pem");
  const defaultCert = path.resolve(process.cwd(), "..", "certs", "biteway-lan.pem");
  const keyPath = rawKeyPath ? path.resolve(process.cwd(), rawKeyPath) : defaultKey;
  const certPath = rawCertPath ? path.resolve(process.cwd(), rawCertPath) : defaultCert;
  const caPath = rawCaPath ? path.resolve(process.cwd(), rawCaPath) : "";
  if (!fs.existsSync(keyPath)) {
    throw new Error(`HTTPS configuration error: TLS key file not found at ${keyPath}`);
  }
  if (!fs.existsSync(certPath)) {
    throw new Error(`HTTPS configuration error: TLS certificate file not found at ${certPath}`);
  }
  if (caPath && !fs.existsSync(caPath)) {
    throw new Error(`HTTPS configuration error: TLS CA file not found at ${caPath}`);
  }
  return { enabled: true, keyPath, certPath, caPath };
}

resolveStripeConfig();

export function assertProductionEnvironment(): void {
  if (process.env.NODE_ENV !== "production") return;
  if (CORS_ORIGINS.length === 0 || CORS_ORIGINS.some((origin) => new URL(origin).protocol !== "https:")) {
    throw new Error("Production CLIENT_ORIGIN must include at least one trusted HTTPS origin.");
  }
  if (process.env.TRUST_PROXY_HOPS === undefined) {
    throw new Error("TRUST_PROXY_HOPS must be explicitly configured in production.");
  }
  assertAuthSecretsConfigured();
}

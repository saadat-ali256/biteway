import jwt, { JsonWebTokenError, type JwtPayload } from "jsonwebtoken";
import { AuthError } from "./authErrors";

const ACCESS_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const REMEMBER_ME_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const LEGACY_SESSION_TOKEN_TTL_SECONDS = 10 * 60;

function requiredSecret(name: string): string {
  const secret = process.env[name];
  if (!secret || secret.length < 32) {
    throw new AuthError(503, "AUTH_CONFIGURATION_ERROR", `${name} must be configured with at least 32 characters.`);
  }
  return secret;
}

export function createAccessToken(
  userId: string,
  tokenVersion: number,
  ttlSeconds = ACCESS_TOKEN_TTL_SECONDS,
  rememberMe = false
): string {
  return jwt.sign({ ver: tokenVersion, rememberMe }, requiredSecret("JWT_SECRET"), {
    algorithm: "HS256",
    subject: userId,
    expiresIn: ttlSeconds
  });
}

export function verifyAccessToken(token: string): JwtPayload {
  let payload: string | JwtPayload;
  try {
    payload = jwt.verify(token, requiredSecret("JWT_SECRET"), { algorithms: ["HS256"] });
  } catch (error) {
    if (error instanceof JsonWebTokenError) {
      throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    throw error;
  }
  if (typeof payload === "string" || typeof payload.sub !== "string" ||
    !Number.isSafeInteger(payload.ver) || payload.exp === undefined || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  return payload;
}

export function accessTokenTtlSeconds(): number {
  return ACCESS_TOKEN_TTL_SECONDS;
}

export function rememberMeTokenTtlSeconds(): number {
  return REMEMBER_ME_TOKEN_TTL_SECONDS;
}

export function isRememberMeToken(payload: JwtPayload): boolean {
  if (payload.rememberMe === true) return true;
  if (payload.rememberMe === false) return false;
  const issuedAt = typeof payload.iat === "number" ? payload.iat : 0;
  const expiresAt = typeof payload.exp === "number" ? payload.exp : 0;
  return expiresAt - issuedAt > LEGACY_SESSION_TOKEN_TTL_SECONDS;
}

export function getOtpHashSecret(): string {
  return requiredSecret("OTP_HASH_SECRET");
}

export function assertAuthSecretsConfigured(): void {
  requiredSecret("JWT_SECRET");
  requiredSecret("OTP_HASH_SECRET");
}

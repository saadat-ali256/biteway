import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { getOtpHashSecret } from "./authTokens";

export const OTP_EXPIRY_MS = 10 * 60 * 1000;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;

export function generateOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function hashOtp(email: string, purpose: "verification" | "password-reset", otp: string): string {
  return createHmac("sha256", getOtpHashSecret())
    .update(`${email}:${purpose}:${otp}`)
    .digest("hex");
}

export function otpMatches(email: string, purpose: "verification" | "password-reset", otp: string, storedHash: string): boolean {
  const candidate = Buffer.from(hashOtp(email, purpose, otp), "hex");
  const stored = Buffer.from(storedHash, "hex");
  return candidate.length === stored.length && timingSafeEqual(candidate, stored);
}

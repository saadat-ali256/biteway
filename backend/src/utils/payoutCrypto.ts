import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { AuthError } from "./authErrors";

function getEncryptionKey(): Buffer {
  const raw = process.env.PAYOUT_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!raw || raw.length < 32) {
    throw new AuthError(
      503,
      "AUTH_CONFIGURATION_ERROR",
      "PAYOUT_ENCRYPTION_KEY or JWT_SECRET (32+ chars) must be configured for payout account encryption."
    );
  }
  return createHash("sha256").update(`biteway-payout-v1:${raw}`).digest();
}

export function encryptSensitiveValue(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSensitiveValue(ciphertext: string): string {
  const parts = ciphertext.split(".");
  if (parts.length !== 3) throw new Error("Invalid encrypted payout payload.");
  const [ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKey();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final()
  ]);
  return decrypted.toString("utf8");
}

export function maskAccountNumber(raw: string): string {
  const trimmed = raw.replace(/\s+/g, "");
  if (trimmed.length <= 4) return "****";
  return `${"*".repeat(Math.min(8, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

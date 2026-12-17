import mongoose from "mongoose";
import { RiderError } from "./riderErrors";

export function stripControlCharacters(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

export function sanitizePlainText(value: unknown, maxLength = 500): string {
  if (typeof value !== "string") return "";
  return stripControlCharacters(value)
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function assertValidObjectId(id: unknown, fieldName = "id"): string {
  if (typeof id !== "string" || !mongoose.Types.ObjectId.isValid(id)) {
    throw new RiderError(400, "VALIDATION_ERROR", `${fieldName} is invalid.`, [fieldName]);
  }
  return id;
}

export function parsePagination(
  query: Record<string, unknown>,
  defaults: { page?: number; limit?: number; maxLimit?: number } = {}
): { page: number; limit: number; skip: number } {
  const maxLimit = defaults.maxLimit ?? 50;
  const rawPage = Number(query.page ?? defaults.page ?? 1);
  const rawLimit = Number(query.limit ?? defaults.limit ?? 20);
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.min(10_000, Math.trunc(rawPage))) : 1;
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(maxLimit, Math.trunc(rawLimit))) : 20;
  return { page, limit, skip: (page - 1) * limit };
}

export function hasSuspiciousNoSqlOperators(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasSuspiciousNoSqlOperators(item, depth + 1));
  }
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (key.startsWith("$") || key.includes(".")) return true;
    if (hasSuspiciousNoSqlOperators(val, depth + 1)) return true;
  }
  return false;
}

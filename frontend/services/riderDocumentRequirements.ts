export function isRiderLicenseExpiryValid(value?: string | null, now = Date.now()): boolean {
  if (!value) return false;
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return false;
  const expiresAt = Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate() + 1) - 1;
  return expiresAt > now;
}

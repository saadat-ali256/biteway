export const REQUIRED_RIDER_DOCUMENT_FIELDS = [
  "profilePhoto",
  "cnicFront",
  "cnicBack",
  "drivingLicenseImage",
  "vehicleRegistrationDocument"
] as const;

export type RequiredRiderDocumentField = typeof REQUIRED_RIDER_DOCUMENT_FIELDS[number];

export type RiderDocumentSet = Partial<Record<RequiredRiderDocumentField, unknown>> & {
  licenseExpiryDate?: unknown;
};

export function missingRequiredRiderDocuments(profile: RiderDocumentSet): RequiredRiderDocumentField[] {
  return REQUIRED_RIDER_DOCUMENT_FIELDS.filter((field) => {
    const document = profile[field];
    if (typeof document !== "object" || document === null) return true;
    const record = document as Record<string, unknown>;
    return typeof record.documentId !== "string" || !record.documentId ||
      typeof record.storagePath !== "string" || !record.storagePath;
  });
}

export function hasValidRiderLicenseExpiry(value: unknown, now = Date.now()): boolean {
  const parsed = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  if (!parsed || !Number.isFinite(parsed.getTime())) return false;
  const expiry = parsed.getTime();
  const dateOnly = typeof value === "string"
    ? /^\d{4}-\d{2}-\d{2}$/.test(value)
    : parsed.getUTCHours() === 0 && parsed.getUTCMinutes() === 0 && parsed.getUTCSeconds() === 0 && parsed.getUTCMilliseconds() === 0;
  const effectiveExpiry = dateOnly
    ? Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate() + 1) - 1
    : expiry;
  return effectiveExpiry > now;
}

export function riderVerificationComplete(profile: RiderDocumentSet, now = Date.now()): boolean {
  return missingRequiredRiderDocuments(profile).length === 0 && hasValidRiderLicenseExpiry(profile.licenseExpiryDate, now);
}

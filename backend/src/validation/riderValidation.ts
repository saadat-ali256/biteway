import type { Request } from "express";
import { RiderError } from "../utils/riderErrors";

export type RiderStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";

export interface RiderRegistrationInput {
  name: string;
  email: string;
  phone: string;
  password: string;
  address?: string;
  dateOfBirth?: string;
  cnicNumber: string;
  drivingLicenseNumber?: string;
  licenseExpiryDate?: string;
  vehicleType: string;
  vehicleMake?: string;
  vehicleModel?: string;
  vehicleColor?: string;
  vehicleRegistrationNumber?: string;
  documents?: {
    cnicFront?: unknown;
    cnicBack?: unknown;
    profilePhoto?: unknown;
    drivingLicense?: unknown;
    vehicleRegistration?: unknown;
  };
}

const statusValues = new Set<RiderStatus>(["PENDING", "APPROVED", "REJECTED", "SUSPENDED"]);

function readString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new RiderError(400, "VALIDATION_ERROR", `${field} must be provided once as a string.`, [field]);
  return value;
}

function positiveInteger(value: string | undefined, field: string, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new RiderError(400, "VALIDATION_ERROR", `${field} must be a positive whole number.`, [field]);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be between 1 and ${max}.`, [field]);
  }
  return parsed;
}

export function validateRiderListQuery(query: Request["query"]) {
  const allowed = new Set(["page", "limit", "search", "status", "availability"]);
  const unsupported = Object.keys(query).filter((key) => !allowed.has(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", `Unsupported query parameter: ${unsupported.join(", ")}.`, unsupported);
  const page = positiveInteger(readString(query.page, "page"), "page", 1, 100000);
  const limit = positiveInteger(readString(query.limit, "limit"), "limit", 10, 50);
  const search = readString(query.search, "search")?.trim();
  if (search !== undefined && (search.length < 1 || search.length > 100)) {
    throw new RiderError(400, "VALIDATION_ERROR", "search must contain 1–100 characters.", ["search"]);
  }
  const statusValue = readString(query.status, "status");
  if (statusValue && !statusValues.has(statusValue as RiderStatus)) {
    throw new RiderError(400, "VALIDATION_ERROR", "status is not supported.", ["status"]);
  }
  const availability = readString(query.availability, "availability");
  if (availability && !["OFFLINE", "ONLINE", "BUSY"].includes(availability)) {
    throw new RiderError(400, "VALIDATION_ERROR", "availability is not supported.", ["availability"]);
  }
  return {
    page,
    limit,
    ...(search ? { search } : {}),
    ...(statusValue ? { status: statusValue as RiderStatus } : {}),
    ...(availability ? { availability: availability as "OFFLINE" | "ONLINE" | "BUSY" } : {})
  };
}

export function validateObjectId(value: unknown, field = "riderId"): string {
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be a valid MongoDB ObjectId.`, [field]);
  }
  return value;
}

export function validateRiderDocumentId(value: unknown): string {
  if (typeof value !== "string" || !/^(?:[a-f\d]{24}|[a-f\d]{32})$/i.test(value)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Document ID is invalid.", ["documentId"]);
  }
  return value;
}

export function validateReason(body: unknown, field: "reason" | "notes", required = true): string | undefined {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const input = body as Record<string, unknown>;
  const unsupported = Object.keys(input).filter((key) => ![field, "notes"].includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  const value = typeof input[field] === "string" ? input[field].trim() : "";
  if (required && (value.length < 5 || value.length > 1000)) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be between 5 and 1000 characters.`, [field]);
  }
  if (!required && value.length > 1000) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must not exceed 1000 characters.`, [field]);
  }
  return value || undefined;
}

function validDocumentInput(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const input = value as Record<string, unknown>;
  return typeof input.fileName === "string" &&
    typeof input.mimeType === "string" &&
    typeof input.base64 === "string";
}

export function validateRiderRegistration(body: unknown): RiderRegistrationInput {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const input = body as Record<string, unknown>;
  const allowed = new Set([
    "name", "email", "phone", "password", "confirmPassword", "address", "dateOfBirth",
    "cnicNumber", "drivingLicenseNumber", "licenseExpiryDate", "vehicleType",
    "vehicleMake", "vehicleModel", "vehicleColor", "vehicleRegistrationNumber", "documents"
  ]);
  const unsupported = Object.keys(input).filter((key) => !allowed.has(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);

  const requiredStrings: Record<string, { value: unknown; label: string; min: number; max: number }> = {
    name: { value: input.name, label: "Full name", min: 2, max: 100 },
    phone: { value: input.phone, label: "Phone", min: 7, max: 25 },
    cnicNumber: { value: input.cnicNumber, label: "CNIC number", min: 5, max: 30 },
    vehicleType: { value: input.vehicleType, label: "Vehicle type", min: 2, max: 50 }
  };
  const optionalStrings: Record<string, { value: unknown; label: string; min: number; max: number }> = {
    address: { value: input.address, label: "Address", min: 5, max: 300 },
    drivingLicenseNumber: { value: input.drivingLicenseNumber, label: "Driving license number", min: 4, max: 40 },
    vehicleMake: { value: input.vehicleMake, label: "Vehicle make", min: 1, max: 60 },
    vehicleModel: { value: input.vehicleModel, label: "Vehicle model", min: 1, max: 60 },
    vehicleColor: { value: input.vehicleColor, label: "Vehicle color", min: 2, max: 40 },
    vehicleRegistrationNumber: { value: input.vehicleRegistrationNumber, label: "Vehicle registration number", min: 2, max: 30 }
  };
  for (const [field, spec] of Object.entries(requiredStrings)) {
    if (typeof spec.value !== "string" || spec.value.trim().length < spec.min || spec.value.trim().length > spec.max) {
      throw new RiderError(400, "VALIDATION_ERROR", `${spec.label} must be between ${spec.min} and ${spec.max} characters.`, [field]);
    }
  }
  for (const [field, spec] of Object.entries(optionalStrings)) {
    if (spec.value === undefined || (typeof spec.value === "string" && spec.value.trim().length === 0)) continue;
    if (typeof spec.value !== "string" || spec.value.trim().length < spec.min || spec.value.trim().length > spec.max) {
      throw new RiderError(400, "VALIDATION_ERROR", `${spec.label} must be between ${spec.min} and ${spec.max} characters.`, [field]);
    }
  }
  if (typeof input.email !== "string") throw new RiderError(400, "VALIDATION_ERROR", "Email address is invalid.", ["email"]);
  const email = input.email.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Email address is invalid.", ["email"]);
  }
  if (typeof input.password !== "string" || input.password.length < 12 || input.password.length > 128 ||
    !/[a-z]/.test(input.password) || !/[A-Z]/.test(input.password) || !/\d/.test(input.password) || !/[^A-Za-z0-9]/.test(input.password)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Password must be 12-128 characters and include mixed case, a number and a symbol.", ["password"]);
  }
  if (input.confirmPassword !== input.password) {
    throw new RiderError(400, "VALIDATION_ERROR", "Password confirmation does not match.", ["confirmPassword"]);
  }
  if (input.dateOfBirth !== undefined && input.dateOfBirth !== "") {
    if (typeof input.dateOfBirth !== "string") throw new RiderError(400, "VALIDATION_ERROR", "Date of birth is invalid.", ["dateOfBirth"]);
    const birth = new Date(input.dateOfBirth);
    if (Number.isNaN(birth.getTime()) || birth >= new Date()) {
      throw new RiderError(400, "VALIDATION_ERROR", "Date of birth is invalid.", ["dateOfBirth"]);
    }
    const now = new Date();
    const age = now.getFullYear() - birth.getFullYear() -
      (now.getMonth() < birth.getMonth() || (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate()) ? 1 : 0);
    if (age < 18) {
      throw new RiderError(400, "VALIDATION_ERROR", "Rider must be at least 18 years old.", ["dateOfBirth"]);
    }
  }
  if (input.licenseExpiryDate !== undefined && input.licenseExpiryDate !== "") {
    if (typeof input.licenseExpiryDate !== "string") throw new RiderError(400, "VALIDATION_ERROR", "License expiry date is invalid.", ["licenseExpiryDate"]);
    const expiry = new Date(input.licenseExpiryDate);
    if (Number.isNaN(expiry.getTime()) || expiry <= new Date()) {
      throw new RiderError(400, "VALIDATION_ERROR", "License expiry date must be in the future.", ["licenseExpiryDate"]);
    }
  }
  let validatedDocuments: RiderRegistrationInput["documents"] | undefined;
  if (input.documents !== undefined) {
    if (typeof input.documents !== "object" || input.documents === null || Array.isArray(input.documents)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Rider verification documents must be an object.", ["documents"]);
    }
    const documents = input.documents as Record<string, unknown>;
    const docFields = ["cnicFront", "cnicBack", "profilePhoto", "drivingLicense", "vehicleRegistration"] as const;
    const picked: Record<string, unknown> = {};
    for (const field of docFields) {
      if (documents[field] === undefined) continue;
      if (!validDocumentInput(documents[field])) {
        throw new RiderError(400, "VALIDATION_ERROR", `${field} document is invalid.`, ["documents", field]);
      }
      picked[field] = documents[field];
    }
    if (Object.keys(picked).length > 0) {
      validatedDocuments = picked as RiderRegistrationInput["documents"];
    }
  }
  return {
    name: (input.name as string).trim(),
    email,
    phone: (input.phone as string).trim(),
    password: input.password,
    ...(typeof input.address === "string" && input.address.trim() ? { address: input.address.trim() } : {}),
    ...(typeof input.dateOfBirth === "string" && input.dateOfBirth ? { dateOfBirth: input.dateOfBirth } : {}),
    cnicNumber: (input.cnicNumber as string).trim(),
    ...(typeof input.drivingLicenseNumber === "string" && input.drivingLicenseNumber.trim() ? { drivingLicenseNumber: input.drivingLicenseNumber.trim() } : {}),
    ...(typeof input.licenseExpiryDate === "string" && input.licenseExpiryDate ? { licenseExpiryDate: input.licenseExpiryDate } : {}),
    vehicleType: (input.vehicleType as string).trim(),
    ...(typeof input.vehicleMake === "string" && input.vehicleMake.trim() ? { vehicleMake: input.vehicleMake.trim() } : {}),
    ...(typeof input.vehicleModel === "string" && input.vehicleModel.trim() ? { vehicleModel: input.vehicleModel.trim() } : {}),
    ...(typeof input.vehicleColor === "string" && input.vehicleColor.trim() ? { vehicleColor: input.vehicleColor.trim() } : {}),
    ...(typeof input.vehicleRegistrationNumber === "string" && input.vehicleRegistrationNumber.trim() ? { vehicleRegistrationNumber: input.vehicleRegistrationNumber.trim() } : {}),
    ...(validatedDocuments ? { documents: validatedDocuments } : {})
  };
}

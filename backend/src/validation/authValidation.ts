import { AuthError } from "../utils/authErrors";

export interface RegisterInput {
  name: string;
  email: string;
  phone?: string;
  password: string;
}

export interface RestaurantOwnerRegisterInput {
  name: string;
  email: string;
  phone: string;
  password: string;
  restaurantName: string;
  restaurantDescription: string;
  restaurantAddress: string;
  contactPhone: string;
  contactEmail: string;
  cuisineCategory?: string;
  operatingHours?: string;
  documents?: {
    logo?: unknown;
    coverImage?: unknown;
    businessRegistration?: unknown;
    ownerIdentity?: unknown;
  };
}

export interface EmailInput {
  email: string;
}

export interface OtpInput extends EmailInput {
  otp: string;
}

export interface LoginInput {
  identifier: string;
  kind: "email" | "phone";
  password: string;
  rememberMe: boolean;
}

export interface ResetPasswordInput extends OtpInput {
  password: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertFields(body: unknown, required: string[], optional: string[] = []): Record<string, unknown> {
  if (!isRecord(body)) {
    throw new AuthError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const allowed = new Set([...required, ...optional]);
  const unknownFields = Object.keys(body).filter((key) => !allowed.has(key));
  if (unknownFields.length > 0) {
    throw new AuthError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unknownFields);
  }
  const missingFields = required.filter((key) => !(key in body));
  if (missingFields.length > 0) {
    throw new AuthError(400, "VALIDATION_ERROR", "Required fields are missing.", missingFields);
  }
  return body;
}

function readEmail(value: unknown): string {
  if (typeof value !== "string") {
    throw new AuthError(400, "VALIDATION_ERROR", "Email address is invalid.", ["email"]);
  }
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AuthError(400, "VALIDATION_ERROR", "Email address is invalid.", ["email"]);
  }
  return email;
}

function readOtp(value: unknown): string {
  if (typeof value !== "string" || !/^\d{6}$/.test(value)) {
    throw new AuthError(400, "VALIDATION_ERROR", "Enter the 6-digit verification code.", ["otp"]);
  }
  return value;
}

export function validateStrongPassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 12 || value.length > 128 ||
    !/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/\d/.test(value) || !/[^A-Za-z0-9]/.test(value)) {
    throw new AuthError(
      400,
      "VALIDATION_ERROR",
      "Password must be 12-128 characters and include lowercase, uppercase, a number, and a symbol.",
      ["password"]
    );
  }
  return value;
}

export function validateRegister(body: unknown): RegisterInput {
  if (typeof body === "object" && body !== null && !Array.isArray(body) && "role" in body) {
    const rawRole = String((body as Record<string, unknown>).role ?? "").trim().toUpperCase();
    if (rawRole === "ADMIN" || rawRole === "SUPER_ADMIN") {
      throw new AuthError(403, "FORBIDDEN", "Public administrator registration is not permitted.", ["role"]);
    }
    throw new AuthError(400, "VALIDATION_ERROR", "Role cannot be set through customer registration.", ["role"]);
  }
  const input = assertFields(body, ["name", "email", "password"], ["phone"]);
  if (typeof input.name !== "string" || input.name.trim().length < 2 || input.name.trim().length > 100) {
    throw new AuthError(400, "VALIDATION_ERROR", "Name must be between 2 and 100 characters.", ["name"]);
  }
  let phone: string | undefined;
  if (input.phone !== undefined) {
    if (typeof input.phone !== "string" || input.phone.trim().length < 7 ||
      input.phone.trim().length > 25 || !/^[+\d().\-\s]+$/.test(input.phone.trim())) {
      throw new AuthError(400, "VALIDATION_ERROR", "Phone number is invalid.", ["phone"]);
    }
    phone = input.phone.trim();
  }
  return {
    name: input.name.trim(),
    email: readEmail(input.email),
    ...(phone ? { phone } : {}),
    password: validateStrongPassword(input.password)
  };
}

export function validateEmail(body: unknown): EmailInput {
  const input = assertFields(body, ["email"]);
  return { email: readEmail(input.email) };
}

export function validateOtp(body: unknown): OtpInput {
  const input = assertFields(body, ["email", "otp"]);
  return { email: readEmail(input.email), otp: readOtp(input.otp) };
}

export function validateLogin(body: unknown): LoginInput {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AuthError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const input = body as Record<string, unknown>;
  const allowed = new Set(["email", "emailOrPhone", "password", "rememberMe"]);
  const unsupported = Object.keys(input).filter((key) => !allowed.has(key));
  if (unsupported.length) {
    throw new AuthError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  }
  const rawIdentifier = typeof input.emailOrPhone === "string"
    ? input.emailOrPhone.trim()
    : typeof input.email === "string"
      ? input.email.trim()
      : "";
  if (!rawIdentifier) {
    throw new AuthError(400, "VALIDATION_ERROR", "Email or phone number is required.", ["emailOrPhone"]);
  }
  if (typeof input.password !== "string" || input.password.length === 0 || input.password.length > 128) {
    throw new AuthError(400, "VALIDATION_ERROR", "Password is required.", ["password"]);
  }
  const rememberMe = input.rememberMe === true;
  if (rawIdentifier.includes("@")) {
    return {
      identifier: readEmail(rawIdentifier),
      kind: "email",
      password: input.password,
      rememberMe
    };
  }
  const digits = rawIdentifier.replace(/\D/g, "");
  if (rawIdentifier.length < 7 || rawIdentifier.length > 25 || digits.length < 7) {
    throw new AuthError(400, "VALIDATION_ERROR", "Enter a valid email address or phone number.", ["emailOrPhone"]);
  }
  return {
    identifier: rawIdentifier,
    kind: "phone",
    password: input.password,
    rememberMe
  };
}

export function validateResetPassword(body: unknown): ResetPasswordInput {
  const input = assertFields(body, ["email", "otp", "password"]);
  return {
    email: readEmail(input.email),
    otp: readOtp(input.otp),
    password: validateStrongPassword(input.password)
  };
}

export function validateRestaurantOwnerRegister(body: unknown): RestaurantOwnerRegisterInput {
  const input = assertFields(
    body,
    ["name", "email", "phone", "password", "confirmPassword", "restaurantName", "restaurantAddress"],
    ["contactPhone", "contactEmail", "restaurantDescription", "cuisineCategory", "operatingHours", "documents"]
  );
  if (typeof input.confirmPassword !== "string" || input.confirmPassword !== input.password) {
    throw new AuthError(400, "VALIDATION_ERROR", "Password confirmation does not match.", ["confirmPassword"]);
  }
  if (typeof input.name !== "string" || input.name.trim().length < 2 || input.name.trim().length > 100) {
    throw new AuthError(400, "VALIDATION_ERROR", "Owner name must be between 2 and 100 characters.", ["name"]);
  }
  if (typeof input.phone !== "string" || input.phone.trim().length < 7 || input.phone.trim().length > 25) {
    throw new AuthError(400, "VALIDATION_ERROR", "Owner phone number is invalid.", ["phone"]);
  }
  if (typeof input.restaurantName !== "string" || input.restaurantName.trim().length < 2 || input.restaurantName.trim().length > 150) {
    throw new AuthError(400, "VALIDATION_ERROR", "Restaurant name must be between 2 and 150 characters.", ["restaurantName"]);
  }
  if (typeof input.restaurantAddress !== "string" || input.restaurantAddress.trim().length < 5 || input.restaurantAddress.trim().length > 300) {
    throw new AuthError(400, "VALIDATION_ERROR", "Restaurant address must be between 5 and 300 characters.", ["restaurantAddress"]);
  }
  const rawContactPhone = typeof input.contactPhone === "string" && input.contactPhone.trim()
    ? input.contactPhone.trim()
    : input.phone.trim();
  if (rawContactPhone.length < 7 || rawContactPhone.length > 25) {
    throw new AuthError(400, "VALIDATION_ERROR", "Restaurant contact phone is invalid.", ["contactPhone"]);
  }
  const contactEmail = typeof input.contactEmail === "string" && input.contactEmail.trim()
    ? readEmail(input.contactEmail)
    : readEmail(input.email);
  const documents = input.documents === undefined ? undefined : input.documents;
  if (documents !== undefined && (typeof documents !== "object" || documents === null || Array.isArray(documents))) {
    throw new AuthError(400, "VALIDATION_ERROR", "documents must be a JSON object.", ["documents"]);
  }
  return {
    name: input.name.trim(),
    email: readEmail(input.email),
    phone: input.phone.trim(),
    password: validateStrongPassword(input.password),
    restaurantName: input.restaurantName.trim(),
    restaurantDescription: typeof input.restaurantDescription === "string" ? input.restaurantDescription.trim().slice(0, 1000) : "",
    restaurantAddress: input.restaurantAddress.trim(),
    contactPhone: rawContactPhone,
    contactEmail,
    ...(typeof input.cuisineCategory === "string" ? { cuisineCategory: input.cuisineCategory.trim().slice(0, 100) } : {}),
    ...(typeof input.operatingHours === "string" ? { operatingHours: input.operatingHours.trim().slice(0, 300) } : {}),
    ...(documents ? { documents: documents as Record<string, unknown> } : {})
  };
}

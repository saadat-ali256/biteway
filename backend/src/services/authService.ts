import type { HydratedDocument } from "mongoose";
import { User } from "../models/User";
import type { PublicUser } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { hashPassword, verifyPassword } from "../utils/password";
import { assertAuthSecretsConfigured } from "../utils/authTokens";
import {
  generateOtp,
  hashOtp,
  OTP_EXPIRY_MS,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  otpMatches
} from "../utils/otp";
import { assertEmailDeliveryConfigured, sendOtpEmail } from "./emailService";
import type { EmailInput, LoginInput, OtpInput, RegisterInput, ResetPasswordInput } from "../validation/authValidation";
import { disconnectNotificationUser } from "./notificationSocket";

type UserDoc = HydratedDocument<{
  _id: unknown;
  name: string;
  email: string;
  phone?: string;
  clerkUserId?: string;
  passwordHash?: string;
  role: "CUSTOMER" | "RESTAURANT" | "RESTAURANT_OWNER" | "RIDER" | "ADMIN" | "SUPER_ADMIN";
  status: "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";
  emailVerified: boolean;
  tokenVersion: number;
  emailVerificationOtpHash?: string;
  emailVerificationOtpExpiresAt?: Date;
  emailVerificationOtpAttempts: number;
  emailVerificationOtpSentAt?: Date;
  passwordResetOtpHash?: string;
  passwordResetOtpExpiresAt?: Date;
  passwordResetOtpAttempts: number;
  passwordResetOtpSentAt?: Date;
  createdAt: Date;
}>;

type OtpPurpose = "verification" | "password-reset";

export function toPublicUser(user: UserDoc): PublicUser {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    ...(user.phone ? { phone: user.phone } : {}),
    role: user.role,
    status: user.status,
    emailVerified: user.emailVerified,
    createdAt: user.createdAt
  };
}

function otpFields(purpose: OtpPurpose) {
  return purpose === "verification"
    ? {
        hash: "emailVerificationOtpHash",
        expiresAt: "emailVerificationOtpExpiresAt",
        attempts: "emailVerificationOtpAttempts",
        sentAt: "emailVerificationOtpSentAt"
      } as const
    : {
        hash: "passwordResetOtpHash",
        expiresAt: "passwordResetOtpExpiresAt",
        attempts: "passwordResetOtpAttempts",
        sentAt: "passwordResetOtpSentAt"
      } as const;
}

function otpSelect(purpose: OtpPurpose): string {
  const fields = otpFields(purpose);
  return `+${fields.hash} +${fields.expiresAt} +${fields.attempts} +${fields.sentAt}`;
}

async function dispatchOtp(user: UserDoc, purpose: OtpPurpose): Promise<void> {
  const code = generateOtp();
  const fields = otpFields(purpose);
  const now = new Date();
  user.set({
    [fields.hash]: hashOtp(user.email, purpose, code),
    [fields.expiresAt]: new Date(now.getTime() + OTP_EXPIRY_MS),
    [fields.attempts]: 0,
    [fields.sentAt]: now
  });
  await user.save();
  try {
    await sendOtpEmail({ email: user.email, name: user.name, code, purpose });
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Unable to deliver the email. Please try again later.");
  }
}

function enforceCooldown(user: UserDoc, purpose: OtpPurpose): void {
  const sentAt = user.get(otpFields(purpose).sentAt) as Date | undefined;
  if (sentAt && Date.now() - sentAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
    throw new AuthError(429, "RATE_LIMITED", "Please wait before requesting another code.");
  }
}

async function checkOtp(email: string, code: string, purpose: OtpPurpose): Promise<UserDoc> {
  const fields = otpFields(purpose);
  const user = await User.findOne({ email }).select(`${otpSelect(purpose)} +tokenVersion`) as UserDoc | null;
  if (!user) throw new AuthError(400, "OTP_INVALID", "The code is invalid or has expired.");
  const storedHash = user.get(fields.hash) as string | undefined;
  const expiresAt = user.get(fields.expiresAt) as Date | undefined;
  const attempts = (user.get(fields.attempts) as number | undefined) ?? 0;
  if (!storedHash || !expiresAt || attempts >= OTP_MAX_ATTEMPTS) {
    throw new AuthError(400, "OTP_INVALID", "The code is invalid or has expired.");
  }
  if (expiresAt.getTime() <= Date.now()) {
    await User.updateOne(
      { _id: user._id, [fields.hash]: storedHash },
      { $unset: { [fields.hash]: "", [fields.expiresAt]: "" } }
    );
    throw new AuthError(400, "OTP_EXPIRED", "The code has expired. Request a new one.");
  }
  if (!otpMatches(email, purpose, code, storedHash)) {
    const attemptUpdate = await User.updateOne(
      {
        _id: user._id,
        [fields.hash]: storedHash,
        [fields.expiresAt]: { $gt: new Date() },
        [fields.attempts]: { $lt: OTP_MAX_ATTEMPTS }
      },
      { $inc: { [fields.attempts]: 1 } }
    );
    if (attemptUpdate.modifiedCount === 1) {
      await User.updateOne(
        { _id: user._id, [fields.hash]: storedHash, [fields.attempts]: { $gte: OTP_MAX_ATTEMPTS } },
        { $unset: { [fields.hash]: "", [fields.expiresAt]: "" } }
      );
    }
    throw new AuthError(400, "OTP_INVALID", "The code is invalid or has expired.");
  }
  const consumed = await User.findOneAndUpdate(
    {
      _id: user._id,
      [fields.hash]: storedHash,
      [fields.expiresAt]: { $gt: new Date() },
      [fields.attempts]: { $lt: OTP_MAX_ATTEMPTS }
    },
    {
      $unset: { [fields.hash]: "", [fields.expiresAt]: "" },
      $set: { [fields.attempts]: 0 }
    },
    { new: true }
  ).select("+tokenVersion");
  if (!consumed) throw new AuthError(400, "OTP_INVALID", "The code is invalid or has expired.");
  return consumed as UserDoc;
}

export async function register(input: RegisterInput): Promise<{ email: string }> {
  assertAuthSecretsConfigured();
  assertEmailDeliveryConfigured();
  const existing = await User.exists({ email: input.email });
  if (existing) throw new AuthError(409, "DUPLICATE_KEY", "An account with this email already exists.");
  const user = await User.create({
    name: input.name,
    email: input.email,
    phone: input.phone,
    passwordHash: await hashPassword(input.password),
    role: "CUSTOMER",
    status: "ACTIVE",
    emailVerified: false,
    tokenVersion: 0
  });
  try {
    await dispatchOtp(user as UserDoc, "verification");
  } catch (error) {
    await User.deleteOne({ _id: user._id, emailVerified: false });
    throw error;
  }
  return { email: user.email };
}

export async function resendOtp(input: EmailInput, purpose: OtpPurpose): Promise<void> {
  assertAuthSecretsConfigured();
  assertEmailDeliveryConfigured();
  const user = await User.findOne({ email: input.email }).select(otpSelect(purpose)) as UserDoc | null;
  if (!user || (purpose === "verification" && user.emailVerified) ||
    (purpose === "password-reset" && !user.emailVerified)) return;
  enforceCooldown(user, purpose);
  await dispatchOtp(user, purpose);
}

export async function verifyEmail(input: OtpInput): Promise<UserDoc> {
  assertAuthSecretsConfigured();
  const user = await checkOtp(input.email, input.otp, "verification");
  user.emailVerified = true;
  await user.save();
  return user;
}

export async function verifyRestaurantOwnerEmail(input: OtpInput): Promise<UserDoc> {
  assertAuthSecretsConfigured();
  const user = await checkOtp(input.email, input.otp, "verification");
  if (user.role !== "RESTAURANT_OWNER" && user.role !== "RESTAURANT") {
    throw new AuthError(400, "VALIDATION_ERROR", "This verification flow is only for restaurant owners.");
  }
  user.emailVerified = true;
  await user.save();
  return user;
}

export async function verifyRiderEmail(input: OtpInput): Promise<UserDoc> {
  assertAuthSecretsConfigured();
  const user = await checkOtp(input.email, input.otp, "verification");
  if (user.role !== "RIDER") {
    throw new AuthError(400, "VALIDATION_ERROR", "This verification flow is only for riders.");
  }
  user.emailVerified = true;
  await user.save();
  return user;
}

function normalizePhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.startsWith("00") ? digits.slice(2) : digits;
}

function canonicalPhoneDigits(phone: string): string {
  let digits = normalizePhoneDigits(phone);
  if (digits.startsWith("92") && digits.length >= 12) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0") && digits.length >= 10) {
    digits = digits.slice(1);
  }
  return digits;
}

function phoneMatchesIdentifier(storedPhone: string | undefined, identifierDigits: string): boolean {
  if (!storedPhone) return false;
  const storedDigits = canonicalPhoneDigits(storedPhone);
  const normalizedIdentifier = canonicalPhoneDigits(identifierDigits);
  if (!storedDigits || !normalizedIdentifier) return false;
  if (storedDigits === normalizedIdentifier) return true;
  if (storedDigits.length >= 10 && normalizedIdentifier.length >= 10) {
    return storedDigits.slice(-10) === normalizedIdentifier.slice(-10);
  }
  return storedDigits.slice(-7) === normalizedIdentifier.slice(-7);
}

export async function login(input: LoginInput): Promise<UserDoc> {
  assertAuthSecretsConfigured();
  let user: UserDoc | null = null;
  if (input.kind === "email") {
    // The schema lowercases emails on writes, but accounts created before that
    // normalization can still contain mixed-case values. Use the matching
    // collation index so those accounts remain usable without a data migration.
    // Limit to two so duplicate legacy identities cannot select an arbitrary account.
    const candidates = await User.find({ email: input.identifier })
      .collation({ locale: "en", strength: 2 })
      .limit(2)
      .select("+passwordHash +tokenVersion") as UserDoc[];
    if (candidates.length > 1) {
      throw new AuthError(409, "CONFLICT", "Multiple accounts share this email address. Please contact BiteWay support.");
    }
    const candidate = candidates[0] ?? null;
    if (!candidate?.passwordHash) {
      throw new AuthError(401, "INVALID_CREDENTIALS", "Email/phone or password is incorrect.");
    }
    const passwordMatch = await verifyPassword(input.password, candidate.passwordHash);
    if (!passwordMatch) {
      throw new AuthError(401, "INVALID_CREDENTIALS", "Email/phone or password is incorrect.");
    }
    user = candidate;
  } else {
    const identifierDigits = canonicalPhoneDigits(input.identifier);
    const tailDigits = identifierDigits.slice(-7).split("").map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^\\d]*");
    const candidates = await User.find({
      phone: { $regex: new RegExp(`${tailDigits}$`) }
    }).select("+passwordHash +tokenVersion") as UserDoc[];
    const matchingCandidates: UserDoc[] = [];
    for (const candidate of candidates) {
      if (!phoneMatchesIdentifier(candidate.phone, identifierDigits)) continue;
      if (candidate.passwordHash && await verifyPassword(input.password, candidate.passwordHash)) {
        matchingCandidates.push(candidate);
      }
    }
    if (matchingCandidates.length > 1) {
      throw new AuthError(
        409,
        "CONFLICT",
        "Multiple accounts share this phone number. Please sign in with your email address instead."
      );
    }
    user = matchingCandidates[0] ?? null;
    if (!user) {
      throw new AuthError(401, "INVALID_CREDENTIALS", "Email/phone or password is incorrect.");
    }
  }
  if (!user.emailVerified) {
    throw new AuthError(
      403,
      "EMAIL_NOT_VERIFIED",
      "Please verify your email before signing in. Check your inbox for the verification code."
    );
  }
  const canAccessRestrictedAccount =
    (user.role === "RESTAURANT_OWNER" || user.role === "RESTAURANT") &&
    ["PENDING", "REJECTED", "SUSPENDED"].includes(user.status);
  const canAccessPendingRider = user.role === "RIDER" && user.status === "PENDING";
  if (user.status !== "ACTIVE" && !canAccessRestrictedAccount && !canAccessPendingRider) {
    const message = user.status === "SUSPENDED"
      ? "This account is suspended. Please contact BiteWay support."
      : user.status === "REJECTED"
        ? "This account was not approved. Please contact BiteWay support."
        : "This account is not active yet. Please contact BiteWay support.";
    throw new AuthError(403, "FORBIDDEN", message);
  }
  return user;
}

export async function requestPasswordReset(input: EmailInput): Promise<void> {
  assertAuthSecretsConfigured();
  assertEmailDeliveryConfigured();
  const user = await User.findOne({ email: input.email }).select(otpSelect("password-reset")) as UserDoc | null;
  if (!user || !user.emailVerified) return;
  try {
    enforceCooldown(user, "password-reset");
  } catch (error) {
    if (error instanceof AuthError && error.code === "RATE_LIMITED") return;
    throw error;
  }
  await dispatchOtp(user, "password-reset");
}

export async function resetPassword(input: ResetPasswordInput): Promise<void> {
  assertAuthSecretsConfigured();
  const user = await checkOtp(input.email, input.otp, "password-reset");
  user.passwordHash = await hashPassword(input.password);
  user.tokenVersion = ((user.tokenVersion as number | undefined) ?? 0) + 1;
  await user.save();
  disconnectNotificationUser(String(user._id));
}

export async function getAuthenticatedUser(userId: string): Promise<UserDoc | null> {
  return User.findById(userId);
}

export async function linkClerkIdentity(mongoUserId: string, clerkUserId: string): Promise<void> {
  if (!/^user_[A-Za-z0-9]+$/.test(clerkUserId)) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }

  const user = await User.findById(mongoUserId).select("clerkUserId");
  if (!user) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  if (user.clerkUserId === clerkUserId) return;
  if (user.clerkUserId) {
    throw new AuthError(409, "DUPLICATE_KEY", "This FoodDelivery account is already linked.");
  }

  const existingLink = await User.exists({ clerkUserId });
  if (existingLink) {
    throw new AuthError(409, "DUPLICATE_KEY", "This Clerk identity is already linked.");
  }

  const updated = await User.updateOne(
    {
      _id: user._id,
      $or: [{ clerkUserId: { $exists: false } }, { clerkUserId: null }]
    },
    { $set: { clerkUserId } }
  );
  if (updated.modifiedCount === 1) return;

  const current = await User.findById(mongoUserId).select("clerkUserId").lean();
  if (current?.clerkUserId === clerkUserId) return;
  throw new AuthError(409, "DUPLICATE_KEY", "The identity could not be linked to this account.");
}

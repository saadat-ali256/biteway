import { User } from "../models/User";
import { RiderProfile } from "../models/RiderProfile";
import { AuthError } from "../utils/authErrors";
import { hashPassword } from "../utils/password";
import { assertAuthSecretsConfigured } from "../utils/authTokens";
import { assertEmailDeliveryConfigured, sendOtpEmail } from "./emailService";
import { generateOtp, hashOtp, OTP_EXPIRY_MS } from "../utils/otp";
import { storeRiderDocument, type RiderDocumentInput } from "../utils/riderDocumentStorage";
import type { RiderRegistrationInput } from "../validation/riderValidation";
import { RiderError } from "../utils/riderErrors";
import { PrivateDocumentStorageError } from "../utils/privateDocumentStorage";
import { notifyRegistrationForReview, notifySafely } from "./notificationEvents";

function documentInput(value: unknown): RiderDocumentInput {
  if (typeof value !== "object" || value === null) throw new RiderError(400, "VALIDATION_ERROR", "Document information is invalid.", ["documents"]);
  const input = value as Record<string, unknown>;
  if (typeof input.fileName !== "string" || typeof input.mimeType !== "string" || typeof input.base64 !== "string") {
    throw new RiderError(400, "VALIDATION_ERROR", "Document information is incomplete.", ["documents"]);
  }
  if (input.fileName.length > 180 || input.base64.length > 14_000_000) {
    throw new RiderError(400, "VALIDATION_ERROR", "Document is too large.", ["documents"]);
  }
  return { fileName: input.fileName, mimeType: input.mimeType, base64: input.base64 };
}

function mask(value: string, visible = 4): string {
  const compact = value.replace(/\s/g, "");
  if (compact.length <= visible) return "*".repeat(compact.length);
  return `${"*".repeat(Math.max(4, compact.length - visible))}${compact.slice(-visible)}`;
}

export async function registerRider(input: RiderRegistrationInput): Promise<{ email: string }> {
  assertAuthSecretsConfigured();
  assertEmailDeliveryConfigured();
  const existing = await User.exists({ email: input.email });
  if (existing) throw new AuthError(409, "DUPLICATE_KEY", "An account with this email already exists.");

  let cnicFront: Awaited<ReturnType<typeof storeRiderDocument>> | undefined;
  let cnicBack: Awaited<ReturnType<typeof storeRiderDocument>> | undefined;
  let profilePhoto: Awaited<ReturnType<typeof storeRiderDocument>> | undefined;
  let drivingLicense: Awaited<ReturnType<typeof storeRiderDocument>> | undefined;
  let vehicleRegistration: Awaited<ReturnType<typeof storeRiderDocument>> | undefined;
  if (input.documents) {
    try {
      [cnicFront, cnicBack, profilePhoto, drivingLicense, vehicleRegistration] = await Promise.all([
        input.documents.cnicFront ? storeRiderDocument("CNIC_FRONT", documentInput(input.documents.cnicFront)) : Promise.resolve(undefined),
        input.documents.cnicBack ? storeRiderDocument("CNIC_BACK", documentInput(input.documents.cnicBack)) : Promise.resolve(undefined),
        input.documents.profilePhoto ? storeRiderDocument("PROFILE_PHOTO", documentInput(input.documents.profilePhoto)) : Promise.resolve(undefined),
        input.documents.drivingLicense ? storeRiderDocument("LICENSE", documentInput(input.documents.drivingLicense)) : Promise.resolve(undefined),
        input.documents.vehicleRegistration ? storeRiderDocument("VEHICLE_REGISTRATION", documentInput(input.documents.vehicleRegistration)) : Promise.resolve(undefined)
      ]);
    } catch (error) {
      if (error instanceof RiderError) throw error;
      if (error instanceof PrivateDocumentStorageError) throw error;
      throw new RiderError(400, "VALIDATION_ERROR", error instanceof Error ? error.message : "Document upload failed.", ["documents"]);
    }
  }

  const user = await User.create({
    name: input.name,
    email: input.email,
    phone: input.phone,
    passwordHash: await hashPassword(input.password),
    role: "RIDER",
    status: "PENDING",
    emailVerified: false,
    tokenVersion: 0
  });

  type RiderDocKind = "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION" | "PROFILE_PHOTO" | "INSURANCE";
  const riderProfile = await RiderProfile.create({
    userId: user._id,
    name: input.name,
    email: input.email,
    phone: input.phone,
    ...(input.address ? { address: input.address } : {}),
    ...(input.dateOfBirth ? { dateOfBirth: new Date(input.dateOfBirth) } : {}),
    ...(profilePhoto ? { profilePhoto: { ...profilePhoto, kind: profilePhoto.kind as RiderDocKind } } : {}),
    cnicNumber: input.cnicNumber,
    cnicMasked: mask(input.cnicNumber),
    ...(cnicFront ? { cnicFront: { ...cnicFront, kind: cnicFront.kind as RiderDocKind } } : {}),
    ...(cnicBack ? { cnicBack: { ...cnicBack, kind: cnicBack.kind as RiderDocKind } } : {}),
    ...(input.drivingLicenseNumber ? {
      drivingLicenseNumber: input.drivingLicenseNumber,
      licenseMasked: mask(input.drivingLicenseNumber)
    } : {}),
    ...(drivingLicense ? { drivingLicenseImage: { ...drivingLicense, kind: drivingLicense.kind as RiderDocKind } } : {}),
    ...(input.licenseExpiryDate ? { licenseExpiryDate: new Date(input.licenseExpiryDate) } : {}),
    vehicleType: input.vehicleType,
    ...(input.vehicleMake ? { vehicleMake: input.vehicleMake } : {}),
    ...(input.vehicleModel ? { vehicleModel: input.vehicleModel } : {}),
    ...(input.vehicleMake || input.vehicleModel ? { vehicleMakeModel: `${input.vehicleMake ?? ""} ${input.vehicleModel ?? ""}`.trim() } : {}),
    ...(input.vehicleRegistrationNumber ? {
      vehicleRegistrationNumber: input.vehicleRegistrationNumber,
      vehicleRegistrationMasked: mask(input.vehicleRegistrationNumber)
    } : {}),
    ...(vehicleRegistration ? { vehicleRegistrationDocument: { ...vehicleRegistration, kind: vehicleRegistration.kind as RiderDocKind } } : {}),
    ...(input.vehicleColor ? { vehicleColor: input.vehicleColor } : {}),
    status: "PENDING",
    availabilityStatus: "OFFLINE"
  });
  await notifySafely(`rider-review:${riderProfile._id}`, () => notifyRegistrationForReview("RIDER", riderProfile._id));

  const code = generateOtp();
  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        emailVerificationOtpHash: hashOtp(input.email, "verification", code),
        emailVerificationOtpExpiresAt: new Date(Date.now() + OTP_EXPIRY_MS),
        emailVerificationOtpAttempts: 0,
        emailVerificationOtpSentAt: new Date()
      }
    }
  );
  try {
    await sendOtpEmail({ email: input.email, name: input.name, code, purpose: "verification" });
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError(503, "EMAIL_DELIVERY_UNAVAILABLE", "Unable to deliver the email. Please try again later.");
  }
  return { email: input.email };
}

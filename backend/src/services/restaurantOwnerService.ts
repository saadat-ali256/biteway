import type { HydratedDocument } from "mongoose";
import { User } from "../models/User";
import { Restaurant } from "../models/Restaurant";
import { AuthError } from "../utils/authErrors";
import { hashPassword } from "../utils/password";
import { assertAuthSecretsConfigured } from "../utils/authTokens";
import { assertEmailDeliveryConfigured, sendOtpEmail } from "./emailService";
import { generateOtp, hashOtp, OTP_EXPIRY_MS } from "../utils/otp";
import type { RestaurantOwnerRegisterInput } from "../validation/authValidation";
import { storeRestaurantDocument, type RestaurantDocumentInput } from "../utils/restaurantDocumentStorage";
import { notifyRegistrationForReview, notifySafely } from "./notificationEvents";

type UserDoc = HydratedDocument<{
  _id: unknown;
  name: string;
  email: string;
  role: string;
  status: string;
  emailVerified: boolean;
  tokenVersion: number;
  createdAt: Date;
}>;

function documentInput(value: unknown): RestaurantDocumentInput | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const input = value as Record<string, unknown>;
  if (typeof input.fileName !== "string" || typeof input.mimeType !== "string" || typeof input.base64 !== "string") {
    throw new AuthError(400, "VALIDATION_ERROR", "Document information is incomplete.", ["documents"]);
  }
  if (input.fileName.length > 180 || input.base64.length > 14_000_000) {
    throw new AuthError(400, "VALIDATION_ERROR", "Document is too large.", ["documents"]);
  }
  return { fileName: input.fileName, mimeType: input.mimeType, base64: input.base64 };
}

export async function registerRestaurantOwner(input: RestaurantOwnerRegisterInput): Promise<{ email: string }> {
  assertAuthSecretsConfigured();
  assertEmailDeliveryConfigured();
  const existing = await User.exists({ email: input.email });
  if (existing) throw new AuthError(409, "DUPLICATE_KEY", "An account with this email already exists.");

  const [logo, cover, business, identity] = await Promise.all([
    input.documents?.logo ? storeRestaurantDocument("LOGO", documentInput(input.documents.logo)!) : Promise.resolve(undefined),
    input.documents?.coverImage ? storeRestaurantDocument("COVER", documentInput(input.documents.coverImage)!) : Promise.resolve(undefined),
    input.documents?.businessRegistration ? storeRestaurantDocument("BUSINESS_REGISTRATION", documentInput(input.documents.businessRegistration)!) : Promise.resolve(undefined),
    input.documents?.ownerIdentity ? storeRestaurantDocument("OWNER_IDENTITY", documentInput(input.documents.ownerIdentity)!) : Promise.resolve(undefined)
  ]);

  const user = await User.create({
    name: input.name,
    email: input.email,
    phone: input.phone,
    passwordHash: await hashPassword(input.password),
    role: "RESTAURANT_OWNER",
    status: "PENDING",
    emailVerified: false,
    tokenVersion: 0
  });

  const restaurant = await Restaurant.create({
    ownerId: user._id,
    name: input.restaurantName,
    description: input.restaurantDescription,
    address: input.restaurantAddress,
    status: "PENDING",
    contactPhone: input.contactPhone,
    contactEmail: input.contactEmail,
    cuisineCategory: input.cuisineCategory,
    operatingHours: input.operatingHours,
    ...(logo ? { logo } : {}),
    ...(cover ? { coverImage: cover } : {}),
    ...(business ? { businessRegistrationDocument: business } : {}),
    ...(identity ? { ownerIdentityDocument: identity } : {})
  });
  await notifySafely(`restaurant-review:${restaurant._id}`, () => notifyRegistrationForReview("RESTAURANT", restaurant._id));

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

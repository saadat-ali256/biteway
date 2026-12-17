import { Schema, model } from "mongoose";

const userSchema = new Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String },
  stripeCustomerId: { type: String, trim: true, maxlength: 200, default: null, select: false },
  clerkUserId: { type: String },
  passwordHash: { type: String, select: false },
  role: { type: String, enum: ["CUSTOMER","RESTAURANT","RESTAURANT_OWNER","RIDER","ADMIN","SUPER_ADMIN"], required: true },
  customPermissions: { type: [String], default: undefined },
  status: { type: String, enum: ["PENDING","ACTIVE","SUSPENDED","REJECTED"], default: "PENDING" },
  emailVerified: { type: Boolean, default: false },
  tokenVersion: { type: Number, default: 0, min: 0, select: false },
  emailVerificationOtpHash: { type: String, select: false },
  emailVerificationOtpExpiresAt: { type: Date, select: false },
  emailVerificationOtpAttempts: { type: Number, default: 0, select: false },
  emailVerificationOtpSentAt: { type: Date, select: false },
  passwordResetOtpHash: { type: String, select: false },
  passwordResetOtpExpiresAt: { type: Date, select: false },
  passwordResetOtpAttempts: { type: Number, default: 0, select: false },
  passwordResetOtpSentAt: { type: Date, select: false }
}, { timestamps: true });

userSchema.index({ role: 1, status: 1 });
userSchema.index(
  { email: 1 },
  { collation: { locale: "en", strength: 2 }, name: "email_case_insensitive_lookup" }
);
userSchema.index(
  { clerkUserId: 1 },
  { unique: true, sparse: true, name: "unique_clerk_user_id" }
);
userSchema.index(
  { role: 1 },
  { unique: true, partialFilterExpression: { role: "SUPER_ADMIN" }, name: "unique_super_admin_role" }
);

export const User = model("User", userSchema);

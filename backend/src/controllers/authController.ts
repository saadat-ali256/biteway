import type { NextFunction, Request, Response } from "express";
import { getAuth } from "@clerk/express";
import { User } from "../models/User";
import { CommunityProfile } from "../models/CommunityProfile";
import { accessTokenTtlSeconds, createAccessToken, rememberMeTokenTtlSeconds } from "../utils/authTokens";
import { clearAccessCookie, setAccessCookie, setCsrfCookie, CSRF_COOKIE, getCookie } from "../utils/authCookies";
import { AuthError } from "../utils/authErrors";
import {
  getAuthenticatedUser,
  linkClerkIdentity,
  login,
  register,
  requestPasswordReset,
  resetPassword,
  resendOtp,
  toPublicUser,
  verifyEmail,
  verifyRestaurantOwnerEmail,
  verifyRiderEmail
} from "../services/authService";
import { validateEmail, validateLogin, validateOtp, validateRegister, validateResetPassword } from "../validation/authValidation";
import { validateRestaurantOwnerRegister } from "../validation/authValidation";
import { registerRestaurantOwner } from "../services/restaurantOwnerService";
import { validateRiderRegistration } from "../validation/riderValidation";
import { registerRider } from "../services/riderRegistrationService";
import { disconnectNotificationUser } from "../services/notificationSocket";
import type { AuthenticatedRequest } from "../types/auth";
import { canonicalRole, ROLE_PERMISSIONS } from "../utils/permissions";
import { resolveClerkConfig } from "../config/env";

function respondError(next: NextFunction, error: unknown): void {
  next(error);
}

export function issueCsrfToken(req: Request, res: Response): void {
  const existingToken = getCookie(req, CSRF_COOKIE);
  const csrfToken = existingToken && /^[A-Za-z0-9_-]{43}$/.test(existingToken)
    ? existingToken
    : setCsrfCookie(res);
  res.json({ success: true, message: "Request security token issued.", data: { csrfToken } });
}

export async function registerUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await register(validateRegister(req.body));
    res.status(201).json({
      success: true,
      message: "Account created. Check your email for a verification code.",
      data: { email: result.email, emailVerified: false }
    });
  } catch (error) {
    respondError(next, error);
  }
}

export async function verifyEmailCode(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await verifyEmail(validateOtp(req.body));
    const version = (user.tokenVersion as number | undefined) ?? 0;
    setAccessCookie(res, createAccessToken(String(user._id), version));
    res.json({
      success: true,
      message: "Email verified successfully.",
      data: { user: toPublicUser(user) }
    });
  } catch (error) {
    respondError(next, error);
  }
}

export async function resendEmailCode(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const body = req.body as Record<string, unknown>;
    if (body && Object.keys(body).some((key) => key !== "email" && key !== "purpose")) {
      throw new AuthError(400, "VALIDATION_ERROR", "Request contains unsupported fields.");
    }
    const purpose = body?.purpose === undefined ? "verification" : body.purpose;
    if (purpose !== "verification" && purpose !== "password-reset") {
      throw new AuthError(400, "VALIDATION_ERROR", "Purpose must be verification or password-reset.", ["purpose"]);
    }
    const email = validateEmail({ email: body?.email });
    await resendOtp(email, purpose);
    res.json({ success: true, message: "If the account is eligible, a new code will be sent.", data: null });
  } catch (error) {
    respondError(next, error);
  }
}

export async function loginUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const loginInput = validateLogin(req.body);
    const user = await login(loginInput);
    const version = (user.tokenVersion as number | undefined) ?? 0;
    const ttlSeconds = loginInput.rememberMe ? rememberMeTokenTtlSeconds() : accessTokenTtlSeconds();
    setAccessCookie(
      res,
      createAccessToken(String(user._id), version, ttlSeconds, loginInput.rememberMe),
      loginInput.rememberMe ? ttlSeconds : undefined
    );
    res.json({ success: true, message: "Signed in successfully.", data: { user: toPublicUser(user) } });
  } catch (error) {
    respondError(next, error);
  }
}

export async function requestPasswordResetCode(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await requestPasswordReset(validateEmail(req.body));
    res.json({
      success: true,
      message: "If an eligible account exists, a password reset code will be sent.",
      data: null
    });
  } catch (error) {
    respondError(next, error);
  }
}

export async function resetPasswordWithCode(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await resetPassword(validateResetPassword(req.body));
    clearAccessCookie(res);
    res.json({ success: true, message: "Password reset successfully. Sign in with your new password.", data: null });
  } catch (error) {
    respondError(next, error);
  }
}

export async function getMe(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).authenticatedUserId;
    if (!userId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    const [user, profile] = await Promise.all([
      getAuthenticatedUser(String(userId)),
      CommunityProfile.findOne({ userId: String(userId) }).select("avatarUrl").lean()
    ]);
    if (!user) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    res.json({
      success: true,
      message: "Account retrieved successfully.",
      data: { user: { ...toPublicUser(user), avatarUrl: profile?.avatarUrl ?? null } }
    });
  } catch (error) {
    respondError(next, error);
  }
}

export async function updateMyProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const auth = req as AuthenticatedRequest;
    if (!auth.authenticatedUserId ||
      (auth.authenticatedUserRole !== "SUPER_ADMIN" && auth.authenticatedUserRole !== "ADMIN")) {
      throw new AuthError(403, "FORBIDDEN", "Administrator access is required.");
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some((key) => key !== "name" && key !== "phone")) {
      throw new AuthError(400, "VALIDATION_ERROR", "Request must contain only name and phone fields.");
    }

    if (typeof body.name !== "string") {
      throw new AuthError(400, "VALIDATION_ERROR", "Name is required.", ["name"]);
    }
    const name = body.name.trim();
    if (name.length < 2 || name.length > 60) {
      throw new AuthError(400, "VALIDATION_ERROR", "Name must be 2 to 60 characters.", ["name"]);
    }

    const updates: { name: string; phone?: string } = { name };
    if (body.phone !== undefined) {
      if (typeof body.phone !== "string") {
        throw new AuthError(400, "VALIDATION_ERROR", "Phone must be a string.", ["phone"]);
      }
      const phone = body.phone.trim();
      if (phone.length > 25) {
        throw new AuthError(400, "VALIDATION_ERROR", "Phone must be 25 characters or less.", ["phone"]);
      }
      updates.phone = phone;
    }

    const user = await User.findByIdAndUpdate(
      auth.authenticatedUserId,
      { $set: updates },
      { new: true, runValidators: true }
    );
    if (!user) throw new AuthError(404, "NOT_FOUND", "Account was not found.");

    await CommunityProfile.updateOne(
      { userId: auth.authenticatedUserId },
      { $set: { displayName: name } }
    );
    const [updatedUser, profile] = await Promise.all([
      getAuthenticatedUser(String(auth.authenticatedUserId)),
      CommunityProfile.findOne({ userId: auth.authenticatedUserId }).select("avatarUrl").lean()
    ]);
    if (!updatedUser) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    res.json({
      success: true,
      message: "Profile updated successfully.",
      data: { user: { ...toPublicUser(updatedUser), avatarUrl: profile?.avatarUrl ?? null } }
    });
  } catch (error) {
    respondError(next, error);
  }
}

export async function getRbacContext(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).authenticatedUserId;
    const role = (req as AuthenticatedRequest).authenticatedUserRole;
    if (!userId || !role) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    const rbacRole = canonicalRole(role);
    res.json({
      success: true,
      message: "RBAC context retrieved successfully.",
      data: { role: rbacRole, permissions: ROLE_PERMISSIONS[rbacRole] }
    });
  } catch (error) {
    respondError(next, error);
  }
}

export async function linkClerkAccount(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length !== 0) {
      throw new AuthError(400, "VALIDATION_ERROR", "Request must not include account or role data.");
    }
    const mongoUserId = (req as AuthenticatedRequest).authenticatedUserId;
    if (!resolveClerkConfig().enabled) {
      throw new AuthError(503, "AUTH_CONFIGURATION_ERROR", "Clerk authentication is not configured.");
    }
    const clerkUserId = getAuth(req).userId;
    if (!mongoUserId || !clerkUserId) {
      throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Sign in to both accounts before linking them.");
    }
    await linkClerkIdentity(String(mongoUserId), clerkUserId);
    res.json({
      success: true,
      message: "Clerk identity linked to your FoodDelivery account.",
      data: null
    });
  } catch (error) {
    respondError(next, error);
  }
}

export async function registerRestaurantOwnerUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await registerRestaurantOwner(validateRestaurantOwnerRegister(req.body));
    res.status(201).json({
      success: true,
      message: "Restaurant owner account and application created. Verify the email to continue.",
      data: { email: result.email, emailVerified: false, status: "PENDING" }
    });
  } catch (error) { respondError(next, error); }
}

export async function registerRiderUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await registerRider(validateRiderRegistration(req.body));
    res.status(201).json({
      success: true,
      message: "Rider account and application created. Verify the email to continue.",
      data: { email: result.email, emailVerified: false, status: "PENDING" }
    });
  } catch (error) { respondError(next, error); }
}

export async function verifyRestaurantOwnerEmailCode(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await verifyRestaurantOwnerEmail(validateOtp(req.body));
    setAccessCookie(res, createAccessToken(String(user._id), (user.tokenVersion as number | undefined) ?? 0));
    res.json({
      success: true,
      message: "Restaurant owner email verified. Your application is pending review.",
      data: { user: toPublicUser(user) }
    });
  } catch (error) { respondError(next, error); }
}

export async function verifyRiderEmailCode(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await verifyRiderEmail(validateOtp(req.body));
    setAccessCookie(res, createAccessToken(String(user._id), (user.tokenVersion as number | undefined) ?? 0));
    res.json({
      success: true,
      message: "Rider email verified. Your application is pending review.",
      data: { user: toPublicUser(user) }
    });
  } catch (error) { respondError(next, error); }
}

export async function logout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).authenticatedUserId;
    if (!userId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
    disconnectNotificationUser(userId.toString());
    clearAccessCookie(res);
    res.json({ success: true, message: "Signed out successfully.", data: null });
  } catch (error) {
    respondError(next, error);
  }
}

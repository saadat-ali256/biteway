import type { NextFunction, Request, Response } from "express";
import type { JwtPayload } from "jsonwebtoken";
import { getAuth } from "@clerk/express";
import mongoose from "mongoose";
import { User } from "../models/User";
import type { AuthenticatedRequest, UserRole, UserStatus } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { ACCESS_COOKIE, getCookie, setAccessCookie } from "../utils/authCookies";
import { accessTokenTtlSeconds, createAccessToken, isRememberMeToken, rememberMeTokenTtlSeconds, verifyAccessToken } from "../utils/authTokens";
import { resolveClerkConfig } from "../config/env";

function isAllowedAccount(role: UserRole, status: UserStatus): boolean {
  const isRestaurantOwner = role === "RESTAURANT_OWNER" || role === "RESTAURANT";
  const isRider = role === "RIDER";
  return status === "ACTIVE" ||
    (isRestaurantOwner && ["PENDING", "REJECTED", "SUSPENDED"].includes(status)) ||
    (isRider && status === "PENDING");
}

function setAuthenticatedUser(
  req: Request,
  user: { _id: mongoose.Types.ObjectId; role: UserRole; status: UserStatus; customPermissions?: string[] }
): void {
  const authenticatedRequest = req as AuthenticatedRequest;
  authenticatedRequest.authenticatedUserId = user._id;
  authenticatedRequest.authenticatedUserRole = user.role;
  authenticatedRequest.authenticatedUserStatus = user.status;
  authenticatedRequest.authenticatedUserPermissions = Array.isArray(user.customPermissions)
    ? user.customPermissions
    : undefined;
}

function forwardAuthenticationError(next: NextFunction, error: unknown): void {
  if (error instanceof AuthError) {
    next(error);
    return;
  }
  if (error instanceof mongoose.Error.CastError || error instanceof Error && error.name === "JsonWebTokenError") {
    next(new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required."));
    return;
  }
  next(error);
}

function refreshSessionCookie(
  res: Response,
  user: { _id: mongoose.Types.ObjectId; tokenVersion?: number },
  payload: JwtPayload
): void {
  if (typeof payload.exp !== "number") return;
  const rememberMe = isRememberMeToken(payload);
  const refreshThresholdSeconds = Math.floor(accessTokenTtlSeconds() / 2);
  if (payload.exp - Math.floor(Date.now() / 1000) > refreshThresholdSeconds) return;
  const ttlSeconds = rememberMe ? rememberMeTokenTtlSeconds() : accessTokenTtlSeconds();
  const token = createAccessToken(String(user._id), user.tokenVersion ?? 0, ttlSeconds, rememberMe);
  setAccessCookie(res, token, rememberMe ? ttlSeconds : undefined);
}

export async function authenticateLegacy(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const token = getCookie(req, ACCESS_COOKIE);
    if (!token) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    const payload = verifyAccessToken(token);
    if (!payload.sub || !mongoose.Types.ObjectId.isValid(payload.sub)) {
      throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    const user = await User.findById(payload.sub).select("+tokenVersion role status emailVerified customPermissions").lean();
    if (!user || user.emailVerified !== true ||
      !isAllowedAccount(user.role as UserRole, user.status as UserStatus) ||
      user.tokenVersion !== payload.ver) {
      throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    setAuthenticatedUser(req, user as { _id: mongoose.Types.ObjectId; role: UserRole; status: UserStatus; customPermissions?: string[] });
    refreshSessionCookie(res, user as { _id: mongoose.Types.ObjectId; tokenVersion?: number }, payload);
    next();
  } catch (error) {
    forwardAuthenticationError(next, error);
  }
}

export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (getCookie(req, ACCESS_COOKIE)) {
    await authenticateLegacy(req, res, next);
    return;
  }
  if (!resolveClerkConfig().enabled) {
    next(new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required."));
    return;
  }
  try {
    const clerkAuth = getAuth(req);
    if (!clerkAuth.isAuthenticated || !clerkAuth.userId) {
      throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    const user = await User.findOne({ clerkUserId: clerkAuth.userId }).select("role status emailVerified customPermissions").lean();
    if (!user || user.emailVerified !== true ||
      !isAllowedAccount(user.role as UserRole, user.status as UserStatus)) {
      throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    }
    setAuthenticatedUser(req, user as { _id: mongoose.Types.ObjectId; role: UserRole; status: UserStatus; customPermissions?: string[] });
    next();
  } catch (error) {
    forwardAuthenticationError(next, error);
  }
}

export async function optionalAuthenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const token = getCookie(req, ACCESS_COOKIE);
    if (token) {
      const payload = verifyAccessToken(token);
      if (payload.sub && mongoose.Types.ObjectId.isValid(payload.sub)) {
        const user = await User.findById(payload.sub).select("+tokenVersion role status emailVerified customPermissions").lean();
        if (user && user.emailVerified === true &&
          isAllowedAccount(user.role as UserRole, user.status as UserStatus) &&
          user.tokenVersion === payload.ver) {
          setAuthenticatedUser(req, user as { _id: mongoose.Types.ObjectId; role: UserRole; status: UserStatus; customPermissions?: string[] });
          refreshSessionCookie(res, user as { _id: mongoose.Types.ObjectId; tokenVersion?: number }, payload);
        }
      }
      next();
      return;
    }

    if (resolveClerkConfig().enabled) {
      const clerkAuth = getAuth(req);
      if (clerkAuth.isAuthenticated && clerkAuth.userId) {
        const user = await User.findOne({ clerkUserId: clerkAuth.userId }).select("role status emailVerified customPermissions").lean();
        if (user && user.emailVerified === true &&
          isAllowedAccount(user.role as UserRole, user.status as UserStatus)) {
          setAuthenticatedUser(req, user as { _id: mongoose.Types.ObjectId; role: UserRole; status: UserStatus; customPermissions?: string[] });
        }
      }
    }
    next();
  } catch {
    next();
  }
}

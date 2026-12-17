import type { NextFunction, Request, Response } from "express";
import { User } from "../models/User";
import type { AuthenticatedRequest, UserRole } from "../types/auth";
import { AuthError } from "../utils/authErrors";

export function authorizeRoles(...allowedRoles: UserRole[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = (req as AuthenticatedRequest).authenticatedUserId;
      if (!userId) {
        throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }

      const user = await User.findById(userId).select("role status emailVerified customPermissions").lean();
      if (!user || user.status !== "ACTIVE" || user.emailVerified !== true) {
        throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
      }
      if (!allowedRoles.includes(user.role as UserRole)) {
        throw new AuthError(403, "FORBIDDEN", "You do not have permission to access this resource.");
      }
      (req as AuthenticatedRequest).authenticatedUserRole = user.role as UserRole;
      (req as AuthenticatedRequest).authenticatedUserStatus = user.status as import("../types/auth").UserStatus;
      if (Array.isArray(user.customPermissions)) {
        (req as AuthenticatedRequest).authenticatedUserPermissions = user.customPermissions;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

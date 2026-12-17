import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest, UserRole } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { hasPermission, type Permission } from "../utils/permissions";

export function authorizePermission(...requiredPermissions: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const authReq = req as AuthenticatedRequest;
    const role = authReq.authenticatedUserRole;
    if (!role) {
      next(new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required."));
      return;
    }
    if (!requiredPermissions.every((permission) => hasPermission(role as UserRole, permission, authReq.authenticatedUserPermissions))) {
      next(new AuthError(403, "FORBIDDEN", "You do not have permission to access this resource."));
      return;
    }
    next();
  };
}

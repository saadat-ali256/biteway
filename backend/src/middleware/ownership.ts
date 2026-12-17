import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";

export type OwnershipParam =
  | "customerId"
  | "restaurantId"
  | "riderId"
  | "userId";

function ownId(req: Request): string | undefined {
  return (req as AuthenticatedRequest).authenticatedUserId?.toString();
}

export function requireResourceOwnership(param: OwnershipParam = "userId") {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const ownerId = ownId(req);
    const requestedId = req.params[param];
    if (!ownerId || !requestedId || !mongoose.Types.ObjectId.isValid(requestedId) || ownerId !== requestedId) {
      next(new AuthError(403, "FORBIDDEN", "You can only access resources owned by your account."));
      return;
    }
    next();
  };
}

export function requireRestaurantOwnership(getOwnerId: (req: Request) => Promise<string | null>) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const ownerId = await getOwnerId(req);
      if (!ownerId || ownerId !== ownId(req)) {
        next(new AuthError(403, "FORBIDDEN", "You can only access your own restaurant resources."));
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRiderOwnership(getRiderUserId: (req: Request) => Promise<string | null>) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const riderUserId = await getRiderUserId(req);
      if (!riderUserId || riderUserId !== ownId(req)) {
        next(new AuthError(403, "FORBIDDEN", "You can only access your own rider resources."));
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

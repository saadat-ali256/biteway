import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import { getRiderAvailability, updateRiderAvailability, type RiderManualAvailability } from "../services/riderAvailabilityService";

function authenticatedRiderId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  if (authenticated.authenticatedUserRole !== "RIDER") {
    throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
  }
  return authenticated.authenticatedUserId.toString();
}

function requestedAvailability(body: unknown): RiderManualAvailability {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const input = body as Record<string, unknown>;
  const unsupported = Object.keys(input).filter((key) => key !== "availabilityStatus");
  if (unsupported.length) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  }
  if (input.availabilityStatus !== "ONLINE" && input.availabilityStatus !== "OFFLINE") {
    throw new RiderError(400, "VALIDATION_ERROR", "availabilityStatus must be ONLINE or OFFLINE.", ["availabilityStatus"]);
  }
  return input.availabilityStatus;
}

export async function riderAvailability(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getRiderAvailability(authenticatedRiderId(req));
    res.json({ success: true, message: "Rider availability retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function updateRiderAvailabilityController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateRiderAvailability(authenticatedRiderId(req), requestedAvailability(req.body));
    res.json({ success: true, message: "Rider availability updated successfully.", data });
  } catch (error) { next(error); }
}

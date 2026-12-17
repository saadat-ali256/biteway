import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import {
  setRiderAvailabilityLocationConsent,
  setRiderDeliveryLocationConsent,
  updateRiderAvailabilityLocation,
  updateRiderDeliveryLocation,
  updateRiderLocation
} from "../services/riderLocationService";

function riderUserId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  if (authenticated.authenticatedUserRole !== "RIDER") throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
  return authenticated.authenticatedUserId.toString();
}

export async function setRiderLocationConsentController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (typeof req.body !== "object" || req.body === null || Array.isArray(req.body)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
    }
    const body = req.body as Record<string, unknown>;
    const unsupported = Object.keys(body).filter((key) => key !== "enabled");
    if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
    if (typeof body.enabled !== "boolean") throw new RiderError(400, "VALIDATION_ERROR", "enabled must be a boolean.", ["enabled"]);
    const data = await setRiderAvailabilityLocationConsent(riderUserId(req), body.enabled);
    res.json({ success: true, message: "Rider availability location consent updated.", data });
  } catch (error) { next(error); }
}

export async function setRiderDeliveryLocationConsentController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (typeof req.body !== "object" || req.body === null || Array.isArray(req.body)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
    }
    const body = req.body as Record<string, unknown>;
    const unsupported = Object.keys(body).filter((key) => key !== "enabled");
    if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
    if (typeof body.enabled !== "boolean") throw new RiderError(400, "VALIDATION_ERROR", "enabled must be a boolean.", ["enabled"]);
    const data = await setRiderDeliveryLocationConsent(riderUserId(req), req.params.deliveryId, body.enabled);
    res.json({ success: true, message: "Order location consent updated.", data });
  } catch (error) { next(error); }
}

export async function updateRiderAvailabilityLocationController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateRiderAvailabilityLocation(riderUserId(req), req.body);
    res.json({ success: true, message: "Rider availability location updated.", data });
  } catch (error) { next(error); }
}

export async function updateRiderDeliveryLocationController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateRiderDeliveryLocation(riderUserId(req), req.params.deliveryId, req.body);
    res.json({ success: true, message: "Rider delivery location updated.", data });
  } catch (error) { next(error); }
}

export async function updateRiderLocationController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateRiderLocation(riderUserId(req), req.body);
    res.json({ success: true, message: "Rider location updated.", data });
  } catch (error) { next(error); }
}

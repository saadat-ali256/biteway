import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import { completeDelivery, failDelivery, getCurrentRiderDelivery, pickupDelivery, readCustomerOrderProofPhoto, readCustomerOrderRiderPhoto, readRiderProofPhoto, startDelivery } from "../services/deliveryExecutionService";

function riderUserId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  if (authenticated.authenticatedUserRole !== "RIDER") throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
  return authenticated.authenticatedUserId.toString();
}

export async function getCurrentDelivery(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Current delivery retrieved successfully.", data: await getCurrentRiderDelivery(riderUserId(req)) });
  } catch (error) { next(error); }
}

export async function pickupRiderDelivery(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ success: true, message: "Delivery picked up successfully.", data: await pickupDelivery(riderUserId(req), req.params.deliveryId) }); }
  catch (error) { next(error); }
}

export async function startRiderDelivery(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ success: true, message: "Delivery journey started.", data: await startDelivery(riderUserId(req), req.params.deliveryId) }); }
  catch (error) { next(error); }
}

export async function completeRiderDelivery(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ success: true, message: "Delivery completed successfully.", data: await completeDelivery(riderUserId(req), req.params.deliveryId, req.body) }); }
  catch (error) { next(error); }
}

export async function getRiderProofPhoto(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const file = await readRiderProofPhoto(riderUserId(req), req.params.deliveryId);
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `inline; filename="${file.originalName.replace(/[^A-Za-z0-9_.-]/g, "_")}"`);
    res.send(file.buffer);
  } catch (error) { next(error); }
}

export async function getCustomerOrderProofPhoto(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = req as AuthenticatedRequest;
    if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    const file = await readCustomerOrderProofPhoto(authenticated.authenticatedUserId.toString(), req.params.orderId);
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `inline; filename="${file.originalName.replace(/[^A-Za-z0-9_.-]/g, "_")}"`);
    res.send(file.buffer);
  } catch (error) { next(error); }
}

export async function getCustomerOrderRiderPhoto(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = req as AuthenticatedRequest;
    if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    const file = await readCustomerOrderRiderPhoto(authenticated.authenticatedUserId.toString(), req.params.orderId);
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `inline; filename="${file.originalName.replace(/[^A-Za-z0-9_.-]/g, "_")}"`);
    res.send(file.buffer);
  } catch (error) { next(error); }
}

export async function failRiderDelivery(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (typeof req.body !== "object" || req.body === null || Array.isArray(req.body)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
    const unsupported = Object.keys(req.body).filter((key) => key !== "reason");
    if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
    res.json({ success: true, message: "Delivery marked failed.", data: await failDelivery(riderUserId(req), req.params.deliveryId, req.body.reason) });
  } catch (error) { next(error); }
}

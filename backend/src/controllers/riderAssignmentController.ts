import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import {
  acceptAssignment,
  acceptOpenDeliveryRequest,
  getCurrentAssignmentForUser,
  listOpenDeliveryRequestsForUser,
  rejectAssignment,
  rejectOpenDeliveryRequest,
  releaseAcceptedAssignment
} from "../services/assignmentOfferService";

function riderUserId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  if (authenticated.authenticatedUserRole !== "RIDER") throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
  return authenticated.authenticatedUserId.toString();
}

export async function getCurrentAssignment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getCurrentAssignmentForUser(riderUserId(req));
    res.json({ success: true, message: data ? "Current assignment retrieved successfully." : "No current assignment.", data });
  } catch (error) { next(error); }
}

export async function getOpenDeliveryRequests(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listOpenDeliveryRequestsForUser(riderUserId(req));
    res.json({ success: true, message: "Available delivery requests retrieved successfully.", data });
  } catch (error) { next(error); }
}

function optionalLocationFromBody(body: unknown): unknown {
  if (body === undefined || body === null) return undefined;
  if (typeof body !== "object" || Array.isArray(body)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const record = body as Record<string, unknown>;
  const unsupported = Object.keys(record).filter((key) => key !== "location");
  if (unsupported.length) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  }
  return record.location ?? undefined;
}

export async function acceptOpenRiderDeliveryRequest(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const location = optionalLocationFromBody(req.body);
    const data = await acceptOpenDeliveryRequest(riderUserId(req), req.params.deliveryId, location);
    res.json({ success: true, message: "Delivery request accepted successfully.", data });
  } catch (error) { next(error); }
}

export async function rejectOpenRiderDeliveryRequest(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await rejectOpenDeliveryRequest(riderUserId(req), req.params.deliveryId);
    res.json({ success: true, message: "Delivery request rejected successfully.", data });
  } catch (error) { next(error); }
}

export async function acceptRiderAssignment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const location = optionalLocationFromBody(req.body);
    const data = await acceptAssignment(riderUserId(req), req.params.assignmentId, location);
    res.json({ success: true, message: "Assignment accepted successfully.", data });
  } catch (error) { next(error); }
}

export async function rejectRiderAssignment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (typeof req.body !== "object" || req.body === null || Array.isArray(req.body)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
    }
    const unsupported = Object.keys(req.body).filter((key) => key !== "reason");
    if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
    const reason = typeof req.body.reason === "string" ? req.body.reason : undefined;
    const data = await rejectAssignment(riderUserId(req), req.params.assignmentId, reason);
    res.json({ success: true, message: "Assignment rejected successfully.", data });
  } catch (error) { next(error); }
}

export async function releaseRiderAssignment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await releaseAcceptedAssignment(riderUserId(req), req.params.assignmentId);
    res.json({ success: true, message: "Delivery request released to the shared rider queue.", data });
  } catch (error) { next(error); }
}

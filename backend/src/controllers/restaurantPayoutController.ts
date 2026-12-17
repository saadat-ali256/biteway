import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  approveRestaurantPayoutRequest,
  getAdminRestaurantPayoutData,
  getRestaurantPayoutData,
  rejectRestaurantPayoutRequest,
  submitRestaurantPayoutRequest
} from "../services/restaurantPayoutService";

function authenticatedUserId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
}

export async function getOwnedRestaurantPayouts(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Restaurant payout data retrieved successfully.", data: await getRestaurantPayoutData(authenticatedUserId(req), req.query) });
  } catch (error) { next(error); }
}

export async function submitOwnedRestaurantPayout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Restaurant payout request submitted successfully.", data: await submitRestaurantPayoutRequest(authenticatedUserId(req), req.body) });
  } catch (error) { next(error); }
}

export async function getAdminRestaurantPayouts(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Restaurant payout requests retrieved successfully.", data: await getAdminRestaurantPayoutData(authenticatedUserId(req), req.query) });
  } catch (error) { next(error); }
}

export async function approveAdminRestaurantPayout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Restaurant payout request approved and recorded.", data: await approveRestaurantPayoutRequest(authenticatedUserId(req), req.params.payoutId, req.body) });
  } catch (error) { next(error); }
}

export async function rejectAdminRestaurantPayout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Restaurant payout request rejected.", data: await rejectRestaurantPayoutRequest(authenticatedUserId(req), req.params.payoutId, req.body) });
  } catch (error) { next(error); }
}

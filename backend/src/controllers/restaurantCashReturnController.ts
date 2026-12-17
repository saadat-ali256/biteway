import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  confirmRestaurantRiderCashReturn,
  getRestaurantRiderCashReturn,
  listRestaurantRiderCashReturns,
  rejectRestaurantRiderCashReturn
} from "../services/riderCashReturnService";

function ownerUserId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
}

export async function listRestaurantRiderCashReturnsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listRestaurantRiderCashReturns(ownerUserId(req), req.query as Record<string, unknown>);
    res.json({
      success: true,
      message: "Rider cash returns retrieved successfully.",
      data: data.returns,
      pagination: data.pagination,
      summary: data.summary
    });
  } catch (error) {
    next(error);
  }
}

export async function getRestaurantRiderCashReturnController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getRestaurantRiderCashReturn(ownerUserId(req), req.params.returnId);
    res.json({ success: true, message: "Rider cash return retrieved successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function confirmRestaurantRiderCashReturnController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await confirmRestaurantRiderCashReturn(ownerUserId(req), req.params.returnId, req.body);
    res.json({ success: true, message: "Rider cash receipt confirmed.", data });
  } catch (error) {
    next(error);
  }
}

export async function rejectRestaurantRiderCashReturnController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await rejectRestaurantRiderCashReturn(ownerUserId(req), req.params.returnId, req.body);
    res.json({ success: true, message: "Rider cash return rejected.", data });
  } catch (error) {
    next(error);
  }
}

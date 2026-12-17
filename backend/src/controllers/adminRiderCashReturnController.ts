import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  confirmRiderCashReturn,
  getAdminRiderCashReturn,
  listAdminRiderCashReturns,
  rejectRiderCashReturn
} from "../services/riderCashReturnService";

function adminUserId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  if (authenticated.authenticatedUserRole !== "SUPER_ADMIN") throw new AuthError(403, "FORBIDDEN", "Super Admin access is required.");
  return authenticated.authenticatedUserId.toString();
}

export async function listAdminRiderCashReturnsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listAdminRiderCashReturns(req.query as Record<string, unknown>);
    res.json({
      success: true,
      message: "Rider cash returns retrieved successfully.",
      data: data.returns,
      pagination: data.pagination,
      summary: data.summary
    });
  } catch (error) { next(error); }
}

export async function getAdminRiderCashReturnController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getAdminRiderCashReturn(req.params.returnId);
    res.json({ success: true, message: "Rider cash return retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function confirmAdminRiderCashReturnController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await confirmRiderCashReturn(adminUserId(req), req.params.returnId, req.body);
    res.json({ success: true, message: "Rider cash receipt confirmed.", data });
  } catch (error) { next(error); }
}

export async function rejectAdminRiderCashReturnController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await rejectRiderCashReturn(adminUserId(req), req.params.returnId, req.body);
    res.json({ success: true, message: "Rider cash return rejected.", data });
  } catch (error) { next(error); }
}

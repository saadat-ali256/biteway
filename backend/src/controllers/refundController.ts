import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  createCustomerRefundRequest as createRefundRequestForCustomer,
  decideRefundRequest,
  issueAdminOrderRefund,
  listCustomerRefundRequests as listRefundRequestsForCustomer,
  listRefundRequests
} from "../services/refundService";

function authenticatedActor(req: Request, role: "CUSTOMER" | "SUPER_ADMIN"): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  if (authenticated.authenticatedUserRole !== role) throw new AuthError(403, "FORBIDDEN", `${role === "CUSTOMER" ? "Customer" : "Super Admin"} access is required.`);
  return authenticated.authenticatedUserId.toString();
}

export async function createCustomerRefundRequest(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await createRefundRequestForCustomer(authenticatedActor(req, "CUSTOMER"), req.params.orderId, req.body);
    res.status(201).json({ success: true, message: "Refund request submitted for review.", data });
  } catch (error) { next(error); }
}

export async function listCustomerRefundRequests(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listRefundRequestsForCustomer(authenticatedActor(req, "CUSTOMER"), req.params.orderId);
    res.json({ success: true, message: "Refund requests retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function listRefundRequestsController(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listRefundRequests();
    res.json({ success: true, message: "Refund requests retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function issueAdminOrderRefundController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await issueAdminOrderRefund(authenticatedActor(req, "SUPER_ADMIN"), req.params.orderId, req.body);
    res.json({ success: true, message: "Order refund submitted to Stripe.", data });
  } catch (error) { next(error); }
}

export function decideRefundRequestController(decision: "APPROVE" | "REJECT") {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await decideRefundRequest(authenticatedActor(req, "SUPER_ADMIN"), req.params.requestId, decision, req.body);
      res.json({
        success: true,
        message: decision === "APPROVE" ? "Refund approval submitted to Stripe." : "Refund request rejected.",
        data
      });
    } catch (error) { next(error); }
  };
}

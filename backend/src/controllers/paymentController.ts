import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { getCustomerPaymentDetails, confirmCodCollection } from "../services/paymentService";

function authenticatedUserId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return authenticated.authenticatedUserId.toString();
}

function authenticatedActor(req: Request, role: "CUSTOMER" | "RIDER"): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  if (authenticated.authenticatedUserRole !== role) {
    throw new AuthError(403, "FORBIDDEN", `${role === "CUSTOMER" ? "Customer" : "Rider"} access is required.`);
  }
  return authenticated.authenticatedUserId.toString();
}

export async function getCustomerPayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getCustomerPaymentDetails(authenticatedUserId(req), req.params.orderId);
    res.json({ success: true, message: "Order payment details retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function confirmRiderCodCollection(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await confirmCodCollection(authenticatedActor(req, "RIDER"), req.params.deliveryId, req.body);
    res.json({ success: true, message: "Cash collection recorded successfully.", data });
  } catch (error) { next(error); }
}

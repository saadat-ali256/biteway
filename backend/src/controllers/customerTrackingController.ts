import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import { getCustomerOrderTracking } from "../services/customerTrackingService";
import { removeCustomerDeliveryLocation } from "../services/customerDeliveryLocationService";
import { createOwnedCustomerOrder } from "../services/customerOrderCreationService";
import {
  getCustomerOrderDetails as getOrderDetails,
  getCustomerOrderSummary as getOrderSummary,
  getCustomerOrderTimeline as getOrderTimeline,
  listCustomerOrders as listOrders,
  reorderCustomerOrder as reorderOrder
} from "../services/customerOrderManagementService";

function requireCustomer(req: Request): AuthenticatedRequest & {
  authenticatedUserId: NonNullable<AuthenticatedRequest["authenticatedUserId"]>;
} {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return authenticated as AuthenticatedRequest & {
    authenticatedUserId: NonNullable<AuthenticatedRequest["authenticatedUserId"]>;
  };
}

export async function listCustomerOrders(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireCustomer(req);
    const result = await listOrders(authenticated.authenticatedUserId.toString(), req.query);
    res.json({
      success: true,
      message: "Customer orders retrieved successfully.",
      data: result.orders,
      pagination: result.pagination
    });
  } catch (error) { next(error); }
}

export async function getCustomerOrderSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireCustomer(req);
    const data = await getOrderSummary(authenticated.authenticatedUserId.toString());
    res.json({ success: true, message: "Customer order summary retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function getCustomerOrderTimeline(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireCustomer(req);
    const data = await getOrderTimeline(authenticated.authenticatedUserId.toString(), req.params.orderId);
    res.json({ success: true, message: "Order timeline retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function reorderCustomerOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireCustomer(req);
    const data = await reorderOrder(authenticated.authenticatedUserId.toString(), req.params.orderId);
    res.json({ success: true, message: "Available items were added to your cart.", data });
  } catch (error) { next(error); }
}

export async function getCustomerTracking(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireCustomer(req);
    if (!mongoose.Types.ObjectId.isValid(req.params.orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
    const data = await getCustomerOrderTracking(authenticated.authenticatedUserId.toString(), req.params.orderId);
    res.json({ success: true, message: "Order tracking retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function deleteCustomerDeliveryLocation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireCustomer(req);
    if (!mongoose.Types.ObjectId.isValid(req.params.orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
    await removeCustomerDeliveryLocation(authenticated.authenticatedUserId.toString(), req.params.orderId);
    res.json({ success: true, message: "Shared delivery location removed.", data: null });
  } catch (error) { next(error); }
}

export async function createCustomerOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireCustomer(req);
    const data = await createOwnedCustomerOrder(authenticated.authenticatedUserId.toString(), req.body);
    res.status(201).json({ success: true, message: "Order created successfully.", data });
  } catch (error) { next(error); }
}

export async function getCustomerOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireCustomer(req);
    const data = await getOrderDetails(authenticated.authenticatedUserId.toString(), req.params.orderId);
    res.json({ success: true, message: "Order retrieved successfully.", data });
  } catch (error) { next(error); }
}

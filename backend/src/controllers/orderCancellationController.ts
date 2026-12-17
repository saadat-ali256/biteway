import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { getAdminLiveMap, getAdminOrderDetails, listAdminOrders } from "../services/adminOrderService";
import { confirmCashReturn } from "../services/cashReturnService";
import { cancelOrder, getOrderCancellationHistory } from "../services/orderCancellationService";
import { AuthError } from "../utils/authErrors";

function actor(req: Request) {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId || !authenticated.authenticatedUserRole) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  return {
    id: authenticated.authenticatedUserId.toString(),
    role: authenticated.authenticatedUserRole
  };
}

function requireRole(req: Request, allowed: readonly string[]) {
  const authenticated = actor(req);
  if (!allowed.includes(authenticated.role)) throw new AuthError(403, "FORBIDDEN", "You do not have permission to perform this action.");
  return authenticated;
}

function scopedCancellation(record: Awaited<ReturnType<typeof cancelOrder>> | null) {
  if (!record) return null;
  return {
    id: record.id,
    orderId: record.orderId,
    orderReference: record.orderReference,
    previousOrderStatus: record.previousOrderStatus,
    newOrderStatus: record.newOrderStatus,
    actorRole: record.actorRole,
    reason: record.reason,
    occurredAt: record.occurredAt
  };
}

export async function cancelCustomerOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireRole(req, ["CUSTOMER"]);
    const data = await cancelOrder(authenticated.id, "CUSTOMER", req.params.orderId, req.body);
    res.json({ success: true, message: "Order cancellation recorded.", data: scopedCancellation(data) });
  } catch (error) { next(error); }
}

export async function getCustomerCancellation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireRole(req, ["CUSTOMER"]);
    const data = await getOrderCancellationHistory(authenticated.id, "CUSTOMER", req.params.orderId);
    res.json({ success: true, message: "Order cancellation history retrieved.", data: scopedCancellation(data) });
  } catch (error) { next(error); }
}

export async function cancelRestaurantOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireRole(req, ["RESTAURANT_OWNER", "RESTAURANT"]);
    const data = await cancelOrder(authenticated.id, authenticated.role as "RESTAURANT_OWNER" | "RESTAURANT", req.params.orderId, req.body);
    res.json({ success: true, message: "Order cancellation recorded.", data: scopedCancellation(data) });
  } catch (error) { next(error); }
}

export async function getRestaurantCancellation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireRole(req, ["RESTAURANT_OWNER", "RESTAURANT"]);
    const data = await getOrderCancellationHistory(authenticated.id, authenticated.role as "RESTAURANT_OWNER" | "RESTAURANT", req.params.orderId);
    res.json({ success: true, message: "Order cancellation history retrieved.", data: scopedCancellation(data) });
  } catch (error) { next(error); }
}

export async function listAdminOrdersController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Orders retrieved successfully.", ...(await listAdminOrders(req.query as Record<string, unknown>)) });
  } catch (error) { next(error); }
}

export async function getAdminLiveMapController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Operational live delivery map retrieved.", data: await getAdminLiveMap() });
  } catch (error) { next(error); }
}

export async function getAdminOrderController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Order details retrieved successfully.", data: await getAdminOrderDetails(req.params.orderId) });
  } catch (error) { next(error); }
}

export async function cancelAdminOrderController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireRole(req, ["SUPER_ADMIN"]);
    const data = await cancelOrder(authenticated.id, "SUPER_ADMIN", req.params.orderId, req.body);
    res.json({ success: true, message: "Order cancellation recorded.", data });
  } catch (error) { next(error); }
}

export async function confirmAdminCashReturnController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = requireRole(req, ["SUPER_ADMIN"]);
    const data = await confirmCashReturn(authenticated.id, req.params.orderId, req.body);
    res.json({ success: true, message: "Cash return confirmation recorded.", data });
  } catch (error) { next(error); }
}

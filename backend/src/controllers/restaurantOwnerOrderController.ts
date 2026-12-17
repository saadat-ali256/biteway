import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  exportOwnedRestaurantFinancialCsv,
  getAdminRestaurantSales,
  getOwnedRestaurantLiveMap,
  getOwnedRestaurantSales,
  listAdminRestaurantOrders,
  listOwnedRestaurantOrders,
  updateAdminRestaurantOrderStatus as updateAdminRestaurantOrderStatusService,
  updateOwnedRestaurantOrderStatus
} from "../services/restaurantOrderService";
import { confirmPickupCashCollection } from "../services/paymentService";

function ownerId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
}

function administratorId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
}

export async function getOwnedRestaurantOrders(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ success: true, message: "Restaurant orders retrieved successfully.", data: await listOwnedRestaurantOrders(ownerId(req)) }); }
  catch (error) { next(error); }
}

export async function getOwnedRestaurantLiveMapController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getOwnedRestaurantLiveMap(ownerId(req));
    res.json({ success: true, message: "Restaurant live delivery map retrieved.", data });
  } catch (error) { next(error); }
}

export async function getOwnedRestaurantSalesSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawDays = req.query.days;
    if (rawDays !== undefined && rawDays !== "7" && rawDays !== "30") {
      throw new AuthError(400, "VALIDATION_ERROR", "Sales period must be 7 or 30 days.", ["days"]);
    }
    const data = await getOwnedRestaurantSales(ownerId(req), rawDays === "30" ? 30 : 7);
    res.json({ success: true, message: "Restaurant sales summary retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function updateRestaurantOrderStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateOwnedRestaurantOrderStatus(
      ownerId(req),
      req.params.orderId,
      req.body?.status,
      req.body?.estimatedPrepMinutes
    );
    res.json({ success: true, message: "Order status updated successfully.", data });
  } catch (error) { next(error); }
}

export async function downloadOwnedFinancialCsv(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const csv = await exportOwnedRestaurantFinancialCsv(ownerId(req));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="biteway-restaurant-financials.csv"');
    res.setHeader("Cache-Control", "no-store");
    res.send(csv);
  } catch (error) { next(error); }
}

export async function collectPickupOrderCash(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await confirmPickupCashCollection(ownerId(req), req.params.orderId, req.body);
    res.json({ success: true, message: "Pickup cash collection recorded successfully.", data });
  } catch (error) { next(error); }
}

export async function getAdminRestaurantOrders(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listAdminRestaurantOrders(req.params.restaurantId);
    res.json({ success: true, message: "Restaurant orders retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function getAdminRestaurantSalesSummary(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawDays = req.query.days;
    if (rawDays !== undefined && rawDays !== "7" && rawDays !== "30") {
      throw new AuthError(400, "VALIDATION_ERROR", "Sales period must be 7 or 30 days.", ["days"]);
    }
    const data = await getAdminRestaurantSales(req.params.restaurantId, rawDays === "30" ? 30 : 7);
    res.json({ success: true, message: "Restaurant sales summary retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function updateAdminRestaurantOrderStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateAdminRestaurantOrderStatusService(
      req.params.restaurantId,
      administratorId(req),
      req.params.orderId,
      req.body?.status
    );
    res.json({ success: true, message: "Order status updated successfully.", data });
  } catch (error) { next(error); }
}

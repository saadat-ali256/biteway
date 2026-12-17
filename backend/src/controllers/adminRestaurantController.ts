import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import {
  approvePendingRestaurant,
  getAdminRestaurantDetails,
  listAdminRestaurants,
  reactivateSuspendedRestaurant,
  rejectPendingRestaurant,
  suspendApprovedRestaurant,
  updateAdminRestaurantLocation,
  updateCatalogPreviewVisibility as setCatalogPreviewVisibility
} from "../services/adminRestaurantService";
import {
  parseAdminRestaurantListQuery,
  validateApprovalBody,
  validateRejectionReason,
  validateRestaurantId,
  validateRestaurantLocation
} from "../validation/adminRestaurantValidation";
import { AuthError } from "../utils/authErrors";

function administratorId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
}

export async function listRestaurants(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await listAdminRestaurants(parseAdminRestaurantListQuery(req.query));
    res.json({
      success: true,
      message: "Restaurants retrieved successfully.",
      data: result.restaurants,
      pagination: result.pagination,
      summary: result.summary
    });
  } catch (error) {
    next(error);
  }
}

export async function getRestaurantDetails(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getAdminRestaurantDetails(validateRestaurantId(req.params.restaurantId));
    res.json({ success: true, message: "Restaurant details retrieved successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function approveRestaurant(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    validateApprovalBody(req.body);
    const data = await approvePendingRestaurant(
      validateRestaurantId(req.params.restaurantId),
      administratorId(req)
    );
    res.json({ success: true, message: "Restaurant approved successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function rejectRestaurant(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reason = validateRejectionReason(req.body);
    const data = await rejectPendingRestaurant(
      validateRestaurantId(req.params.restaurantId),
      administratorId(req),
      reason
    );
    res.json({ success: true, message: "Restaurant rejected successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function suspendRestaurant(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reason = validateRejectionReason(req.body);
    const data = await suspendApprovedRestaurant(
      validateRestaurantId(req.params.restaurantId),
      administratorId(req),
      reason
    );
    res.json({ success: true, message: "Restaurant suspended successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function reactivateRestaurant(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawReason = typeof req.body?.reason === "string" && req.body.reason.trim() ? req.body.reason.trim().slice(0, 500) : undefined;
    const data = await reactivateSuspendedRestaurant(
      validateRestaurantId(req.params.restaurantId),
      administratorId(req),
      rawReason
    );
    res.json({ success: true, message: "Restaurant reactivated successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function updateRestaurantLocation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateAdminRestaurantLocation(
      validateRestaurantId(req.params.restaurantId),
      administratorId(req),
      validateRestaurantLocation(req.body)
    );
    res.json({ success: true, message: "Restaurant coordinates updated successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function updateCatalogPreviewVisibility(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const enabled = req.body?.enabled;
      if (typeof enabled !== "boolean") {
        res.status(400).json({ success: false, message: "enabled must be a boolean.", data: null });
        return;
      }
      const data = await setCatalogPreviewVisibility(
        validateRestaurantId(req.params.restaurantId),
        administratorId(req),
        enabled
      );
      res.json({ success: true, message: "Catalog preview visibility updated.", data });
    } catch (error) {
      next(error);
    }
  }

import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import {
  clearRecentlyViewed,
  getCustomerPreferencesDashboard,
  recordRecentlyViewed,
  toggleFavoriteMenuItem,
  toggleFavoriteRestaurant,
  updateCustomerPreferences
} from "../services/customerDashboardService";

export async function getCustomerDashboard(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    const data = await getCustomerPreferencesDashboard(auth.authenticatedUserId!.toString());
    res.json({ success: true, message: "Customer dashboard preferences retrieved.", data });
  } catch (error) {
    next(error);
  }
}

export async function patchCustomerPreferences(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    const data = await updateCustomerPreferences(auth.authenticatedUserId!.toString(), (req.body ?? {}) as Record<string, unknown>);
    res.json({ success: true, message: "Customer preferences updated.", data });
  } catch (error) {
    next(error);
  }
}

export async function postToggleFavoriteRestaurant(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    const data = await toggleFavoriteRestaurant(auth.authenticatedUserId!.toString(), String(req.params.restaurantId ?? ""));
    res.json({ success: true, message: data.isFavorite ? "Restaurant added to favorites." : "Restaurant removed from favorites.", data });
  } catch (error) {
    next(error);
  }
}

export async function postToggleFavoriteMenuItem(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    const data = await toggleFavoriteMenuItem(auth.authenticatedUserId!.toString(), String(req.params.menuItemId ?? ""));
    res.json({ success: true, message: data.isFavorite ? "Dish added to favorites." : "Dish removed from favorites.", data });
  } catch (error) {
    next(error);
  }
}

export async function postRecentlyViewed(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    const data = await recordRecentlyViewed(auth.authenticatedUserId!.toString(), req.body?.itemType, req.body?.itemId);
    res.json({ success: true, message: "Recently viewed updated.", data });
  } catch (error) {
    next(error);
  }
}

export async function deleteRecentlyViewed(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    const data = await clearRecentlyViewed(auth.authenticatedUserId!.toString());
    res.json({ success: true, message: "Recently viewed history cleared.", data });
  } catch (error) {
    next(error);
  }
}

import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  bulkUpdateOwnedMenuItems,
  createAdminRestaurantMenuCategory,
  createAdminRestaurantMenuItem,
  createOwnedMenuCategory,
  createOwnedMenuItem,
  deactivateOwnedMenuItem,
  listAdminRestaurantMenu,
  listOwnedMenu,
  updateAdminRestaurantMenuItem,
  updateOwnedMenuItem
} from "../services/restaurantMenuService";

function ownerId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
}

export async function getOwnedMenu(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ success: true, message: "Restaurant menu retrieved successfully.", data: await listOwnedMenu(ownerId(req)) }); }
  catch (error) { next(error); }
}

export async function createMenuCategory(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await createOwnedMenuCategory(ownerId(req), req.body);
    res.status(data.created ? 201 : 200).json({
      success: true,
      message: data.created ? "Menu category saved successfully." : "Menu category already exists.",
      data
    });
  } catch (error) { next(error); }
}

export async function createMenuItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await createOwnedMenuItem(ownerId(req), req.body);
    res.status(201).json({ success: true, message: "Menu item created successfully.", data });
  } catch (error) { next(error); }
}

export async function updateMenuItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateOwnedMenuItem(ownerId(req), req.params.menuItemId, req.body);
    res.json({ success: true, message: "Menu item updated successfully.", data });
  } catch (error) { next(error); }
}

export async function deactivateMenuItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const permanent = req.query.permanent === "true";
    const data = await deactivateOwnedMenuItem(ownerId(req), req.params.menuItemId, permanent);
    res.json({ success: true, message: permanent ? "Menu item deleted successfully." : "Menu item deactivated successfully.", data });
  } catch (error) { next(error); }
}

export async function bulkUpdateMenuItems(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await bulkUpdateOwnedMenuItems(ownerId(req), req.body);
    res.json({ success: true, message: "Menu items updated successfully.", data });
  } catch (error) { next(error); }
}

export async function getAdminRestaurantMenu(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listAdminRestaurantMenu(req.params.restaurantId);
    res.json({ success: true, message: "Restaurant menu retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function createAdminRestaurantMenuCategoryController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await createAdminRestaurantMenuCategory(req.params.restaurantId, req.body);
    res.status(data.created ? 201 : 200).json({
      success: true,
      message: data.created ? "Menu category saved successfully." : "Menu category already exists.",
      data
    });
  } catch (error) { next(error); }
}

export async function createAdminRestaurantMenuItemController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await createAdminRestaurantMenuItem(req.params.restaurantId, req.body);
    res.status(201).json({ success: true, message: "Menu item created successfully.", data });
  } catch (error) { next(error); }
}

export async function updateAdminRestaurantMenuItemController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateAdminRestaurantMenuItem(req.params.restaurantId, req.params.menuItemId, req.body);
    res.json({ success: true, message: "Menu item updated successfully.", data });
  } catch (error) { next(error); }
}


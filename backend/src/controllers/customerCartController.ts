import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { addItemToCustomerCart, clearCustomerCart, confirmCustomerCartPrices, getCustomerCart, reconcileCustomerCartForLocation, removeCustomerCartItem, updateCustomerCartItem } from "../services/customerCartService";
import { maybeSendAbandonedCartReminder } from "../services/loyaltyService";

function customerId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return authenticated.authenticatedUserId.toString();
}

export async function getCart(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = customerId(req);
    await maybeSendAbandonedCartReminder(id);
    res.json({ success: true, message: "Cart retrieved successfully.", data: await getCustomerCart(id) });
  }
  catch (error) { next(error); }
}

export async function addCartItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ success: true, message: "Item added to cart.", data: await addItemToCustomerCart(customerId(req), req.body) }); }
  catch (error) { next(error); }
}

export async function updateCartItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ success: true, message: "Cart item updated.", data: await updateCustomerCartItem(customerId(req), req.params.menuItemId, req.body) }); }
  catch (error) { next(error); }
}

export async function confirmCartPrices(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ success: true, message: "Cart prices updated.", data: await confirmCustomerCartPrices(customerId(req)) }); }
  catch (error) { next(error); }
}

export async function removeCartItem(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ success: true, message: "Cart item removed.", data: await removeCustomerCartItem(customerId(req), req.params.menuItemId) }); }
  catch (error) { next(error); }
}

export async function clearCart(req: Request, res: Response, next: NextFunction): Promise<void> {
  try { res.json({ success: true, message: "Cart cleared.", data: await clearCustomerCart(customerId(req)) }); }
  catch (error) { next(error); }
}

export async function syncCartLocation(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await reconcileCustomerCartForLocation(customerId(req), req.body);
    res.json({
      success: true,
      message: result.cleared ? "Cart cleared for updated delivery location." : "Cart validated for delivery location.",
      data: result
    });
  } catch (error) {
    next(error);
  }
}

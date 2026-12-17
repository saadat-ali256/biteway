import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  completeCustomerCardSetup,
  createCustomerCardSetupIntent,
  deleteCustomerPaymentCard,
  listCustomerPaymentCards,
  setCustomerDefaultPaymentCard
} from "../services/stripePaymentService";

function getCustomerId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  const customerId = authenticated.authenticatedUserId;
  if (!customerId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  if (authenticated.authenticatedUserRole !== "CUSTOMER") {
    throw new AuthError(403, "FORBIDDEN", "Saved cards are only available to customer accounts.");
  }
  return customerId.toString();
}

export async function listSavedPaymentCards(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listCustomerPaymentCards(getCustomerId(req));
    res.json({ success: true, data });
  } catch (error) { next(error); }
}

export async function createSavedPaymentCardSetup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await createCustomerCardSetupIntent(getCustomerId(req));
    res.json({ success: true, message: "Secure card setup is ready.", data });
  } catch (error) { next(error); }
}

export async function completeSavedPaymentCardSetup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const setupIntentId = req.body?.setupIntentId;
    if (typeof setupIntentId !== "string") {
      res.status(400).json({ success: false, message: "A setup intent ID is required." });
      return;
    }
    const data = await completeCustomerCardSetup(getCustomerId(req), setupIntentId);
    res.json({ success: true, message: "Card saved securely.", data });
  } catch (error) { next(error); }
}

export async function setDefaultSavedPaymentCard(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await setCustomerDefaultPaymentCard(getCustomerId(req), req.params.paymentMethodId);
    res.json({ success: true, message: "Default card updated." });
  } catch (error) { next(error); }
}

export async function removeSavedPaymentCard(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await deleteCustomerPaymentCard(getCustomerId(req), req.params.paymentMethodId);
    res.json({ success: true, message: "Saved card removed." });
  } catch (error) { next(error); }
}

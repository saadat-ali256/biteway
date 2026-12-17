import type { NextFunction, Request, Response } from "express";
import type Stripe from "stripe";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { confirmStripePayment, getStripeClient, createStripeCheckoutSession, createStripePaymentIntent, handleStripeWebhookEvent } from "../services/stripePaymentService";
import { logger } from "../utils/logger";

export async function createCustomerStripeCheckout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = req as AuthenticatedRequest;
    if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    const data = await createStripeCheckoutSession(authenticated.authenticatedUserId.toString(), req.params.orderId);
    res.json({ success: true, message: "Secure payment session is ready.", data });
  } catch (error) { next(error); }
}

export async function createCustomerStripePaymentIntent(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = req as AuthenticatedRequest;
    if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    const data = await createStripePaymentIntent(authenticated.authenticatedUserId.toString(), req.params.orderId);
    res.json({ success: true, message: "Secure payment intent is ready.", data });
  } catch (error) { next(error); }
}

export async function confirmCustomerStripePayment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authenticated = req as AuthenticatedRequest;
    if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    const data = await confirmStripePayment(authenticated.authenticatedUserId.toString(), req.params.orderId);
    res.json({
      success: true,
      message: data.confirmed ? "Payment confirmed." : "Payment is still processing.",
      data
    });
  } catch (error) { next(error); }
}

export async function receiveStripeWebhook(req: Request, res: Response): Promise<void> {
  const signature = req.headers["stripe-signature"];
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!process.env.STRIPE_SECRET_KEY || !secret) {
    res.status(503).json({ success: false, message: "Stripe webhook processing is not configured." });
    return;
  }
  if (!secret || typeof signature !== "string") {
    res.status(400).json({ success: false, message: "Stripe webhook signature is missing or not configured." });
    return;
  }
  if (!Buffer.isBuffer(req.body)) {
    res.status(400).json({ success: false, message: "Stripe webhook body must be raw JSON." });
    return;
  }
  let event: Stripe.Event;
  try {
    event = getStripeClient().webhooks.constructEvent(req.body, signature, secret);
  } catch {
    res.status(400).json({ success: false, message: "Stripe webhook signature is invalid." });
    return;
  }
  try {
    await handleStripeWebhookEvent(event);
    res.json({ received: true });
  } catch (error) {
    const errorName = error instanceof Error ? error.name : "UnknownError";
    logger.error("stripe.webhook_processing_failed", {
      requestId: res.locals.requestId,
      eventId: event.id,
      eventType: event.type,
      errorName
    });
    res.status(500).json({ received: false, error: errorName });
  }
}

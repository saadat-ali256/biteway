import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import {
  createOwnedMarketingSlot,
  getOwnedMarketingSlotById,
  listOwnedMarketingSlots,
  payAndActivateOwnedMarketingSlot,
  toggleOwnedMarketingSlot
} from "../services/marketingSlotService";

function requireUser(req: Request): string {
  const auth = req as AuthenticatedRequest;
  if (!auth.authenticatedUserId) {
    throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  }
  return auth.authenticatedUserId.toString();
}

export async function getOwnedMarketing(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listOwnedMarketingSlots(requireUser(req));
    res.json({ success: true, message: "Marketing slots retrieved.", data });
  } catch (error) {
    next(error);
  }
}

export async function postOwnedMarketing(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await createOwnedMarketingSlot(
      requireUser(req),
      (req.body ?? {}) as Record<string, unknown>,
      req.file
    );
    res.status(201).json({ success: true, message: "Marketing slot created. Complete payment to activate.", data });
  } catch (error) {
    next(error);
  }
}

export async function getOwnedMarketingSlot(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getOwnedMarketingSlotById(requireUser(req), String(req.params.slotId ?? ""));
    res.json({ success: true, message: "Marketing slot retrieved.", data });
  } catch (error) {
    next(error);
  }
}

export async function postOwnedMarketingPay(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await payAndActivateOwnedMarketingSlot(requireUser(req), String(req.params.slotId ?? ""), req.body);
    res.json({ success: true, message: "Marketing slot paid and activated.", data });
  } catch (error) {
    next(error);
  }
}

export async function patchOwnedMarketing(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const active = (req.body as Record<string, unknown>)?.active === true;
    const data = await toggleOwnedMarketingSlot(requireUser(req), String(req.params.slotId ?? ""), active);
    res.json({ success: true, message: "Marketing slot updated.", data });
  } catch (error) {
    next(error);
  }
}

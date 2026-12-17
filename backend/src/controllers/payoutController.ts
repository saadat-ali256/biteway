import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import {
  createPayoutAccount,
  deletePayoutAccount,
  listPayoutAccounts,
  setDefaultPayoutAccount,
  updatePayoutAccount
} from "../services/payoutAccountService";
import { getRiderPayoutWallet, submitRiderPayoutRequest } from "../services/riderPayoutService";
import { listAdminAllPayouts, updateAdminPayoutLifecycle } from "../services/adminPayoutService";

function userId(req: Request): string {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id.toString();
}

export function makePayoutAccountHandlers(ownerRole: "RESTAURANT_OWNER" | "RIDER") {
  return {
    list: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await listPayoutAccounts(userId(req), ownerRole);
        res.json({ success: true, message: "Payment methods retrieved.", data });
      } catch (error) { next(error); }
    },
    create: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await createPayoutAccount(userId(req), ownerRole, req.body);
        res.status(201).json({ success: true, message: "Payment method added.", data });
      } catch (error) { next(error); }
    },
    update: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await updatePayoutAccount(userId(req), ownerRole, req.params.accountId, req.body);
        res.json({ success: true, message: "Payment method updated.", data });
      } catch (error) { next(error); }
    },
    setDefault: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await setDefaultPayoutAccount(userId(req), ownerRole, req.params.accountId);
        res.json({ success: true, message: "Default payment method updated.", data });
      } catch (error) { next(error); }
    },
    remove: async (req: Request, res: Response, next: NextFunction) => {
      try {
        const data = await deletePayoutAccount(userId(req), ownerRole, req.params.accountId);
        res.json({ success: true, message: "Payment method removed.", data });
      } catch (error) { next(error); }
    }
  };
}

export const restaurantPayoutAccountHandlers = makePayoutAccountHandlers("RESTAURANT_OWNER");
export const riderPayoutAccountHandlers = makePayoutAccountHandlers("RIDER");

export async function getRiderWalletController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getRiderPayoutWallet(userId(req), req.query as Record<string, unknown>);
    res.json({ success: true, message: "Rider wallet retrieved.", data });
  } catch (error) { next(error); }
}

export async function submitRiderCashoutController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await submitRiderPayoutRequest(userId(req), req.body);
    res.status(201).json({ success: true, message: "Rider cashout request submitted.", data });
  } catch (error) { next(error); }
}

export async function listAllAdminPayoutsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await listAdminAllPayouts(userId(req), req.query as Record<string, unknown>);
    res.json({ success: true, message: "Payout requests retrieved.", data });
  } catch (error) { next(error); }
}

export async function updateAdminPayoutStatusController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawType = (req.params.recipientType ?? "").toUpperCase();
    if (rawType !== "RESTAURANT" && rawType !== "RIDER") {
      throw new RiderError(400, "VALIDATION_ERROR", "recipientType must be RESTAURANT or RIDER.", ["recipientType"]);
    }
    const action = typeof req.body?.action === "string" ? req.body.action.toUpperCase() : "";
    if (!["APPROVE", "PROCESS", "MARK_PAID", "REJECT", "MARK_FAILED"].includes(action)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Invalid payout lifecycle action.", ["action"]);
    }
    const data = await updateAdminPayoutLifecycle(
      userId(req),
      rawType,
      req.params.payoutId,
      action as "APPROVE" | "PROCESS" | "MARK_PAID" | "REJECT" | "MARK_FAILED",
      req.body
    );
    res.json({ success: true, message: `Payout updated (${action}).`, data });
  } catch (error) { next(error); }
}

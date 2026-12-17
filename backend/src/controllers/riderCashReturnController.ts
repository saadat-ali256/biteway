import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { getRiderCashLedger, submitRiderCashReturn } from "../services/riderCashReturnService";
import { exportRiderFinancialCsv, getRiderEarningsSummary } from "../services/riderEarningsService";

function riderUserId(req: Request): string {
  const authenticated = req as AuthenticatedRequest;
  if (!authenticated.authenticatedUserId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  if (authenticated.authenticatedUserRole !== "RIDER") throw new AuthError(403, "FORBIDDEN", "Rider access is required.");
  return authenticated.authenticatedUserId.toString();
}

export async function getRiderCashLedgerController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getRiderCashLedger(riderUserId(req));
    res.json({ success: true, message: "Rider cash ledger retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function submitRiderCashReturnController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await submitRiderCashReturn(riderUserId(req), req.body);
    res.json({ success: true, message: "Cash return submission recorded.", data });
  } catch (error) { next(error); }
}

export async function getRiderEarningsController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getRiderEarningsSummary(riderUserId(req), req.query.period);
    res.json({ success: true, message: "Rider earnings summary retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function downloadRiderFinancialCsvController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const csv = await exportRiderFinancialCsv(riderUserId(req));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="biteway-rider-financials.csv"');
    res.setHeader("Cache-Control", "private, no-store");
    res.send(csv);
  } catch (error) { next(error); }
}

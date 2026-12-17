import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { applyReferralCode, getLoyaltySummary, getOrCreateReferral, redeemLoyaltyPoints, updateMarketingPreferences } from "../services/loyaltyService";
import { RewardBalance } from "../models/RewardBalance";
import { LoyaltyLedger } from "../models/LoyaltyLedger";

export async function getLoyalty(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    const data = await getLoyaltySummary(auth.authenticatedUserId!.toString());
    res.json({ success: true, message: "Loyalty account retrieved.", data });
  } catch (error) { next(error); }
}

export async function redeemPoints(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    const data = await redeemLoyaltyPoints(auth.authenticatedUserId!.toString(), req.body?.points, req.body?.idempotencyKey);
    res.json({ success: true, message: "Loyalty points redeemed.", data });
  } catch (error) { next(error); }
}

export async function getReferral(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    res.json({ success: true, message: "Referral details retrieved.", data: await getOrCreateReferral(auth.authenticatedUserId!.toString()) });
  } catch (error) { next(error); }
}

export async function applyReferral(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    const data = await applyReferralCode(auth.authenticatedUserId!.toString(), req.body?.code);
    res.json({ success: true, message: "Referral code applied.", data });
  } catch (error) { next(error); }
}

export async function updateMarketing(req: Request, res: Response, next: NextFunction) {
  try {
    const auth = req as AuthenticatedRequest;
    const data = await updateMarketingPreferences(auth.authenticatedUserId!.toString(), req.body);
    res.json({ success: true, message: "Marketing preferences updated.", data });
  } catch (error) { next(error); }
}

export async function getAdminLoyaltyOverview(_req: Request, res: Response, next: NextFunction) {
  try {
    const [balances, transactions] = await Promise.all([
      RewardBalance.aggregate([
        { $group: { _id: null, customerBalances: { $sum: 1 }, outstandingPoints: { $sum: "$balance" }, lifetimeEarned: { $sum: "$lifetimeEarned" }, lifetimeRedeemed: { $sum: "$lifetimeRedeemed" } } }
      ]),
      LoyaltyLedger.aggregate([
        { $group: { _id: "$type", entries: { $sum: 1 }, points: { $sum: "$points" } } },
        { $sort: { _id: 1 } }
      ])
    ]);
    res.json({
      success: true,
      message: "Loyalty overview retrieved.",
      data: { ...((balances[0] as any) ?? { customerBalances: 0, outstandingPoints: 0, lifetimeEarned: 0, lifetimeRedeemed: 0 }), transactions }
    });
  } catch (error) { next(error); }
}

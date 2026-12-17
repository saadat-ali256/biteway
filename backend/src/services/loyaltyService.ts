import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { LoyaltyLedger } from "../models/LoyaltyLedger";
import { RewardBalance } from "../models/RewardBalance";
import { Referral } from "../models/Referral";
import { MarketingPreference } from "../models/MarketingPreference";
import { CustomerCart } from "../models/CustomerCart";
import { RiderError } from "../utils/riderErrors";
import { createNotification } from "./notificationService";
import { PAYMENT_STATUS } from "../constants/payment";

export const POINTS_PER_USD_CENTS = 100;
export const ORDER_REWARD_POINTS = 20;
export const REFERRER_REWARD_POINTS = 20;
export const REFERRED_REWARD_POINTS = 20;
export const MIN_REDEEM_POINTS = 5000;
export const REDEEM_BONUS_AMOUNT = 200;

export function earnedPointsForOrder(subtotalCents: number): number {
  if (!Number.isSafeInteger(subtotalCents) || subtotalCents <= 0) return 0;
  return ORDER_REWARD_POINTS;
}

export async function getLoyaltySummary(customerId: string) {
  if (!mongoose.Types.ObjectId.isValid(customerId)) throw new RiderError(400, "VALIDATION_ERROR", "Customer ID is invalid.");
  const [balanceDoc, entries, marketing] = await Promise.all([
    RewardBalance.findOne({ customerId }).lean(),
    LoyaltyLedger.find({ customerId }).sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
    MarketingPreference.findOne({ customerId }).lean()
  ]);
  return {
    balance: balanceDoc?.balance ?? 0,
    lifetimeEarned: balanceDoc?.lifetimeEarned ?? 0,
    lifetimeRedeemed: balanceDoc?.lifetimeRedeemed ?? 0,
    transactions: entries.map((entry) => ({
      id: entry._id.toString(),
      type: entry.type,
      points: entry.points,
      balanceAfter: entry.balanceAfter,
      source: entry.source,
      description: entry.description,
      orderId: entry.orderId?.toString() ?? null,
      createdAt: entry.createdAt
    })),
    marketing: marketing ? {
      promotionalEmail: marketing.promotionalEmail,
      promotionalPush: marketing.promotionalPush,
      abandonedCartEmail: marketing.abandonedCartEmail,
      consentVersion: marketing.consentVersion,
      consentUpdatedAt: marketing.consentUpdatedAt
    } : {
      promotionalEmail: false,
      promotionalPush: false,
      abandonedCartEmail: false,
      consentVersion: "2026-12-08",
      consentUpdatedAt: null
    }
  };
}

async function rewardReferralOnFirstEligibleOrder(order: any) {
  const referral = await Referral.findOne({ referredCustomerId: order.customerId, status: "PENDING" }).lean();
  if (!referral || referral.expiresAt <= new Date()) return;
  await Referral.updateOne(
    { _id: referral._id, status: "PENDING" },
    { $set: { status: "QUALIFIED", firstEligibleOrderId: order._id } }
  );

  await Promise.all([
    awardPoints(order.customerId, REFERRED_REWARD_POINTS, "REFERRAL", `rewarded-referral-referred:${order._id}`, `Referral reward for your first eligible order`, "REFERRAL", order._id),
    awardPoints(referral.referrerId, REFERRER_REWARD_POINTS, "REFERRAL", `rewarded-referral-referrer:${order._id}`, `Referral reward for a referred customer's first eligible order`, "REFERRAL", order._id)
  ]);
  await Referral.updateOne({ _id: referral._id, status: "QUALIFIED" }, { $set: { status: "REWARDED", rewardedAt: new Date() } });
}

export async function earnCompletedOrderPoints(order: any) {
  if (!order || !["COMPLETED", "DELIVERED"].includes(order.status) || order.paymentStatus !== PAYMENT_STATUS.PAID) return null;
  const points = earnedPointsForOrder(order.subtotal);
  if (points <= 0) return null;
  const idempotencyKey = `earned-order:${order._id}`;
  await rewardReferralOnFirstEligibleOrder(order);
  return awardPoints(order.customerId, points, "COMPLETED_ORDER", idempotencyKey, `Points earned for completed order #${order._id.toString().slice(-8).toUpperCase()}`, "COMPLETED_ORDER", order._id);
}

async function awardPoints(customerId: any, points: number, source: "COMPLETED_ORDER" | "REFERRAL", idempotencyKey: string, description: string, ledgerSource: "COMPLETED_ORDER" | "REFERRAL", orderId?: any) {
  const existing = await LoyaltyLedger.findOne({ customerId, idempotencyKey }).lean();
  if (existing) return existing;
  const balance = await RewardBalance.findOneAndUpdate(
    { customerId },
    {
      $setOnInsert: { customerId, lifetimeRedeemed: 0 },
      $inc: { balance: points, lifetimeEarned: points }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  const nextBalance = balance.balance;
  try {
    const entry = await LoyaltyLedger.create({
      customerId,
      ...(orderId ? { orderId } : {}),
      type: "EARN",
      points,
      balanceAfter: nextBalance,
      idempotencyKey,
      source: ledgerSource,
      description,
      metadata: orderId ? { orderId: orderId.toString() } : {}
    });
    await createNotification({
      recipientId: customerId,
      recipientRole: "CUSTOMER",
      type: "LOYALTY_REWARD",
      title: "BiteWay points earned",
      message: `${points} BiteWay points were added to your account.`,
      relatedEntityType: "SYSTEM",
      relatedEntityId: entry._id,
      relatedOrderId: orderId ?? null,
      link: "/account",
      dedupeKey: `loyalty-earned:${customerId}:${idempotencyKey}`
    });
    return entry;
  } catch (error) {
    await RewardBalance.updateOne(
      { customerId },
      { $inc: { balance: -points, lifetimeEarned: -points } }
    );
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      return LoyaltyLedger.findOne({ customerId, idempotencyKey }).lean();
    }
    throw error;
  }
}

export async function redeemLoyaltyPoints(customerId: string, pointsInput: unknown, idempotencyKeyInput: unknown) {
  if (!mongoose.Types.ObjectId.isValid(customerId)) throw new RiderError(400, "VALIDATION_ERROR", "Customer ID is invalid.");
  if (!Number.isSafeInteger(pointsInput) || (pointsInput as number) < MIN_REDEEM_POINTS || (pointsInput as number) % MIN_REDEEM_POINTS !== 0) {
    throw new RiderError(400, "VALIDATION_ERROR", `Points must be at least ${MIN_REDEEM_POINTS} and divisible by ${MIN_REDEEM_POINTS} (${MIN_REDEEM_POINTS} points = ${REDEEM_BONUS_AMOUNT} bonus).`, ["points"]);
  }
  if (typeof idempotencyKeyInput !== "string" || !/^[A-Za-z0-9:_-]{8,180}$/.test(idempotencyKeyInput.trim())) {
    throw new RiderError(400, "VALIDATION_ERROR", "A valid idempotencyKey is required.", ["idempotencyKey"]);
  }
  const points = pointsInput as number;
  const idempotencyKey = `redeemed:${idempotencyKeyInput.trim()}`;
  const existing = await LoyaltyLedger.findOne({ customerId, idempotencyKey }).lean();
  if (existing) return { balance: (await RewardBalance.findOne({ customerId }).lean())?.balance ?? 0, redeemedPoints: points, alreadyApplied: true };

  const balance = await RewardBalance.findOneAndUpdate(
    { customerId, balance: { $gte: points } },
    { $inc: { balance: -points, lifetimeRedeemed: points } },
    { new: true }
  );
  if (!balance) throw new RiderError(409, "CONFLICT", "This redemption exceeds your available BiteWay points.", ["points"]);
  const bonusAmount = Math.floor((points / MIN_REDEEM_POINTS) * REDEEM_BONUS_AMOUNT);
  try {
    await LoyaltyLedger.create({
      customerId,
      type: "REDEEM",
      points: -points,
      balanceAfter: balance.balance,
      idempotencyKey,
      source: "REDEMPTION",
      description: `Redeemed ${points} points for ${bonusAmount} bonus credit`,
      metadata: { bonusAmount, creditCents: bonusAmount * 100 }
    });
  } catch (error) {
    await RewardBalance.updateOne({ customerId }, { $inc: { balance: points, lifetimeRedeemed: -points } });
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      return { balance: (await RewardBalance.findOne({ customerId }).lean())?.balance ?? 0, redeemedPoints: points, alreadyApplied: true };
    }
    throw error;
  }
  await createNotification({
    recipientId: customerId,
    recipientRole: "CUSTOMER",
    type: "LOYALTY_REWARD",
    title: "Loyalty points redeemed",
    message: `${points} BiteWay points were redeemed for ${bonusAmount} bonus credit.`,
    relatedEntityType: "SYSTEM",
    link: "/account",
    dedupeKey: `loyalty-redeemed:${customerId}:${idempotencyKey}`
  });
  return { balance: balance.balance, redeemedPoints: points, bonusAmount, creditCents: bonusAmount * 100, alreadyApplied: false };
}

export async function getOrCreateReferral(customerId: string, attempt = 0): Promise<{ code: string; expiresAt: Date; rewardedCount: number }> {
  if (!mongoose.Types.ObjectId.isValid(customerId)) throw new RiderError(400, "VALIDATION_ERROR", "Customer ID is invalid.");
  let referral = await Referral.findOne({
    referrerId: customerId,
    $or: [{ referredCustomerId: null }, { referredCustomerId: { $exists: false } }]
  }).sort({ createdAt: -1 });
  if (!referral) {
    const code = `BW-${randomBytes(5).toString("hex").toUpperCase()}`;
    try {
      referral = await Referral.create({
        referrerId: customerId,
        code,
        expiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000)
      });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === 11000 && attempt < 3) {
        const keyPattern = "keyPattern" in error ? (error as { keyPattern?: Record<string, unknown> }).keyPattern : undefined;
        if (keyPattern && "referredCustomerId" in keyPattern) {
          await Referral.collection.dropIndex("referral_one_customer").catch(() => undefined);
          await Referral.syncIndexes().catch(() => undefined);
        }
        return getOrCreateReferral(customerId, attempt + 1);
      }
      throw error;
    }
  }
  const rewardedCount = await Referral.countDocuments({ referrerId: customerId, status: "REWARDED" });
  return { code: referral.code, expiresAt: referral.expiresAt, rewardedCount };
}

export async function applyReferralCode(referrerCustomerId: string, codeInput: unknown) {
  if (!mongoose.Types.ObjectId.isValid(referrerCustomerId)) throw new RiderError(400, "VALIDATION_ERROR", "Customer ID is invalid.");
  if (typeof codeInput !== "string" || !/^BW-[A-Z0-9]{10}$/.test(codeInput.trim().toUpperCase())) {
    throw new RiderError(400, "VALIDATION_ERROR", "Referral code is invalid.", ["code"]);
  }
  const code = codeInput.trim().toUpperCase();
  const referral = await Referral.findOne({ code, status: "PENDING", expiresAt: { $gt: new Date() } });
  if (!referral) throw new RiderError(404, "NOT_FOUND", "Referral code is invalid or expired.");
  if (referral.referrerId.toString() === referrerCustomerId) throw new RiderError(409, "FORBIDDEN", "You cannot refer your own account.");
  const updated = await Referral.updateOne(
    { _id: referral._id, referredCustomerId: null, status: "PENDING", referrerId: { $ne: referrerCustomerId } },
    { $set: { referredCustomerId: new mongoose.Types.ObjectId(referrerCustomerId) } }
  );
  if (updated.modifiedCount !== 1) throw new RiderError(409, "CONFLICT", "This account already used a referral or the code was claimed.");
  return { applied: true, expiresAt: referral.expiresAt };
}

export async function updateMarketingPreferences(customerId: string, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new RiderError(400, "VALIDATION_ERROR", "Preferences are required.");
  const body = input as Record<string, unknown>;
  const unsupported = Object.keys(body).filter((key) => !["promotionalEmail", "promotionalPush", "abandonedCartEmail"].includes(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  for (const key of ["promotionalEmail", "promotionalPush", "abandonedCartEmail"]) {
    if (typeof body[key] !== "boolean") throw new RiderError(400, "VALIDATION_ERROR", `${key} must be true or false.`, [key]);
  }
  const now = new Date();
  const previous = await MarketingPreference.findOne({ customerId }).lean();
  const values = {
    promotionalEmail: body.promotionalEmail as boolean,
    promotionalPush: body.promotionalPush as boolean,
    abandonedCartEmail: body.abandonedCartEmail as boolean,
    consentVersion: "2026-12-08",
    consentUpdatedAt: now
  };
  const updated = await MarketingPreference.findOneAndUpdate(
    { customerId },
    { $set: values, $push: { consentHistory: { ...values, changedAt: now } } },
    { upsert: true, new: true, runValidators: true }
  ).lean();
  await createNotification({
    recipientId: customerId,
    recipientRole: "CUSTOMER",
    type: "MARKETING_PREFERENCE",
    title: "Marketing preferences updated",
    message: "Your BiteWay marketing consent preferences were updated.",
    relatedEntityType: "SYSTEM",
    link: "/account",
    dedupeKey: `marketing-preferences:${customerId}:${now.toISOString()}`
  });
  void previous;
  return {
    promotionalEmail: updated!.promotionalEmail,
    promotionalPush: updated!.promotionalPush,
    abandonedCartEmail: updated!.abandonedCartEmail,
    consentVersion: updated!.consentVersion,
    consentUpdatedAt: updated!.consentUpdatedAt
  };
}

export async function maybeSendAbandonedCartReminder(customerId: string) {
  const prefs = await MarketingPreference.findOne({ customerId, abandonedCartEmail: true }).lean();
  if (!prefs) return null;
  const cart = await CustomerCart.findOne({ customerId, "items.0": { $exists: true }, updatedAt: { $lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } }).lean();
  if (!cart) return null;
  await createNotification({
    recipientId: customerId,
    recipientRole: "CUSTOMER",
    type: "ABANDONED_CART",
    title: "Your BiteWay cart is waiting",
    message: "You have items waiting in your cart. Your cart will be reserved as current availability allows.",
    relatedEntityType: "SYSTEM",
    link: "/cart",
    dedupeKey: `abandoned-cart:${customerId}:${cart._id}`
  });
  return { reminded: true };
}

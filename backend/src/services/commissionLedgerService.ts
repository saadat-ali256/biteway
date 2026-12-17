import mongoose from "mongoose";
import { CommissionLedger } from "../models/CommissionLedger";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { PAYMENT_STATUS, type PaymentMethod } from "../constants/payment";
import { RiderError } from "../utils/riderErrors";
import { isValidCents } from "../utils/money";

export type CommissionActorRole = "CUSTOMER" | "RESTAURANT_OWNER" | "RESTAURANT" | "RIDER" | "SUPER_ADMIN" | "SYSTEM";

export function calculateCommissionCents(subtotalCents: number, commissionRatePercent: number): number {
  if (!isValidCents(subtotalCents) || !Number.isSafeInteger(subtotalCents) || subtotalCents < 0) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The eligible restaurant subtotal is invalid.");
  }
  if (!Number.isFinite(commissionRatePercent) || commissionRatePercent < 0 || commissionRatePercent > 100) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The restaurant commission rate is invalid.");
  }
  return Math.round(subtotalCents * commissionRatePercent / 100);
}

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

async function existingAccrual(orderId: mongoose.Types.ObjectId | string) {
  return CommissionLedger.findOne({
    orderId,
    eventType: "ACCRUAL"
  }).lean();
}

export async function accrueCommissionForOrder(input: {
  order: any;
  actorId: mongoose.Types.ObjectId | string;
  actorRole: CommissionActorRole;
  providerReference?: string;
}): Promise<void> {
  const { order } = input;
  if (!order || order.status !== "DELIVERED" && order.status !== "COMPLETED") return;
  if (order.paymentStatus !== PAYMENT_STATUS.PAID &&
      order.paymentStatus !== PAYMENT_STATUS.PARTIALLY_REFUNDED &&
      order.paymentStatus !== PAYMENT_STATUS.REFUNDED) return;
  if (!isValidCents(order.subtotal) || order.subtotal < 0) return;

  const existing = await existingAccrual(order._id);
  if (existing) return;

  const restaurant = await Restaurant.findById(order.restaurantId).select("commissionRate").lean();
  if (!restaurant) throw new Error("Commission accrual restaurant was not found.");
  const commissionCents = calculateCommissionCents(order.subtotal, restaurant.commissionRate ?? 5);
  if (commissionCents === 0) return;

  const idempotencyKey = `commission-accrual-${order._id.toString()}`;
  try {
    await CommissionLedger.create({
      orderId: order._id,
      restaurantId: order.restaurantId,
      orderReference: order._id.toString().slice(-8).toUpperCase(),
      eventType: "ACCRUAL",
      eligibleSubtotalCents: order.subtotal,
      commissionRatePercent: restaurant.commissionRate ?? 5,
      commissionCents,
      refundAmountCents: 0,
      paymentMethod: order.paymentMethod as PaymentMethod,
      occurredAt: new Date(),
      actorId: input.actorId,
      actorRole: input.actorRole,
      idempotencyKey,
      ...(input.providerReference ? { providerReference: input.providerReference } : {})
    });
  } catch (error) {
    if (!isDuplicateKey(error) || !(await existingAccrual(order._id))) throw error;
  }
}

export async function accrueCommissionForPickupCollection(order: any, actorId: mongoose.Types.ObjectId | string, actorRole: CommissionActorRole): Promise<void> {
  if (!order || order.status === "CANCELLED" || order.paymentStatus !== PAYMENT_STATUS.PAID) return;
  if (order.type !== "PICKUP") return;
  await accrueCommissionForOrder({
    order: { ...order, status: "COMPLETED" },
    actorId,
    actorRole
  });
}

export async function reverseCommissionForRefund(input: {
  order: any;
  refundId: string;
  refundAmountCents: number;
  administratorId: mongoose.Types.ObjectId | string;
  actorRole?: CommissionActorRole;
  providerReference?: string;
}): Promise<void> {
  const { order, refundId, refundAmountCents, administratorId } = input;
  if (!order || !isValidCents(refundAmountCents) || refundAmountCents < 1) return;
  const accrual = await existingAccrual(order._id);
  if (!accrual) return;

  const idempotencyKey = `commission-refund-${refundId}`;
  if (await CommissionLedger.exists({ idempotencyKey })) return;

  const reversals = await CommissionLedger.find({
    orderId: order._id,
    eventType: "REFUND_REVERSAL"
  }).select("eligibleSubtotalCents commissionCents").lean();
  const previouslyReversedSubtotal = reversals.reduce((sum, entry) => sum + entry.eligibleSubtotalCents, 0);
  const remainingEligibleSubtotal = Math.max(0, accrual.eligibleSubtotalCents - previouslyReversedSubtotal);
  const refundedSubtotalCents = Math.min(remainingEligibleSubtotal, refundAmountCents);
  if (refundedSubtotalCents === 0) return;

  const commissionCents = calculateCommissionCents(refundedSubtotalCents, accrual.commissionRatePercent);
  if (commissionCents === 0) return;

  try {
    await CommissionLedger.create({
      orderId: order._id,
      restaurantId: order.restaurantId,
      orderReference: order._id.toString().slice(-8).toUpperCase(),
      eventType: "REFUND_REVERSAL",
      eligibleSubtotalCents: refundedSubtotalCents,
      commissionRatePercent: accrual.commissionRatePercent,
      commissionCents,
      refundAmountCents,
      paymentMethod: order.paymentMethod as PaymentMethod,
      occurredAt: new Date(),
      actorId: administratorId,
      actorRole: input.actorRole ?? "SUPER_ADMIN",
      idempotencyKey,
      ...(input.providerReference ? { providerReference: input.providerReference } : {})
    });
  } catch (error) {
    if (!isDuplicateKey(error) || !(await CommissionLedger.exists({ idempotencyKey }))) throw error;
  }
}

export async function getCommissionSummary(
  restaurantId: mongoose.Types.ObjectId | string,
  options?: { from?: Date; to?: Date }
) {
  const filter: Record<string, unknown> = { restaurantId };
  if (options?.from || options?.to) {
    filter.occurredAt = {
      ...(options.from ? { $gte: options.from } : {}),
      ...(options.to ? { $lt: options.to } : {})
    };
  }
  const entries = await CommissionLedger.find(filter).lean();
  let grossEligibleSubtotalCents = 0;
  let refundedEligibleSubtotalCents = 0;
  let earnedCommissionCents = 0;
  let reversedCommissionCents = 0;
  for (const entry of entries) {
    if (entry.eventType === "ACCRUAL") {
      grossEligibleSubtotalCents += entry.eligibleSubtotalCents;
      earnedCommissionCents += entry.commissionCents;
    } else {
      refundedEligibleSubtotalCents += entry.eligibleSubtotalCents;
      reversedCommissionCents += entry.commissionCents;
    }
  }
  return {
    currency: "USD",
    commissionRatePercent: 5,
    grossEligibleSubtotalCents,
    refundedEligibleSubtotalCents,
    netEligibleSubtotalCents: grossEligibleSubtotalCents - refundedEligibleSubtotalCents,
    earnedCommissionCents,
    reversedCommissionCents,
    payableCommissionCents: earnedCommissionCents - reversedCommissionCents,
    entryCount: entries.length
  };
}

export async function getPlatformCommissionSummary() {
  const entries = await CommissionLedger.find().lean();
  let earnedCommissionCents = 0;
  let reversedCommissionCents = 0;
  let eligibleSubtotalCents = 0;
  let refundedEligibleSubtotalCents = 0;
  for (const entry of entries) {
    if (entry.eventType === "ACCRUAL") {
      earnedCommissionCents += entry.commissionCents;
      eligibleSubtotalCents += entry.eligibleSubtotalCents;
    } else {
      reversedCommissionCents += entry.commissionCents;
      refundedEligibleSubtotalCents += entry.eligibleSubtotalCents;
    }
  }
  return {
    currency: "USD",
    grossEligibleSubtotalCents: eligibleSubtotalCents,
    refundedEligibleSubtotalCents,
    netEligibleSubtotalCents: eligibleSubtotalCents - refundedEligibleSubtotalCents,
    earnedCommissionCents,
    reversedCommissionCents,
    payableCommissionCents: earnedCommissionCents - reversedCommissionCents,
    entryCount: entries.length
  };
}

import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { Coupon } from "../models/Coupon";
import { CouponCustomerUsage } from "../models/CouponCustomerUsage";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { Restaurant } from "../models/Restaurant";
import { Order } from "../models/Order";
import { MenuItem } from "../models/MenuItem";
import { RiderError } from "../utils/riderErrors";
import { isValidCents } from "../utils/money";
import { resolveRestaurantDeliveryEligibility, type LatLng } from "../utils/geospatial";
import { findEligibleRestaurantsNearPoint } from "./restaurantGeoService";

export function calculateCouponDiscountCents(
  coupon: {
    discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
    discountValue: number;
    minOrderCents?: number;
    maxDiscountCents?: number | null;
  },
  subtotalCents: number
): number {
  if (!isValidCents(subtotalCents) || subtotalCents < (coupon.minOrderCents ?? 0)) return 0;
  if (coupon.discountType === "BUY_ONE_GET_ONE") return 0;
  let discount = coupon.discountType === "PERCENT"
    ? Math.round(subtotalCents * coupon.discountValue / 100)
    : coupon.discountValue;
  if (coupon.maxDiscountCents !== null && coupon.maxDiscountCents !== undefined) {
    discount = Math.min(discount, coupon.maxDiscountCents);
  }
  return Math.max(0, Math.min(subtotalCents, discount));
}

type DiscountItem = { lineId?: string; menuItemId: string; category: string | null; unitPrice: number; quantity: number };

function isEligibleForCoupon(coupon: any, item: DiscountItem): boolean {
  const productMatch = !coupon.productIds?.length ||
    coupon.productIds.some((id: mongoose.Types.ObjectId) => id.toString() === item.menuItemId);
  const categoryMatch = !coupon.categories?.length ||
    (item.category ? coupon.categories.some((category: string) => category.trim().toLowerCase() === item.category?.trim().toLowerCase()) : false);
  return productMatch && categoryMatch;
}

function allocateDiscount(items: DiscountItem[], coupon: any): number[] {
  const lineTotals = items.map((item) => item.unitPrice * item.quantity);
  const eligibleSubtotal = lineTotals.reduce((sum, total) => sum + total, 0);
  let discountBudget = coupon.discountType === "PERCENT"
    ? Math.round(eligibleSubtotal * coupon.discountValue / 100)
    : coupon.discountType === "FIXED_CENTS"
      ? Math.min(coupon.discountValue, eligibleSubtotal)
      : items.reduce((sum, item) => sum + Math.floor(item.quantity / 2) * item.unitPrice, 0);
  if (coupon.maxDiscountCents !== null && coupon.maxDiscountCents !== undefined) {
    discountBudget = Math.min(discountBudget, coupon.maxDiscountCents);
  }
  discountBudget = Math.max(0, Math.min(eligibleSubtotal, discountBudget));
  if (coupon.discountType === "BUY_ONE_GET_ONE") {
    const discounts = items.map((item) => Math.floor(item.quantity / 2) * item.unitPrice);
    let remaining = discountBudget;
    return discounts.map((discount) => {
      const applied = Math.min(discount, remaining);
      remaining -= applied;
      return applied;
    });
  }
  const shares = lineTotals.map((lineTotal) => Math.floor(discountBudget * lineTotal / eligibleSubtotal));
  let remaining = discountBudget - shares.reduce((sum, share) => sum + share, 0);
  for (let index = 0; remaining > 0 && index < shares.length; index += 1) {
    if (shares[index] < lineTotals[index]) {
      shares[index] += 1;
      remaining -= 1;
    }
  }
  return shares;
}

function getCouponItemSnapshots(coupon: any, items: DiscountItem[]) {
  const eligible = items.filter((item) => isEligibleForCoupon(coupon, item));
  const eligibleSubtotal = eligible.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  if (!eligible.length || eligibleSubtotal < (coupon.minOrderCents ?? 0)) {
    return { eligibleSubtotal, discountCents: 0, items: [] };
  }
  const discounts = allocateDiscount(eligible, coupon);
  const snapshots = eligible.map((item, index) => {
    const originalLineTotalCents = item.unitPrice * item.quantity;
    const discountCents = discounts[index];
    return {
      ...(item.lineId ? { lineId: item.lineId } : {}),
      menuItemId: item.menuItemId,
      originalUnitPriceCents: item.unitPrice,
      originalLineTotalCents,
      discountCents,
      finalLineTotalCents: originalLineTotalCents - discountCents
    };
  });
  return {
    eligibleSubtotal,
    discountCents: snapshots.reduce((sum, item) => sum + item.discountCents, 0),
    items: snapshots
  };
}

type PublicDealItemInput = {
  id: string;
  restaurantId: string;
  category: string | null;
  price: number;
};

type PublicDealPrice = {
  offerId: string;
  title: string;
  discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
  discountValue: number;
  originalPriceCents: number;
  discountCents: number;
  finalPriceCents: number;
  expiresAt: string | null;
};

function getPublicDealPrice(coupon: any, price: number) {
  let discountCents = coupon.discountType === "PERCENT"
    ? Math.round(price * coupon.discountValue / 100)
    : coupon.discountType === "FIXED_CENTS"
      ? Math.min(price, coupon.discountValue)
      : Math.floor(price / 2);
  if (coupon.maxDiscountCents !== null && coupon.maxDiscountCents !== undefined) {
    discountCents = Math.min(discountCents, coupon.maxDiscountCents);
  }
  discountCents = Math.max(0, Math.min(price, discountCents));
  return { discountCents, finalPriceCents: price - discountCents };
}

async function findActiveProductCoupons(restaurantIds: string[]) {
  const now = new Date();
  const clauses: Record<string, unknown>[] = [
    { $or: [{ usageLimit: null }, { $expr: { $lt: ["$usedCount", "$usageLimit"] } }] }
  ];
  if (restaurantIds.length) {
    clauses.push({
      $or: [
        { restaurantId: null },
        { restaurantId: { $in: restaurantIds.map((id) => new mongoose.Types.ObjectId(id)) } }
      ]
    });
  }
  return Coupon.find({
    isProductDeal: true,
    isActive: true,
    reviewStatus: { $in: ["APPROVED", null] },
    deletedAt: null,
    startsAt: { $lte: now },
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    $and: clauses
  }).sort({ createdAt: -1 }).lean();
}

function buildPublicDealMap(items: PublicDealItemInput[], coupons: any[]) {
  const result = new Map<string, PublicDealPrice>();
  for (const item of items) {
    for (const coupon of coupons) {
      if (coupon.restaurantId && coupon.restaurantId.toString() !== item.restaurantId) continue;
      if (!isEligibleForCoupon(coupon, { ...item, menuItemId: item.id, unitPrice: item.price, quantity: 1 })) continue;
      const { discountCents, finalPriceCents } = getPublicDealPrice(coupon, item.price);
      if (discountCents <= 0) continue;
      const current = result.get(`${item.restaurantId}:${item.id}`);
      if (!current || discountCents > current.discountCents) {
        result.set(`${item.restaurantId}:${item.id}`, {
          offerId: coupon._id.toString(),
          title: coupon.title ?? coupon.code,
          discountType: coupon.discountType,
          discountValue: coupon.discountValue,
          originalPriceCents: item.price,
          discountCents,
          finalPriceCents,
          expiresAt: coupon.expiresAt?.toISOString() ?? null
        });
      }
    }
  }
  return result;
}

export async function getPublicProductDealMap(items: PublicDealItemInput[]) {
  if (items.length === 0) return new Map<string, PublicDealPrice>();
  const coupons = await findActiveProductCoupons(Array.from(new Set(items.map((item) => item.restaurantId))));
  return buildPublicDealMap(items, coupons);
}

export async function listPublicProductDeals(customerPoint?: LatLng | null) {
  const coupons = await findActiveProductCoupons([]);
  if (!coupons.length) return [];
  const clauses = coupons.map((coupon: any) => ({
    ...(coupon.restaurantId ? { restaurantId: coupon.restaurantId } : {}),
    ...(coupon.productIds?.length ? { _id: { $in: coupon.productIds } } : {}),
    ...(coupon.categories?.length
      ? { category: { $in: coupon.categories.map((category: string) => new RegExp(`^${category.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")) } }
      : {})
  }));
  const baseRestFilter = {
    $or: [
      { status: { $in: ["APPROVED", "ACTIVE"] }, isAvailable: { $ne: false } },
      { status: "PENDING", catalogPreviewEnabled: true }
    ]
  };
  let restaurants: any[] = [];
  const eligibilityMap = new Map<string, ReturnType<typeof resolveRestaurantDeliveryEligibility>>();
  if (customerPoint) {
    const matches = await findEligibleRestaurantsNearPoint(customerPoint, baseRestFilter);
    restaurants = matches.map((entry) => {
      eligibilityMap.set(entry.restaurant._id.toString(), entry.eligibility);
      return entry.restaurant;
    });
  } else {
    restaurants = await Restaurant.find(baseRestFilter as any).select("_id name address status isAvailable location branches deliveryCoverageKm").lean();
  }
  const publicRestaurantIds = restaurants
    .filter((restaurant) => restaurant.status !== "PENDING")
    .map((restaurant) => restaurant._id.toString());
  if (!publicRestaurantIds.length) return [];
  const restaurantMap = new Map(restaurants.map((restaurant) => [restaurant._id.toString(), restaurant]));
  const items = await MenuItem.find({
    $and: [
      { $or: clauses },
      { restaurantId: { $in: publicRestaurantIds } },
      { isAvailable: true, isSuggested: { $ne: true } },
      { $or: [{ approvalStatus: "APPROVED" }, { approvalStatus: null }] },
      { $or: [{ priceStatus: "VERIFIED" }, { priceStatus: null }] },
      { $or: [{ priceApprovalStatus: "APPROVED" }, { priceApprovalStatus: null }] }
    ]
  })
    .select("_id restaurantId name description category price image.imageId")
    .sort({ createdAt: -1, _id: 1 })
    .limit(1000)
    .lean();
  const publicItems = items.map((item) => ({
    id: item._id.toString(),
    restaurantId: item.restaurantId.toString(),
    category: item.category ?? null,
    price: item.price
  }));
  const dealMap = buildPublicDealMap(publicItems, coupons);
  const rows = items.flatMap((item) => {
    const restaurantId = item.restaurantId.toString();
    const restaurant = restaurantMap.get(restaurantId);
    const deal = dealMap.get(`${restaurantId}:${item._id.toString()}`);
    if (!restaurant || !deal) return [];
    const eligibility = eligibilityMap.get(restaurantId);
    return [{
      ...deal,
      productId: item._id.toString(),
      productName: item.name,
      productDescription: item.description ?? "",
      category: item.category ?? null,
      restaurantId,
      restaurantName: restaurant.name,
      restaurantAddress: restaurant.address,
      ...(eligibility ? { distanceKm: eligibility.distanceKm, matchedBranch: eligibility.matchedBranchId ? { id: eligibility.matchedBranchId, name: eligibility.matchedBranchName } : null } : {}),
      imageUrl: item.image?.imageId ? `/api/restaurants/${restaurantId}/menu-images/${item.image.imageId}` : null
    }];
  });
  return rows.sort((a, b) => a.expiresAt && b.expiresAt
    ? new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime()
    : a.expiresAt ? -1 : b.expiresAt ? 1 : a.productName.localeCompare(b.productName));
}

export async function calculateAutomaticOfferForCart(
  customerId: string,
  restaurantId: string,
  cartItems: Array<{ lineId?: string; menuItemId: string; name: string; category: string | null; unitPrice: number; quantity: number }>
) {
  const now = new Date();
  const coupons = await Coupon.find({
    deletedAt: null,
    isActive: true,
    isProductDeal: true,
    reviewStatus: { $in: ["APPROVED", null] },
    startsAt: { $lte: now },
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    $and: [
      { $or: [{ restaurantId: null }, { restaurantId: new mongoose.Types.ObjectId(restaurantId) }] },
      { $or: [{ usageLimit: null }, { $expr: { $lt: ["$usedCount", "$usageLimit"] } }] }
    ]
  }).sort({ createdAt: -1 }).lean();

  let best: any = null;
  for (const coupon of coupons) {
    const calculation = getCouponItemSnapshots(coupon, cartItems);
    if (!calculation.items.length || calculation.discountCents <= 0) continue;
    if (coupon.perCustomerUsageLimit) {
      const customerUsage = await Order.countDocuments({ customerId, couponCode: coupon.code, status: { $ne: "CANCELLED" } });
      if (customerUsage >= coupon.perCustomerUsageLimit) continue;
    }
    const discountCents = calculation.discountCents;
    if (discountCents <= 0) continue;
    if (!best || discountCents > best.discountCents) {
      best = {
        offerId: coupon._id.toString(),
        offerTitle: coupon.title ?? coupon.code,
        code: coupon.code,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        restaurantId,
        originalSubtotalCents: calculation.eligibleSubtotal,
        discountCents,
        finalSubtotalCents: calculation.eligibleSubtotal - discountCents,
        appliedAt: now,
        expiresAt: coupon.expiresAt?.toISOString() ?? null,
        items: calculation.items
      };
    }
  }
  return best;
}

export async function validateCouponForOrder(
  codeInput: string,
  restaurantId: string,
  subtotalCents: number,
  customerId?: string,
  eligibleItems?: Array<{ menuItemId: string; category: string | null; unitPrice: number; quantity: number }>
) {
  const code = codeInput.trim().toUpperCase();
  if (!code || code.length < 3 || code.length > 40) {
    throw new RiderError(400, "VALIDATION_ERROR", "Enter a valid coupon code.", ["couponCode"]);
  }
  const coupon = await Coupon.findOne({ code, deletedAt: null }).lean();
  if (!coupon || !coupon.isActive || (coupon.reviewStatus && coupon.reviewStatus !== "APPROVED")) {
    throw new RiderError(404, "NOT_FOUND", "Coupon code is invalid or inactive.", ["couponCode"]);
  }
  if (coupon.expiresAt && coupon.expiresAt.getTime() <= Date.now()) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This coupon has expired.", ["couponCode"]);
  }
  if (coupon.startsAt && coupon.startsAt.getTime() > Date.now()) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This coupon is scheduled and not active yet.", ["couponCode"]);
  }
  if (coupon.usageLimit !== null && coupon.usageLimit !== undefined && coupon.usedCount >= coupon.usageLimit) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This coupon has reached its usage limit.", ["couponCode"]);
  }
  if (coupon.restaurantId && coupon.restaurantId.toString() !== restaurantId) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This coupon is not valid for the selected restaurant.", ["couponCode"]);
  }
  if (customerId && coupon.perCustomerUsageLimit) {
    const customerUsage = await Order.countDocuments({ customerId, couponCode: coupon.code, status: { $ne: "CANCELLED" } });
    if (customerUsage >= coupon.perCustomerUsageLimit) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "You have reached the usage limit for this coupon.", ["couponCode"]);
    }
  }
  let eligibleSubtotal = subtotalCents;
  let itemSnapshots: Array<{ lineId?: string; menuItemId: string; originalUnitPriceCents: number; originalLineTotalCents: number; discountCents: number; finalLineTotalCents: number }> = [];
  let discountCents: number;
  if (eligibleItems?.length) {
    const calculation = getCouponItemSnapshots(coupon, eligibleItems);
    eligibleSubtotal = calculation.eligibleSubtotal;
    itemSnapshots = calculation.items;
    discountCents = calculation.discountCents;
    if (!itemSnapshots.length) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This offer does not apply to any product in your cart.", ["couponCode"]);
    if (eligibleSubtotal < (coupon.minOrderCents ?? 0)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Your eligible products do not meet the minimum order amount.", ["couponCode"]);
    }
  } else {
    if (coupon.discountType === "BUY_ONE_GET_ONE") {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This Buy 1 Get 1 offer requires cart item details.", ["couponCode"]);
    }
    if (subtotalCents < (coupon.minOrderCents ?? 0)) {
      throw new RiderError(
        400,
        "VALIDATION_ERROR",
        `Minimum order subtotal of $${((coupon.minOrderCents ?? 0) / 100).toFixed(2)} is required for this coupon.`,
        ["couponCode"]
      );
    }
    discountCents = calculateCouponDiscountCents(coupon as any, subtotalCents);
  }
  return {
    couponId: coupon._id.toString(),
    code: coupon.code,
    title: coupon.title ?? coupon.code,
    description: coupon.description ?? "",
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    discountCents: Math.min(eligibleSubtotal, discountCents),
    productIds: (coupon.productIds ?? []).map((id: mongoose.Types.ObjectId) => id.toString()),
    categories: coupon.categories ?? [],
    itemSnapshots
  };
}

async function decrementCouponUsage(couponId: string, customerId: string, perCustomerUsageLimit: number | null | undefined) {
  await Coupon.updateOne({ _id: couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
  if (perCustomerUsageLimit) {
    await CouponCustomerUsage.updateOne(
      { couponId, customerId, usedCount: { $gt: 0 } },
      { $inc: { usedCount: -1 } }
    );
  }
}

export async function reserveCouponUsage(couponId: string, customerId: string, code: string) {
  const now = new Date();
  const coupon = await Coupon.findOneAndUpdate({
    _id: couponId,
    deletedAt: null,
    isActive: true,
    reviewStatus: { $in: ["APPROVED", null] },
    $and: [
      { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
      { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
      { $or: [{ usageLimit: null }, { $expr: { $lt: ["$usedCount", "$usageLimit"] } }] }
    ]
  }, { $inc: { usedCount: 1 } }, { new: true }).lean();
  if (!coupon) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This offer is no longer available or has reached its usage limit.", ["couponCode"]);
  }

  const customerLimit = coupon.perCustomerUsageLimit;
  if (!customerLimit) return { couponId: coupon._id.toString(), customerId, perCustomerUsageLimit: null };
  try {
    let usage = await CouponCustomerUsage.findOneAndUpdate(
      { couponId: coupon._id, customerId, usedCount: { $lt: customerLimit } },
      { $inc: { usedCount: 1 } },
      { new: true }
    );
    if (usage) return { couponId: coupon._id.toString(), customerId, perCustomerUsageLimit: customerLimit };
    const previousOrders = await Order.countDocuments({
      customerId,
      couponCode: code,
      status: { $ne: "CANCELLED" }
    });
    if (previousOrders >= customerLimit) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "You have reached the usage limit for this offer.", ["couponCode"]);
    }
    try {
      await CouponCustomerUsage.create({ couponId: coupon._id, customerId, usedCount: previousOrders + 1 });
    } catch (error) {
      if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
      usage = await CouponCustomerUsage.findOneAndUpdate(
        { couponId: coupon._id, customerId, usedCount: { $lt: customerLimit } },
        { $inc: { usedCount: 1 } },
        { new: true }
      );
      if (!usage) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "You have reached the usage limit for this offer.", ["couponCode"]);
    }
    return { couponId: coupon._id.toString(), customerId, perCustomerUsageLimit: customerLimit };
  } catch (error) {
    await Coupon.updateOne({ _id: coupon._id, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } });
    throw error;
  }
}

export async function releaseCouponUsageReservation(reservation: {
  couponId: string;
  customerId: string;
  perCustomerUsageLimit: number | null;
}) {
  await decrementCouponUsage(reservation.couponId, reservation.customerId, reservation.perCustomerUsageLimit);
}

export async function releaseCouponUsageForOrder(orderId: string) {
  const order = await Order.findOneAndUpdate(
    { _id: orderId, status: "CANCELLED", couponCode: { $ne: null }, couponUsageReleasedAt: null },
    { $set: { couponUsageReleasedAt: new Date() } },
    { new: true }
  ).select("+couponUsageReleasedAt").lean();
  if (!order?.couponCode) return;
  const snapshot = order.offerSnapshots?.[0];
  if (!snapshot?.offerId) return;
  const coupon = await Coupon.findById(snapshot.offerId).select("perCustomerUsageLimit").lean();
  await decrementCouponUsage(
    snapshot.offerId.toString(),
    order.customerId.toString(),
    coupon?.perCustomerUsageLimit
  );
}

export async function listAdminCoupons() {
  const coupons = await Coupon.find({ deletedAt: null }).sort({ createdAt: -1 }).limit(100).lean();
  return coupons.map((c) => ({
    id: c._id.toString(),
    code: c.code,
    title: c.title ?? c.code,
    description: c.description ?? "",
    discountType: c.discountType,
    discountValue: c.discountValue,
    minOrderCents: c.minOrderCents ?? 0,
    maxDiscountCents: c.maxDiscountCents ?? null,
    restaurantId: c.restaurantId?.toString() ?? null,
    productIds: (c.productIds ?? []).map((id: mongoose.Types.ObjectId) => id.toString()),
    categories: c.categories ?? [],
    startsAt: c.startsAt ?? c.createdAt,
    expiresAt: c.expiresAt ?? null,
    usageLimit: c.usageLimit ?? null,
    perCustomerUsageLimit: c.perCustomerUsageLimit ?? null,
    usedCount: c.usedCount ?? 0,
    isProductDeal: c.isProductDeal === true,
    reviewStatus: c.reviewStatus ?? "APPROVED",
    reviewReason: c.reviewReason ?? "",
    isActive: c.isActive,
    createdAt: c.createdAt
  }));
}

export async function createAdminCoupon(administratorId: string, input: unknown) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Code must be 3–40 letters, numbers, hyphens or underscores.", ["code"]);
  }
  const discountType = body.discountType;
  if (discountType !== "PERCENT" && discountType !== "FIXED_CENTS" && discountType !== "BUY_ONE_GET_ONE") {
    throw new RiderError(400, "VALIDATION_ERROR", "discountType must be PERCENT, FIXED_CENTS or BUY_ONE_GET_ONE.", ["discountType"]);
  }
  const discountValue = Number(body.discountValue);
  if (!Number.isSafeInteger(discountValue) || discountValue < 1 || (discountType === "PERCENT" && discountValue > 90) || (discountType === "BUY_ONE_GET_ONE" && discountValue !== 1)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Discount value is out of range.", ["discountValue"]);
  }
  const minOrderCents = body.minOrderCents === undefined ? 0 : Number(body.minOrderCents);
  if (!Number.isSafeInteger(minOrderCents) || minOrderCents < 0) {
    throw new RiderError(400, "VALIDATION_ERROR", "minOrderCents must be a non-negative integer.", ["minOrderCents"]);
  }
  const maxDiscountCents = body.maxDiscountCents === undefined || body.maxDiscountCents === null ? null : Number(body.maxDiscountCents);
  if (maxDiscountCents !== null && (!Number.isSafeInteger(maxDiscountCents) || maxDiscountCents < 1)) {
    throw new RiderError(400, "VALIDATION_ERROR", "maxDiscountCents must be a positive integer.", ["maxDiscountCents"]);
  }
  const usageLimit = body.usageLimit === undefined || body.usageLimit === null ? null : Number(body.usageLimit);
  if (usageLimit !== null && (!Number.isSafeInteger(usageLimit) || usageLimit < 1)) {
    throw new RiderError(400, "VALIDATION_ERROR", "usageLimit must be a positive integer.", ["usageLimit"]);
  }
  const expiresAt = typeof body.expiresAt === "string" && body.expiresAt.trim() ? new Date(body.expiresAt) : null;
  if (expiresAt && Number.isNaN(expiresAt.getTime())) {
    throw new RiderError(400, "VALIDATION_ERROR", "expiresAt must be a valid date.", ["expiresAt"]);
  }
  const restaurantId = typeof body.restaurantId === "string" && body.restaurantId.trim() ? body.restaurantId.trim() : null;
  if (restaurantId && !mongoose.Types.ObjectId.isValid(restaurantId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "restaurantId is invalid.", ["restaurantId"]);
  }
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : code;
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 200) : "";
  const productIdsInput = Array.isArray(body.productIds) ? body.productIds : [];
  const productIds = productIdsInput.filter((value): value is string => typeof value === "string" && mongoose.Types.ObjectId.isValid(value));
  if (productIdsInput.length > 0 && productIds.length !== productIdsInput.length) {
    throw new RiderError(400, "VALIDATION_ERROR", "One or more productIds are invalid.", ["productIds"]);
  }
  const categories = Array.isArray(body.categories)
    ? body.categories.filter((value): value is string => typeof value === "string").map((value) => value.trim()).filter(Boolean).slice(0, 50)
    : [];
  const perCustomerUsageLimit = body.perCustomerUsageLimit === undefined || body.perCustomerUsageLimit === null ? null : Number(body.perCustomerUsageLimit);
  if (perCustomerUsageLimit !== null && (!Number.isSafeInteger(perCustomerUsageLimit) || perCustomerUsageLimit < 1)) {
    throw new RiderError(400, "VALIDATION_ERROR", "perCustomerUsageLimit must be a positive integer.", ["perCustomerUsageLimit"]);
  }
  const startsAt = typeof body.startsAt === "string" && body.startsAt.trim() ? new Date(body.startsAt) : new Date();
  if (Number.isNaN(startsAt.getTime())) {
    throw new RiderError(400, "VALIDATION_ERROR", "startsAt must be a valid date.", ["startsAt"]);
  }
  if (expiresAt && expiresAt.getTime() <= startsAt.getTime()) {
    throw new RiderError(400, "VALIDATION_ERROR", "expiresAt must be later than startsAt.", ["expiresAt"]);
  }

  const created = await Coupon.create({
    code,
    title,
    description,
    discountType,
    discountValue,
    minOrderCents,
    maxDiscountCents,
    restaurantId,
    productIds,
    categories,
    startsAt,
    expiresAt,
    usageLimit,
    perCustomerUsageLimit,
    isProductDeal: body.isProductDeal === true,
    reviewStatus: "APPROVED",
    isActive: body.isActive !== false
  });
  await AdminAuditLog.create({
    administratorId,
    action: "COUPON_CREATE",
    entityType: "COUPON",
    entityId: created._id.toString(),
    at: new Date(),
    metadata: { code: created.code, discountType: created.discountType, discountValue: created.discountValue }
  });
  return {
    id: created._id.toString(),
    code: created.code,
    title: created.title ?? created.code,
    description: created.description ?? "",
    discountType: created.discountType,
    discountValue: created.discountValue,
    minOrderCents: created.minOrderCents ?? 0,
    maxDiscountCents: created.maxDiscountCents ?? null,
    restaurantId: created.restaurantId?.toString() ?? null,
    productIds: (created.productIds ?? []).map((id: mongoose.Types.ObjectId) => id.toString()),
    categories: created.categories ?? [],
    startsAt: created.startsAt ?? created.createdAt,
    expiresAt: created.expiresAt ?? null,
    usageLimit: created.usageLimit ?? null,
    perCustomerUsageLimit: created.perCustomerUsageLimit ?? null,
    usedCount: created.usedCount ?? 0,
    isProductDeal: created.isProductDeal === true,
    reviewStatus: created.reviewStatus ?? "APPROVED",
    reviewReason: created.reviewReason ?? "",
    isActive: created.isActive,
    createdAt: created.createdAt
  };
}

export async function toggleAdminCoupon(administratorId: string, couponId: string, isActive: boolean) {
  if (!mongoose.Types.ObjectId.isValid(couponId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Coupon ID is invalid.", ["couponId"]);
  }
  const updated = await Coupon.findByIdAndUpdate(couponId, { $set: { isActive } }, { new: true }).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Coupon was not found.");
  await AdminAuditLog.create({
    administratorId,
    action: isActive ? "COUPON_ACTIVATE" : "COUPON_DEACTIVATE",
    entityType: "COUPON",
    entityId: updated._id.toString(),
    at: new Date(),
    metadata: { code: updated.code }
  });
  return {
    id: updated._id.toString(),
    code: updated.code,
    isActive: updated.isActive
  };
}

export async function updateAdminCoupon(administratorId: string, couponId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(couponId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Coupon ID is invalid.", ["couponId"]);
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const existing = await Coupon.findOne({ _id: couponId, deletedAt: null }).lean();
  if (!existing) throw new RiderError(404, "NOT_FOUND", "Offer was not found.");
  const updates: Record<string, unknown> = {};
  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";
    if (title.length < 3) throw new RiderError(400, "VALIDATION_ERROR", "Offer title must be at least 3 characters.", ["title"]);
    updates.title = title;
  }
  if ("description" in body) updates.description = typeof body.description === "string" ? body.description.trim().slice(0, 200) : "";
  if ("isActive" in body) updates.isActive = body.isActive === true;
  if ("startsAt" in body) {
    const startsAt = typeof body.startsAt === "string" ? new Date(body.startsAt) : null;
    if (!startsAt || Number.isNaN(startsAt.getTime())) throw new RiderError(400, "VALIDATION_ERROR", "startsAt must be a valid date.", ["startsAt"]);
    updates.startsAt = startsAt;
  }
  if ("expiresAt" in body) {
    if (body.expiresAt === null || body.expiresAt === "") {
      updates.expiresAt = null;
    } else if (typeof body.expiresAt === "string") {
      const expiresAt = new Date(body.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) throw new RiderError(400, "VALIDATION_ERROR", "expiresAt must be a valid date.", ["expiresAt"]);
      updates.expiresAt = expiresAt;
    } else {
      throw new RiderError(400, "VALIDATION_ERROR", "expiresAt must be a valid ISO date or null.", ["expiresAt"]);
    }
  }
  const effectiveStartsAt = (updates.startsAt as Date | undefined) ?? existing.startsAt;
  const effectiveExpiresAt = "expiresAt" in updates ? (updates.expiresAt as Date | null) : existing.expiresAt;
  if (effectiveExpiresAt && effectiveStartsAt && effectiveExpiresAt <= effectiveStartsAt) {
    throw new RiderError(400, "VALIDATION_ERROR", "expiresAt must be after startsAt.", ["expiresAt"]);
  }
  if ("discountType" in body || "discountValue" in body) {
    const discountType = "discountType" in body ? body.discountType : existing.discountType;
    const discountValue = "discountValue" in body ? Number(body.discountValue) : existing.discountValue;
    if (discountType !== "PERCENT" && discountType !== "FIXED_CENTS" && discountType !== "BUY_ONE_GET_ONE") throw new RiderError(400, "VALIDATION_ERROR", "Invalid discount type.", ["discountType"]);
    if (!Number.isSafeInteger(discountValue) || discountValue < 1 || (discountType === "PERCENT" && discountValue > 90) || (discountType === "BUY_ONE_GET_ONE" && discountValue !== 1)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Discount value is out of range.", ["discountValue"]);
    }
    updates.discountType = discountType;
    updates.discountValue = discountValue;
  }
  if ("minOrderCents" in body) {
    const value = Number(body.minOrderCents);
    if (!Number.isSafeInteger(value) || value < 0) throw new RiderError(400, "VALIDATION_ERROR", "minOrderCents must be non-negative.", ["minOrderCents"]);
    updates.minOrderCents = value;
  }
  if ("maxDiscountCents" in body) {
    const value = body.maxDiscountCents === null ? null : Number(body.maxDiscountCents);
    if (value !== null && (!Number.isSafeInteger(value) || value < 1)) throw new RiderError(400, "VALIDATION_ERROR", "maxDiscountCents is invalid.", ["maxDiscountCents"]);
    updates.maxDiscountCents = value;
  }
  if ("usageLimit" in body) {
    const value = body.usageLimit === null ? null : Number(body.usageLimit);
    if (value !== null && (!Number.isSafeInteger(value) || value < 1)) throw new RiderError(400, "VALIDATION_ERROR", "usageLimit is invalid.", ["usageLimit"]);
    updates.usageLimit = value;
  }
  if ("perCustomerUsageLimit" in body) {
    const value = body.perCustomerUsageLimit === null ? null : Number(body.perCustomerUsageLimit);
    if (value !== null && (!Number.isSafeInteger(value) || value < 1)) throw new RiderError(400, "VALIDATION_ERROR", "perCustomerUsageLimit is invalid.", ["perCustomerUsageLimit"]);
    updates.perCustomerUsageLimit = value;
  }
  if ("restaurantId" in body) {
    const value = body.restaurantId === null ? null : String(body.restaurantId);
    if (value && !mongoose.Types.ObjectId.isValid(value)) throw new RiderError(400, "VALIDATION_ERROR", "restaurantId is invalid.", ["restaurantId"]);
    updates.restaurantId = value;
  }
  if ("productIds" in body) {
    if (!Array.isArray(body.productIds) || body.productIds.some((id) => typeof id !== "string" || !mongoose.Types.ObjectId.isValid(id))) {
      throw new RiderError(400, "VALIDATION_ERROR", "productIds are invalid.", ["productIds"]);
    }
    updates.productIds = body.productIds;
  }
  if ("categories" in body) {
    if (!Array.isArray(body.categories)) throw new RiderError(400, "VALIDATION_ERROR", "categories must be an array.", ["categories"]);
    updates.categories = body.categories.filter((value): value is string => typeof value === "string").map((value) => value.trim()).filter(Boolean).slice(0, 50);
  }
  if ("isProductDeal" in body) updates.isProductDeal = body.isProductDeal === true;
  const updated = await Coupon.findByIdAndUpdate(couponId, { $set: updates }, { new: true, runValidators: true }).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Offer was not found.");
  await AdminAuditLog.create({
    administratorId,
    action: "PROMOTIONAL_DEAL_UPDATE",
    entityType: "COUPON",
    entityId: updated._id.toString(),
    at: new Date(),
    metadata: updates
  });
  return (await listAdminCoupons()).find((offer) => offer.id === couponId);
}

export async function deleteAdminCoupon(administratorId: string, couponId: string) {
  if (!mongoose.Types.ObjectId.isValid(couponId)) throw new RiderError(400, "VALIDATION_ERROR", "Coupon ID is invalid.", ["couponId"]);
  const updated = await Coupon.findOneAndUpdate(
    { _id: couponId, deletedAt: null },
    { $set: { deletedAt: new Date(), isActive: false } },
    { new: true }
  ).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Offer was not found.");
  await AdminAuditLog.create({
    administratorId,
    action: "PROMOTIONAL_DEAL_UPDATE",
    entityType: "COUPON",
    entityId: couponId,
    at: new Date()
  });
  return { id: couponId, deleted: true };
}

export async function getOfferPerformanceReport(filters: { from?: string; to?: string; restaurantId?: string; offerId?: string; productId?: string } = {}) {
  const query: Record<string, unknown> = { "offerSnapshots.0": { $exists: true } };
  if (filters.from || filters.to) {
    const createdAt: Record<string, unknown> = {};
    if (filters.from) createdAt.$gte = new Date(filters.from);
    if (filters.to) createdAt.$lte = new Date(filters.to);
    query.createdAt = createdAt;
  }
  if (filters.restaurantId && mongoose.Types.ObjectId.isValid(filters.restaurantId)) query.restaurantId = new mongoose.Types.ObjectId(filters.restaurantId);
  if (filters.offerId && mongoose.Types.ObjectId.isValid(filters.offerId)) query["offerSnapshots.offerId"] = new mongoose.Types.ObjectId(filters.offerId);
  const productId = filters.productId && mongoose.Types.ObjectId.isValid(filters.productId) ? filters.productId : null;
  if (productId) query["offerSnapshots.items.menuItemId"] = new mongoose.Types.ObjectId(productId);

  const offers = await Coupon.find({ deletedAt: null }).lean();
  const now = Date.now();
  const statusCounts = {
    total: offers.length,
    active: offers.filter((offer) => offer.isActive && offer.deletedAt === null && offer.startsAt?.getTime() <= now && (!offer.expiresAt || offer.expiresAt.getTime() > now)).length,
    scheduled: offers.filter((offer) => offer.isActive && offer.startsAt?.getTime() > now).length,
    expired: offers.filter((offer) => offer.expiresAt && offer.expiresAt.getTime() <= now).length
  };
  const orders = await Order.find(query).lean();
  let totalDiscountCents = 0;
  const offerUsage = new Map<string, { offerId: string; offerTitle: string; usageCount: number; discountCents: number; salesCents: number }>();
  const restaurantUsage = new Map<string, { restaurantId: string; usageCount: number; discountCents: number }>();
  const customerUsage = new Map<string, { customerId: string; usageCount: number; discountCents: number }>();
  const productUsage = new Map<string, { menuItemId: string; usageCount: number; discountCents: number }>();
  let ordersUsingOffers = 0;
  let salesGeneratedCents = 0;
  for (const order of orders) {
    let orderHasMatchingOffer = false;
    for (const snapshot of order.offerSnapshots ?? []) {
      const scopedItems = (snapshot.items ?? []).filter((item) =>
        !productId || item.menuItemId?.toString() === productId
      );
      if (productId && scopedItems.length === 0) continue;
      orderHasMatchingOffer = true;
      const offerId = snapshot.offerId?.toString() ?? "unknown";
      const snapshotDiscountCents = productId
        ? scopedItems.reduce((sum, item) => sum + (item.discountCents ?? 0), 0)
        : snapshot.discountCents ?? 0;
      const snapshotSalesCents = productId
        ? scopedItems.reduce((sum, item) => sum + (item.finalLineTotalCents ?? 0), 0)
        : order.subtotal ?? 0;
      totalDiscountCents += snapshotDiscountCents;
      salesGeneratedCents += snapshotSalesCents;
      const offerRow = offerUsage.get(offerId) ?? { offerId, offerTitle: snapshot.offerTitle, usageCount: 0, discountCents: 0, salesCents: 0 };
      offerRow.usageCount += 1;
      offerRow.discountCents += snapshotDiscountCents;
      offerRow.salesCents += snapshotSalesCents;
      offerUsage.set(offerId, offerRow);
      const restaurantId = snapshot.restaurantId?.toString() ?? order.restaurantId.toString();
      const restaurantRow = restaurantUsage.get(restaurantId) ?? { restaurantId, usageCount: 0, discountCents: 0 };
      restaurantRow.usageCount += 1;
      restaurantRow.discountCents += snapshotDiscountCents;
      restaurantUsage.set(restaurantId, restaurantRow);
      const customerId = order.customerId.toString();
      const customerRow = customerUsage.get(customerId) ?? { customerId, usageCount: 0, discountCents: 0 };
      customerRow.usageCount += 1;
      customerRow.discountCents += snapshotDiscountCents;
      customerUsage.set(customerId, customerRow);
      for (const item of scopedItems) {
        const menuItemId = item.menuItemId?.toString();
        if (!menuItemId) continue;
        const productRow = productUsage.get(menuItemId) ?? { menuItemId, usageCount: 0, discountCents: 0 };
        productRow.usageCount += 1;
        productRow.discountCents += item.discountCents ?? 0;
        productUsage.set(menuItemId, productRow);
      }
    }
    if (orderHasMatchingOffer) ordersUsingOffers += 1;
  }
  return {
    ...statusCounts,
    totalOfferUsage: Array.from(offerUsage.values()).reduce((sum, row) => sum + row.usageCount, 0),
    totalDiscountCents,
    ordersUsingOffers,
    salesGeneratedCents: productId
      ? salesGeneratedCents
      : orders.reduce((sum, order) => sum + (order.subtotal ?? 0), 0),
    offerPerformance: Array.from(offerUsage.values()),
    productPerformance: Array.from(productUsage.values()),
    restaurantPerformance: Array.from(restaurantUsage.values()),
    customerUsage: Array.from(customerUsage.values())
  };
}

async function getOwnedRestaurantForCoupon(ownerId: string) {
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id").lean();
  if (!restaurant) {
    throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required to manage restaurant coupons.");
  }
  return restaurant;
}

export async function listOwnedRestaurantCoupons(ownerId: string) {
  const restaurant = await getOwnedRestaurantForCoupon(ownerId);
  const coupons = await Coupon.find({ restaurantId: restaurant._id }).sort({ createdAt: -1 }).limit(50).lean();
  return coupons.map((c) => ({
    id: c._id.toString(),
    code: c.code,
    title: c.title ?? c.code,
    description: c.description ?? "",
    discountType: c.discountType,
    discountValue: c.discountValue,
    minOrderCents: c.minOrderCents ?? 0,
    maxDiscountCents: c.maxDiscountCents ?? null,
    restaurantId: c.restaurantId?.toString() ?? null,
    expiresAt: c.expiresAt ?? null,
    usageLimit: c.usageLimit ?? null,
    perCustomerUsageLimit: c.perCustomerUsageLimit ?? null,
    usedCount: c.usedCount ?? 0,
    isProductDeal: c.isProductDeal === true,
    productIds: (c.productIds ?? []).map((id: mongoose.Types.ObjectId) => id.toString()),
    categories: c.categories ?? [],
    startsAt: c.startsAt ?? c.createdAt,
    reviewStatus: c.reviewStatus ?? "APPROVED",
    reviewReason: c.reviewReason ?? "",
    isActive: c.isActive,
    createdAt: c.createdAt
  }));
}

export async function createOwnedProductDeal(ownerId: string, input: unknown) {
  const restaurant = await getOwnedRestaurantForCoupon(ownerId);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";
  if (title.length < 3) throw new RiderError(400, "VALIDATION_ERROR", "Deal title must be at least 3 characters.", ["title"]);
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 200) : "";
  if (!["PERCENT", "FIXED_CENTS", "BUY_ONE_GET_ONE"].includes(String(body.discountType))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Choose a supported discount type.", ["discountType"]);
  }
  const discountType = body.discountType as "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
  const discountValue = discountType === "BUY_ONE_GET_ONE" ? 1 : Number(body.discountValue);
  if (!Number.isSafeInteger(discountValue) || discountValue < 1 || (discountType === "PERCENT" && discountValue > 90)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Discount value is out of range.", ["discountValue"]);
  }
  const productIdsInput = Array.isArray(body.productIds) ? body.productIds : [];
  if (productIdsInput.some((id) => typeof id !== "string" || !mongoose.Types.ObjectId.isValid(id))) {
    throw new RiderError(400, "VALIDATION_ERROR", "One or more product IDs are invalid.", ["productIds"]);
  }
  const productIds = productIdsInput as string[];
  const categories = Array.isArray(body.categories)
    ? body.categories.filter((value): value is string => typeof value === "string").map((value) => value.trim()).filter(Boolean).slice(0, 50)
    : [];
  if (!productIds.length && !categories.length) {
    throw new RiderError(400, "VALIDATION_ERROR", "Select at least one product or category.", ["productIds", "categories"]);
  }
  if (productIds.length) {
    const ownedCount = await MenuItem.countDocuments({ _id: { $in: productIds }, restaurantId: restaurant._id });
    if (ownedCount !== productIds.length) {
      throw new RiderError(400, "VALIDATION_ERROR", "Deals can only target menu items owned by your restaurant.", ["productIds"]);
    }
  }
  const minOrderCents = body.minOrderCents === undefined ? 0 : Number(body.minOrderCents);
  if (!Number.isSafeInteger(minOrderCents) || minOrderCents < 0) {
    throw new RiderError(400, "VALIDATION_ERROR", "Minimum order must be a non-negative amount.", ["minOrderCents"]);
  }
  const maxDiscountCents = body.maxDiscountCents === undefined || body.maxDiscountCents === null ? null : Number(body.maxDiscountCents);
  if (maxDiscountCents !== null && (!Number.isSafeInteger(maxDiscountCents) || maxDiscountCents < 1)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Maximum discount is invalid.", ["maxDiscountCents"]);
  }
  const usageLimit = body.usageLimit === undefined || body.usageLimit === null ? null : Number(body.usageLimit);
  if (usageLimit !== null && (!Number.isSafeInteger(usageLimit) || usageLimit < 1)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Usage limit must be a positive integer.", ["usageLimit"]);
  }
  const perCustomerUsageLimit = body.perCustomerUsageLimit === undefined || body.perCustomerUsageLimit === null ? null : Number(body.perCustomerUsageLimit);
  if (perCustomerUsageLimit !== null && (!Number.isSafeInteger(perCustomerUsageLimit) || perCustomerUsageLimit < 1)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Per-customer limit must be a positive integer.", ["perCustomerUsageLimit"]);
  }
  const startsAt = typeof body.startsAt === "string" && body.startsAt.trim() ? new Date(body.startsAt) : new Date();
  const expiresAt = typeof body.expiresAt === "string" && body.expiresAt.trim() ? new Date(body.expiresAt) : null;
  if (Number.isNaN(startsAt.getTime()) || (expiresAt && Number.isNaN(expiresAt.getTime()))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Deal dates must be valid.", ["startsAt", "expiresAt"]);
  }
  if (expiresAt && expiresAt.getTime() <= startsAt.getTime()) {
    throw new RiderError(400, "VALIDATION_ERROR", "Expiry must be later than the start date.", ["expiresAt"]);
  }
  const created = await Coupon.create({
    code: `DEAL-${randomBytes(6).toString("hex").toUpperCase()}`,
    title,
    description,
    discountType,
    discountValue,
    minOrderCents,
    maxDiscountCents,
    restaurantId: restaurant._id,
    productIds,
    categories,
    startsAt,
    expiresAt,
    usageLimit,
    perCustomerUsageLimit,
    isProductDeal: true,
    reviewStatus: "PENDING",
    isActive: false
  });
  return {
    id: created._id.toString(),
    code: created.code,
    title: created.title,
    description: created.description,
    discountType: created.discountType,
    discountValue: created.discountValue,
    productIds: created.productIds.map((id: mongoose.Types.ObjectId) => id.toString()),
    categories: created.categories,
    startsAt: created.startsAt,
    expiresAt: created.expiresAt,
    reviewStatus: created.reviewStatus,
    reviewReason: created.reviewReason,
    isActive: created.isActive,
    usedCount: created.usedCount
  };
}

export async function reviewAdminProductDeal(administratorId: string, couponId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(couponId)) throw new RiderError(400, "VALIDATION_ERROR", "Deal ID is invalid.", ["couponId"]);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  if (body.reviewStatus !== "APPROVED" && body.reviewStatus !== "REJECTED") {
    throw new RiderError(400, "VALIDATION_ERROR", "Review status must be APPROVED or REJECTED.", ["reviewStatus"]);
  }
  const reviewReason = typeof body.reviewReason === "string" ? body.reviewReason.trim().slice(0, 200) : "";
  if (body.reviewStatus === "REJECTED" && !reviewReason) {
    throw new RiderError(400, "VALIDATION_ERROR", "Provide a reason when rejecting a deal.", ["reviewReason"]);
  }
  const updated = await Coupon.findOneAndUpdate(
    { _id: couponId, isProductDeal: true, deletedAt: null },
    {
      $set: {
        reviewStatus: body.reviewStatus,
        reviewReason,
        reviewedAt: new Date(),
        isActive: body.reviewStatus === "APPROVED"
      }
    },
    { new: true, runValidators: true }
  ).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Pending product deal was not found.");
  await AdminAuditLog.create({
    administratorId,
    action: "PROMOTIONAL_DEAL_UPDATE",
    entityType: "COUPON",
    entityId: updated._id.toString(),
    at: new Date(),
    metadata: { reviewStatus: body.reviewStatus, reviewReason }
  });
  return (await listAdminCoupons()).find((deal) => deal.id === couponId);
}

export async function createOwnedRestaurantCoupon(ownerId: string, input: unknown) {
  const restaurant = await getOwnedRestaurantForCoupon(ownerId);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Code must be 3–40 letters, numbers, hyphens or underscores.", ["code"]);
  }
  if (body.discountType !== "PERCENT" && body.discountType !== "FIXED_CENTS") {
    throw new RiderError(400, "VALIDATION_ERROR", "discountType must be PERCENT or FIXED_CENTS.", ["discountType"]);
  }
  const discountValue = Number(body.discountValue);
  if (!Number.isSafeInteger(discountValue) || discountValue < 1 || (body.discountType === "PERCENT" && discountValue > 90)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Discount value is out of range.", ["discountValue"]);
  }
  const minOrderCents = body.minOrderCents === undefined ? 0 : Number(body.minOrderCents);
  if (!Number.isSafeInteger(minOrderCents) || minOrderCents < 0) {
    throw new RiderError(400, "VALIDATION_ERROR", "minOrderCents must be a non-negative integer.", ["minOrderCents"]);
  }
  const maxDiscountCents = body.maxDiscountCents === undefined || body.maxDiscountCents === null ? null : Number(body.maxDiscountCents);
  if (maxDiscountCents !== null && (!Number.isSafeInteger(maxDiscountCents) || maxDiscountCents < 1)) {
    throw new RiderError(400, "VALIDATION_ERROR", "maxDiscountCents must be a positive integer.", ["maxDiscountCents"]);
  }
  const usageLimit = body.usageLimit === undefined || body.usageLimit === null ? null : Number(body.usageLimit);
  if (usageLimit !== null && (!Number.isSafeInteger(usageLimit) || usageLimit < 1)) {
    throw new RiderError(400, "VALIDATION_ERROR", "usageLimit must be a positive integer.", ["usageLimit"]);
  }
  const expiresAt = typeof body.expiresAt === "string" && body.expiresAt.trim() ? new Date(body.expiresAt) : null;
  if (expiresAt && Number.isNaN(expiresAt.getTime())) {
    throw new RiderError(400, "VALIDATION_ERROR", "expiresAt must be a valid date.", ["expiresAt"]);
  }
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 200) : "";

  const created = await Coupon.create({
    code,
    description,
    discountType: body.discountType,
    discountValue,
    minOrderCents,
    maxDiscountCents,
    restaurantId: restaurant._id,
    expiresAt,
    usageLimit,
    isActive: true
  });
  return {
    id: created._id.toString(),
    code: created.code,
    description: created.description ?? "",
    discountType: created.discountType,
    discountValue: created.discountValue,
    minOrderCents: created.minOrderCents ?? 0,
    maxDiscountCents: created.maxDiscountCents ?? null,
    restaurantId: created.restaurantId?.toString() ?? null,
    expiresAt: created.expiresAt ?? null,
    usageLimit: created.usageLimit ?? null,
    usedCount: created.usedCount ?? 0,
    isActive: created.isActive,
    createdAt: created.createdAt
  };
}

export async function toggleOwnedRestaurantCoupon(ownerId: string, couponId: string, isActive: boolean) {
  const restaurant = await getOwnedRestaurantForCoupon(ownerId);
  if (!mongoose.Types.ObjectId.isValid(couponId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Coupon ID is invalid.", ["couponId"]);
  }
  const updated = await Coupon.findOneAndUpdate(
    { _id: couponId, restaurantId: restaurant._id },
    { $set: { isActive } },
    { new: true }
  ).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Coupon was not found for this restaurant.");
  return {
    id: updated._id.toString(),
    code: updated.code,
    isActive: updated.isActive
  };
}

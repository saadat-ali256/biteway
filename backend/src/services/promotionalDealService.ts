import mongoose from "mongoose";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { PromotionalDeal } from "../models/PromotionalDeal";
import { MenuItem } from "../models/MenuItem";
import { Restaurant } from "../models/Restaurant";
import { RiderError } from "../utils/riderErrors";
import { resolveRestaurantDeliveryEligibility, type LatLng } from "../utils/geospatial";
import { buildMongoGeoWithinOrClause } from "./restaurantGeoService";
import { isValidCents } from "../utils/money";
import { CLIENT_ORIGIN, resolveStripeConfig } from "../config/env";
import { getStripeClient } from "./stripePaymentService";

export const WEEKLY_DEAL_FEE_CENTS = 1000;

function dealDto(deal: any, restaurantName?: string, restaurantImageUrl?: string | null) {
  const imageUrl = deal.imageUrl ?? restaurantImageUrl ?? null;
  return {
    id: deal._id.toString(),
    restaurantId: deal.restaurantId.toString(),
    ...(restaurantName ? { restaurantName } : {}),
    imageUrl,
    title: deal.title,
    description: deal.description ?? "",
    badgeText: deal.badgeText ?? "DEAL",
    discountPercent: deal.discountPercent ?? 0,
    durationWeeks: deal.durationWeeks ?? 1,
    budgetCents: deal.budgetCents,
    status: deal.status,
    paymentStatus: deal.paymentStatus,
    impressions: deal.impressions ?? 0,
    clicks: deal.clicks ?? 0,
    ctrPercent: deal.impressions > 0 ? Math.round((deal.clicks / deal.impressions) * 1000) / 10 : 0,
    startsAt: deal.startsAt,
    endsAt: deal.endsAt ?? null,
    createdAt: deal.createdAt
  };
}

function publicMenuItemDealImage(restaurantId: unknown, item: { image?: { imageId?: string | null } | null }) {
  return item.image?.imageId ? `/api/restaurants/${String(restaurantId)}/menu-images/${item.image.imageId}` : null;
}

function publicRestaurantDealImage(restaurant: {
  _id: unknown;
  coverImage?: { documentId?: string | null; mimeType?: string | null } | null;
  logo?: { documentId?: string | null; mimeType?: string | null } | null;
}): string | null {
  if (restaurant.coverImage?.documentId && restaurant.coverImage.mimeType?.startsWith("image/")) {
    return `/api/restaurants/${String(restaurant._id)}/images/cover?v=${encodeURIComponent(restaurant.coverImage.documentId)}`;
  }
  if (restaurant.logo?.documentId && restaurant.logo.mimeType?.startsWith("image/")) {
    return `/api/restaurants/${String(restaurant._id)}/images/logo?v=${encodeURIComponent(restaurant.logo.documentId)}`;
  }
  return null;
}

export async function listActivePublicDeals(customerPoint?: LatLng | null) {
  const now = new Date();
  const deals = await PromotionalDeal.find({
    status: "ACTIVE",
    paymentStatus: "PAID",
    startsAt: { $lte: now },
    $or: [{ endsAt: null }, { endsAt: { $gt: now } }]
  })
    .sort({ createdAt: -1 })
    .limit(12)
    .lean();

  const restaurantIds = deals.map((d) => d.restaurantId);
  if (!restaurantIds.length) return [];
  const restFilter: Record<string, unknown> = {
    _id: { $in: restaurantIds },
    status: { $in: ["APPROVED", "ACTIVE"] }
  };
  if (customerPoint) {
    restFilter.$or = buildMongoGeoWithinOrClause(customerPoint);
  }
  const restaurants = await Restaurant.find(restFilter)
    .select("name coverImage logo address location branches deliveryCoverageKm")
    .lean();
  const eligibleRestaurants = customerPoint
    ? restaurants.filter((r) => resolveRestaurantDeliveryEligibility(r, customerPoint).eligible)
    : restaurants;
  const restMap = new Map(
    eligibleRestaurants.map((r) => [
      r._id.toString(),
      { name: r.name, imageUrl: publicRestaurantDealImage(r) }
    ])
  );

  return deals
    .filter((d) => restMap.has(d.restaurantId.toString()))
    .map((d) => {
      const rest = restMap.get(d.restaurantId.toString());
      return dealDto(d, rest?.name, rest?.imageUrl ?? null);
    });
}

export async function trackDealEngagement(dealId: string, type: unknown) {
  if (!mongoose.Types.ObjectId.isValid(dealId)) return;
  if (type !== "impression" && type !== "click") return;
  await PromotionalDeal.updateOne(
    { _id: dealId, status: "ACTIVE" },
    { $inc: type === "impression" ? { impressions: 1 } : { clicks: 1 } }
  );
}

export async function listOwnedDeals(ownerId: string) {
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  const deals = await PromotionalDeal.find({ restaurantId: restaurant._id }).sort({ createdAt: -1 }).lean();
  return deals.map((d) => dealDto(d, restaurant.name));
}

export async function createOwnedDeal(ownerId: string, input: unknown) {
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (title.length < 3 || title.length > 120) {
    throw new RiderError(400, "VALIDATION_ERROR", "Deal title must be 3–120 characters.", ["title"]);
  }
  const description = typeof body.description === "string" ? body.description.trim().slice(0, 300) : "";
  const badgeText = typeof body.badgeText === "string" && body.badgeText.trim() ? body.badgeText.trim().slice(0, 40) : "DEAL";
  const discountPercent = body.discountPercent === undefined ? 10 : Number(body.discountPercent);
  if (!Number.isSafeInteger(discountPercent) || discountPercent < 0 || discountPercent > 90) {
    throw new RiderError(400, "VALIDATION_ERROR", "discountPercent must be 0–90.", ["discountPercent"]);
  }
  let durationWeeks = 1;
  let budgetCents = WEEKLY_DEAL_FEE_CENTS;
  if (body.durationWeeks !== undefined) {
    durationWeeks = Number(body.durationWeeks);
    if (!Number.isSafeInteger(durationWeeks) || durationWeeks < 1 || durationWeeks > 52) {
      throw new RiderError(400, "VALIDATION_ERROR", "Promotion duration must be between 1 and 52 weeks.", ["durationWeeks"]);
    }
    budgetCents = durationWeeks * WEEKLY_DEAL_FEE_CENTS;
  } else {
    budgetCents = Number(body.budgetCents);
    if (!isValidCents(budgetCents) || budgetCents < WEEKLY_DEAL_FEE_CENTS) {
      throw new RiderError(400, "VALIDATION_ERROR", `Campaign budget must be at least $${(WEEKLY_DEAL_FEE_CENTS / 100).toFixed(2)}.`, ["budgetCents"]);
    }
    durationWeeks = Math.max(1, Math.min(52, Math.round(budgetCents / WEEKLY_DEAL_FEE_CENTS)));
    if (budgetCents < durationWeeks * WEEKLY_DEAL_FEE_CENTS) {
      durationWeeks = Math.max(1, Math.floor(budgetCents / WEEKLY_DEAL_FEE_CENTS));
    }
  }
  const created = await PromotionalDeal.create({
    restaurantId: restaurant._id,
    title,
    description,
    badgeText,
    discountPercent,
    durationWeeks,
    budgetCents,
    status: "PENDING_PAYMENT",
    paymentStatus: "UNPAID"
  });
  return dealDto(created, restaurant.name);
}

export async function createDealStripeCheckout(ownerId: string, dealId: string) {
  if (!mongoose.Types.ObjectId.isValid(dealId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Deal ID is invalid.", ["dealId"]);
  }
  if (!resolveStripeConfig().enabled) {
    throw new RiderError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Online deal billing is unavailable until Stripe is configured. Super Admin can activate paid deals manually.");
  }
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  const deal = await PromotionalDeal.findOne({ _id: dealId, restaurantId: restaurant._id }).lean();
  if (!deal) throw new RiderError(404, "NOT_FOUND", "Deal was not found.");
  if (deal.paymentStatus === "PAID") {
    return { dealId: deal._id.toString(), status: deal.status, url: null };
  }
  const stripe = getStripeClient();
  const origin = CLIENT_ORIGIN.split(",")[0].trim();
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "usd",
        unit_amount: deal.budgetCents,
        product_data: {
          name: `BiteWay Promoted Deal: ${deal.title}`,
          description: `Restaurant: ${restaurant.name}`
        }
      }
    }],
    metadata: { dealId: deal._id.toString(), restaurantId: restaurant._id.toString() },
    success_url: `${origin}/restaurant/dashboard?deal_paid=${encodeURIComponent(deal._id.toString())}`,
    cancel_url: `${origin}/restaurant/dashboard?deal_cancelled=1`
  });
  await PromotionalDeal.updateOne({ _id: deal._id }, { $set: { stripeCheckoutSessionId: session.id } });
  return { dealId: deal._id.toString(), status: deal.status, url: session.url };
}

export async function getOwnedDealById(ownerId: string, dealId: string) {
  if (!mongoose.Types.ObjectId.isValid(dealId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Deal ID is invalid.", ["dealId"]);
  }
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  const deal = await PromotionalDeal.findOne({ _id: dealId, restaurantId: restaurant._id }).lean();
  if (!deal) throw new RiderError(404, "NOT_FOUND", "Deal was not found.");
  return dealDto(deal, restaurant.name);
}

export async function payAndActivateOwnedDeal(ownerId: string, dealId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(dealId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Deal ID is invalid.", ["dealId"]);
  }
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  const deal = await PromotionalDeal.findOne({ _id: dealId, restaurantId: restaurant._id }).lean();
  if (!deal) throw new RiderError(404, "NOT_FOUND", "Deal was not found.");

  if (deal.paymentStatus === "PAID") {
    const active = deal.status === "ACTIVE"
      ? deal
      : await PromotionalDeal.findByIdAndUpdate(deal._id, { $set: { status: "ACTIVE" } }, { returnDocument: "after" }).lean();
    return dealDto(active ?? deal, restaurant.name);
  }

  const stripeEnabled = resolveStripeConfig().enabled;
  const body = (typeof input === "object" && input !== null && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const paymentIntentId = typeof body.paymentIntentId === "string" ? body.paymentIntentId.trim() : "";

  if (!stripeEnabled) {
    throw new RiderError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Online deal billing requires configured Stripe payments. Contact Super Admin for manual activation.");
  }
  if (!paymentIntentId) {
    throw new RiderError(400, "VALIDATION_ERROR", "A verified Stripe PaymentIntent is required to activate this deal.", ["paymentIntentId"]);
  }

  const stripe = getStripeClient();
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
  if (intent.status !== "succeeded") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Stripe payment has not succeeded yet.");
  }
  if (intent.currency !== "usd" || intent.amount_received < deal.budgetCents) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Stripe payment amount does not cover this deal budget.");
  }
  if (intent.metadata?.dealId && intent.metadata.dealId !== deal._id.toString()) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Stripe PaymentIntent belongs to another deal.");
  }
  if (intent.metadata?.restaurantId && intent.metadata.restaurantId !== restaurant._id.toString()) {
    throw new RiderError(403, "FORBIDDEN", "Stripe PaymentIntent belongs to another restaurant.");
  }
  const reused = await PromotionalDeal.exists({ _id: { $ne: deal._id }, stripeCheckoutSessionId: paymentIntentId });
  if (reused) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This Stripe PaymentIntent was already used to activate a deal.");
  }

  const now = new Date();
  const weeks = Math.max(1, Number(deal.durationWeeks ?? 1));
  const endsAt = new Date(now.getTime() + weeks * 7 * 24 * 60 * 60 * 1000);

  const updated = await PromotionalDeal.findOneAndUpdate(
    { _id: deal._id, restaurantId: restaurant._id, paymentStatus: "UNPAID" },
    {
      $set: {
        paymentStatus: "PAID",
        status: "ACTIVE",
        stripeCheckoutSessionId: paymentIntentId,
        startsAt: now,
        endsAt
      }
    },
    { returnDocument: "after" }
  ).lean();

  if (!updated) throw new RiderError(404, "NOT_FOUND", "Deal was not found.");
  return dealDto(updated, restaurant.name);
}

export async function toggleOwnedDealVisibility(ownerId: string, dealId: string, active: boolean) {
  if (!mongoose.Types.ObjectId.isValid(dealId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Deal ID is invalid.", ["dealId"]);
  }
  const restaurant = await Restaurant.findOne({ ownerId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("_id name").lean();
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "An approved restaurant is required.");
  const deal = await PromotionalDeal.findOne({ _id: dealId, restaurantId: restaurant._id }).lean();
  if (!deal) throw new RiderError(404, "NOT_FOUND", "Deal was not found.");
  if (active && deal.paymentStatus !== "PAID") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A promotional deal cannot be activated until payment is confirmed.");
  }
  const nextStatus = active ? "ACTIVE" : "PAUSED";
  const updated = await PromotionalDeal.findOneAndUpdate(
    { _id: dealId, restaurantId: restaurant._id },
    { $set: { status: nextStatus } },
    { new: true }
  ).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Deal was not found.");
  return dealDto(updated, restaurant.name);
}

export async function listAdminDeals() {
  const deals = await PromotionalDeal.find().sort({ createdAt: -1 }).limit(100).lean();
  const restaurants = deals.length
    ? await Restaurant.find({ _id: { $in: deals.map((d) => d.restaurantId) } }).select("name").lean()
    : [];
  const restMap = new Map(restaurants.map((r) => [r._id.toString(), r.name]));
  return deals.map((d) => dealDto(d, restMap.get(d.restaurantId.toString())));
}

export async function updateAdminDeal(administratorId: string, dealId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(dealId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Deal ID is invalid.", ["dealId"]);
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const updates: Record<string, unknown> = {};
  if ("status" in body) {
    if (!["PENDING_PAYMENT", "ACTIVE", "PAUSED", "ENDED"].includes(String(body.status))) {
      throw new RiderError(400, "VALIDATION_ERROR", "Invalid deal status.", ["status"]);
    }
    updates.status = body.status;
  }
  if ("paymentStatus" in body) {
    if (body.paymentStatus !== "UNPAID" && body.paymentStatus !== "PAID") {
      throw new RiderError(400, "VALIDATION_ERROR", "Invalid paymentStatus.", ["paymentStatus"]);
    }
    updates.paymentStatus = body.paymentStatus;
  }
  const existing = await PromotionalDeal.findById(dealId).lean();
  if (!existing) throw new RiderError(404, "NOT_FOUND", "Promotional deal was not found.");
  const effectivePaymentStatus = (updates.paymentStatus as string | undefined) ?? existing.paymentStatus;
  if (updates.status === "ACTIVE" && effectivePaymentStatus !== "PAID") {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A promotional deal cannot be activated until payment is confirmed.");
  }
  const updated = await PromotionalDeal.findByIdAndUpdate(dealId, { $set: updates }, { new: true }).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Promotional deal was not found.");
  await AdminAuditLog.create({
    administratorId,
    action: "PROMOTIONAL_DEAL_UPDATE",
    entityType: "PROMOTIONAL_DEAL",
    entityId: updated._id.toString(),
    at: new Date(),
    metadata: updates
  });
  return dealDto(updated);
}

export async function getActiveRestaurantPromoDiscountMap(restaurantIds: string[]): Promise<Map<string, number>> {
  const validIds = [...new Set(restaurantIds.filter((id) => mongoose.Types.ObjectId.isValid(id)))];
  if (!validIds.length) return new Map();
  const now = new Date();
  const activeDeals = await PromotionalDeal.find({
    restaurantId: { $in: validIds.map((id) => new mongoose.Types.ObjectId(id)) },
    status: "ACTIVE",
    paymentStatus: "PAID",
    discountPercent: { $gt: 0 },
    startsAt: { $lte: now },
    $or: [{ endsAt: null }, { endsAt: { $gt: now } }]
  })
    .select("restaurantId discountPercent")
    .lean();

  const map = new Map<string, number>();
  for (const deal of activeDeals) {
    const restId = deal.restaurantId.toString();
    const pct = Math.max(0, Math.min(90, Number(deal.discountPercent ?? 0)));
    const current = map.get(restId) ?? 0;
    if (pct > current) map.set(restId, pct);
  }
  return map;
}

export async function getActiveRestaurantPromoDiscountPercent(restaurantId: string): Promise<number> {
  const map = await getActiveRestaurantPromoDiscountMap([restaurantId]);
  return map.get(restaurantId) ?? 0;
}

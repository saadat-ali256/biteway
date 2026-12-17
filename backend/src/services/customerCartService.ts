import mongoose from "mongoose";
import { CustomerCart } from "../models/CustomerCart";
import { MenuItem } from "../models/MenuItem";
import { Restaurant } from "../models/Restaurant";
import { RiderError } from "../utils/riderErrors";
import { calculateDiscountedUnitPriceCents } from "../utils/money";
import { calculateAutomaticOfferForCart } from "./couponService";
import { getActiveRestaurantPromoDiscountPercent } from "./promotionalDealService";

const MAX_QUANTITY = 100;

function assertObjectId(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || !mongoose.Types.ObjectId.isValid(value)) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} is invalid.`, [field]);
  }
}

function parseQuantity(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > MAX_QUANTITY) {
    throw new RiderError(400, "VALIDATION_ERROR", `Quantity must be between 1 and ${MAX_QUANTITY}.`, ["quantity"]);
  }
  return value;
}

async function availableMenuItem(menuItemId: string) {
  const item = await MenuItem.findById(menuItemId).lean();
  if (!item || item.isSuggested || item.catalogPreviewEnabled || item.approvalStatus === "PENDING" || item.approvalStatus === "REJECTED" ||
      item.priceStatus === "ESTIMATED" || item.priceStatus === "MISSING" ||
      item.priceApprovalStatus === "PENDING" || item.priceApprovalStatus === "REJECTED" || item.isAvailable !== true) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This menu item is unavailable or pending approval.");
  }
  const restaurant = await Restaurant.findOne({ _id: item.restaurantId, status: { $in: ["APPROVED", "ACTIVE"] } }).select("isAvailable").lean();
  if (!restaurant || restaurant.isAvailable === false) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This restaurant is unavailable.");
  return { item, restaurant };
}

export async function getCustomerCart(customerId: string) {
  const cart = await CustomerCart.findOne({ customerId }).lean();
  const restaurant = cart?.restaurantId ? await Restaurant.findOne({
    _id: cart.restaurantId,
    status: { $in: ["APPROVED", "ACTIVE"] }
  }).select("_id name cuisineCategory address status isAvailable").lean() : null;
  const ids = cart?.items.map((entry) => entry.menuItemId) ?? [];
  const [menuItems, paidPromoDiscountPercent] = await Promise.all([
    ids.length ? MenuItem.find({ _id: { $in: ids } }).lean() : Promise.resolve([]),
    restaurant ? getActiveRestaurantPromoDiscountPercent(restaurant._id.toString()) : Promise.resolve(0)
  ]);
  const itemById = new Map(menuItems.map((item) => [item._id.toString(), item]));
  const items = (cart?.items ?? []).map((entry) => {
    const item = itemById.get(entry.menuItemId.toString());
    const available = Boolean(item?.isAvailable && restaurant && restaurant.isAvailable !== false);
    const effectiveDiscountPercent = item ? Math.max(item.discountPercent ?? 0, paidPromoDiscountPercent) : 0;
    const priceBreakdown = available && item
      ? calculateDiscountedUnitPriceCents(item.price, effectiveDiscountPercent)
      : null;
    const unitPrice = priceBreakdown?.discountedUnitPriceCents ?? item?.price ?? null;
    const lineTotal = available && unitPrice !== null ? unitPrice * entry.quantity : null;
    return {
      menuItemId: entry.menuItemId.toString(),
      name: item?.name ?? "Unavailable menu item",
      description: item?.description ?? null,
      category: item?.category ?? null,
      unitPrice,
      originalUnitPrice: item?.price ?? null,
      itemDiscountCents: priceBreakdown ? priceBreakdown.discountCents * entry.quantity : 0,
      discountPercent: effectiveDiscountPercent,
      quantity: entry.quantity,
      lineTotal,
      isAvailable: available,
      imageUrl: item?.image?.imageId ? `/api/restaurants/${cart?.restaurantId}/menu-images/${item.image.imageId}` : null
    };
  });
  const subtotal = items.reduce((total, item) => total + (item.lineTotal ?? 0), 0);
  const offer = restaurant
    ? await calculateAutomaticOfferForCart(customerId, restaurant._id.toString(), items
      .filter((item) => item.isAvailable && item.unitPrice !== null)
      .map((item) => ({
        menuItemId: item.menuItemId,
        name: item.name,
        category: item.category,
        unitPrice: item.unitPrice as number,
        quantity: item.quantity
      })))
    : null;
  const discountCents = offer?.discountCents ?? 0;
  const offeredItemIds = new Map<string, any>((offer?.items ?? []).map((snapshot: any) => [snapshot.menuItemId, snapshot]));
  const offerItems = items.map((item) => {
    const snapshot = offeredItemIds.get(item.menuItemId);
    return {
      ...item,
      discountedUnitPrice: snapshot ? snapshot.finalLineTotalCents / item.quantity : item.unitPrice,
      discountCents: snapshot?.discountCents ?? 0,
      lineTotal: snapshot?.finalLineTotalCents ?? item.lineTotal
    };
  });
  return {
    restaurant: restaurant ? {
      id: restaurant._id.toString(),
      name: restaurant.name,
      cuisineCategory: restaurant.cuisineCategory ?? null,
      address: restaurant.address,
      status: restaurant.status,
      isAvailable: restaurant.isAvailable !== false
    } : null,
    items: offerItems,
    subtotal,
    discountCents,
    appliedOffer: offer ? {
      id: offer.offerId,
      title: offer.offerTitle,
      code: offer.code,
      discountType: offer.discountType,
      discountValue: offer.discountValue,
      originalSubtotalCents: offer.originalSubtotalCents,
      discountCents: offer.discountCents,
      finalSubtotalCents: offer.finalSubtotalCents,
      expiresAt: offer.expiresAt
    } : null,
    deliveryFee: 0,
    total: subtotal - discountCents,
    isValid: items.length > 0 && items.every((item) => item.isAvailable)
  };
}

export async function addItemToCustomerCart(customerId: string, input: unknown) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  const body = input as Record<string, unknown>;
  if (Object.keys(body).some((key) => !["menuItemId", "quantity"].includes(key))) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.");
  assertObjectId(body.menuItemId, "menuItemId");
  const quantity = parseQuantity(body.quantity);
  const { item } = await availableMenuItem(body.menuItemId);
  let cart = await CustomerCart.findOne({ customerId });
  if (!cart) {
    try {
      await CustomerCart.create({ customerId, restaurantId: item.restaurantId, items: [{ menuItemId: item._id, quantity }] });
      return getCustomerCart(customerId);
    } catch (error) {
      if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
      cart = await CustomerCart.findOne({ customerId });
      if (!cart) throw error;
    }
  }
  if (cart.restaurantId && cart.restaurantId.toString() !== item.restaurantId.toString()) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "A cart can contain items from only one restaurant. Clear the current cart first.");
  }
  cart.restaurantId = item.restaurantId;
  const existing = cart.items.find((entry) => entry.menuItemId.toString() === item._id.toString());
  if (existing) {
    const nextQuantity = existing.quantity + quantity;
    if (nextQuantity > MAX_QUANTITY) throw new RiderError(400, "VALIDATION_ERROR", `Item quantity cannot exceed ${MAX_QUANTITY}.`, ["quantity"]);
    existing.quantity = nextQuantity;
  } else {
    cart.items.push({ menuItemId: item._id, quantity });
  }
  await cart.save();
  return getCustomerCart(customerId);
}

export async function updateCustomerCartItem(customerId: string, menuItemId: string, input: unknown) {
  assertObjectId(menuItemId, "menuItemId");
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  const body = input as Record<string, unknown>;
  if (Object.keys(body).some((key) => key !== "quantity")) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.");
  const quantity = parseQuantity(body.quantity);
  const { item } = await availableMenuItem(menuItemId);
  const cart = await CustomerCart.findOne({ customerId });
  if (!cart || cart.restaurantId?.toString() !== item.restaurantId.toString()) throw new RiderError(404, "NOT_FOUND", "Cart item was not found.");
  const entry = cart.items.find((value) => value.menuItemId.toString() === menuItemId);
  if (!entry) throw new RiderError(404, "NOT_FOUND", "Cart item was not found.");
  entry.quantity = quantity;
  await cart.save();
  return getCustomerCart(customerId);
}

export async function removeCustomerCartItem(customerId: string, menuItemId: string) {
  assertObjectId(menuItemId, "menuItemId");
  const cart = await CustomerCart.findOne({ customerId });
  if (!cart) throw new RiderError(404, "NOT_FOUND", "Cart item was not found.");
  cart.items = cart.items.filter((entry) => entry.menuItemId.toString() !== menuItemId) as typeof cart.items;
  if (cart.items.length === 0) cart.restaurantId = null;
  await cart.save();
  return getCustomerCart(customerId);
}

export async function clearCustomerCart(customerId: string) {
  await CustomerCart.deleteOne({ customerId });
  return getCustomerCart(customerId);
}

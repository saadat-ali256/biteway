import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { CustomerCart } from "../models/CustomerCart";
import { CustomizationGroup } from "../models/CustomizationGroup";
import { MenuItem } from "../models/MenuItem";
import { Restaurant } from "../models/Restaurant";
import { RiderError } from "../utils/riderErrors";
import { parseLocationPayload, resolveRestaurantDeliveryEligibility } from "../utils/geospatial";
import { calculateDiscountedUnitPriceCents } from "../utils/money";
import { calculateAutomaticOfferForCart } from "./couponService";
import { getActiveRestaurantPromoDiscountPercent } from "./promotionalDealService";
import {
  computeCartLineConfigHash,
  loadPublicCustomizationGroupsByMenuItems,
  resolveAndValidateSelectionsForItem
} from "./productCustomizationService";

const MAX_QUANTITY = 100;

function assertObjectId(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || !mongoose.Types.ObjectId.isValid(value)) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} is invalid.`, [field]);
  }
}

function assertItemKey(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 80) {
    throw new RiderError(400, "VALIDATION_ERROR", "Cart item key is invalid.", ["menuItemId"]);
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

function findCartLineIndex(items: any[], key: string): number {
  const byLineId = items.findIndex((entry) => entry.lineId === key);
  if (byLineId >= 0) return byLineId;
  if (mongoose.Types.ObjectId.isValid(key)) {
    return items.findIndex((entry) => entry.menuItemId.toString() === key);
  }
  return -1;
}

export async function getCustomerCart(customerId: string, preloadedCart?: any) {
  const cart = preloadedCart !== undefined ? preloadedCart : await CustomerCart.findOne({ customerId }).lean();
  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0) {
    return {
      restaurant: null,
      items: [],
      subtotal: 0,
      discountCents: 0,
      priceChanges: [],
      hasPriceChanges: false,
      appliedOffer: null,
      deliveryFee: 0,
      total: 0,
      isValid: false
    };
  }
  const restaurant = cart?.restaurantId ? await Restaurant.findOne({
    _id: cart.restaurantId,
    status: { $in: ["APPROVED", "ACTIVE"] }
  }).select("_id name cuisineCategory address status isAvailable").lean() : null;

  const ids = Array.from(new Set<string>((cart?.items ?? []).map((entry: any) => entry.menuItemId.toString())));
  const [menuItems, paidPromoDiscountPercent] = await Promise.all([
    ids.length ? MenuItem.find({ _id: { $in: ids } }).lean() : Promise.resolve([]),
    restaurant ? getActiveRestaurantPromoDiscountPercent(restaurant._id.toString()) : Promise.resolve(0)
  ]);

  const groupIds = Array.from(new Set([
    ...menuItems.flatMap((m) => (m.customizationGroupIds ?? []).map((id: unknown) => String(id))),
    ...(cart?.items ?? []).flatMap((entry: any) => (entry.selections ?? []).map((s: any) => String(s.groupId)))
  ])).filter((id) => mongoose.Types.ObjectId.isValid(id));

  const [rawGroups, itemCustomizationGroups] = await Promise.all([
    groupIds.length ? CustomizationGroup.find({ _id: { $in: groupIds } }).lean() : Promise.resolve([]),
    loadPublicCustomizationGroupsByMenuItems(menuItems)
  ]);
  const rawGroupById = new Map(rawGroups.map((g) => [g._id.toString(), g]));
  const itemById = new Map(menuItems.map((item) => [item._id.toString(), item]));

  const totalQtyByMenuItem = new Map<string, number>();
  for (const entry of (cart?.items ?? [])) {
    const k = entry.menuItemId.toString();
    totalQtyByMenuItem.set(k, (totalQtyByMenuItem.get(k) ?? 0) + entry.quantity);
  }

  const items = await Promise.all((cart?.items ?? []).map(async (entry: any, index: number) => {
    const lineId = entry.lineId || `${entry.menuItemId.toString()}-${index}`;
    const item = itemById.get(entry.menuItemId.toString());
    const itemActive = Boolean(item && item.isAvailable !== false && restaurant && restaurant.isAvailable !== false &&
      item.isSuggested !== true && item.catalogPreviewEnabled !== true &&
      (item.approvalStatus == null || item.approvalStatus === "APPROVED") &&
      (item.priceStatus == null || item.priceStatus === "VERIFIED") &&
      (item.priceApprovalStatus == null || item.priceApprovalStatus === "APPROVED"));

    const storedSelections = (entry.selections ?? []).map((sel: any) => ({
      groupId: String(sel.groupId),
      groupName: sel.groupName,
      categoryType: sel.categoryType ?? "CUSTOM",
      optionId: String(sel.optionId),
      optionName: sel.optionName,
      priceCents: sel.priceCents
    }));

    let customizationValid = true;
    let customizationError: string | null = null;
    let customizationTotalCents = storedSelections.reduce((sum: number, s: any) => sum + (Number.isFinite(s.priceCents) ? s.priceCents : 0), 0);
    let resolvedSelections = storedSelections;
    const specialInstructions = entry.specialInstructions ?? "";

    if (item && itemActive) {
      try {
        const validated = await resolveAndValidateSelectionsForItem({
          menuItem: item,
          rawSelections: storedSelections.map((s: any) => ({ groupId: s.groupId, optionId: s.optionId })),
          specialInstructions,
          allowDefaultResolution: false,
          groupsById: rawGroupById
        });
        customizationTotalCents = validated.customizationTotalCents;
        resolvedSelections = validated.normalizedSelections.map((sel) => ({
          groupId: sel.groupId.toString(),
          groupName: sel.groupName,
          categoryType: sel.categoryType,
          optionId: sel.optionId.toString(),
          optionName: sel.optionName,
          priceCents: sel.priceCents
        }));
      } catch (validationError) {
        customizationValid = false;
        customizationError = validationError instanceof Error
          ? validationError.message
          : "Selected customization options are no longer available.";
      }
    }

    const totalItemQty = item ? (totalQtyByMenuItem.get(item._id.toString()) ?? entry.quantity) : entry.quantity;
    const stockInsufficient = Boolean(
      item && item.stockQuantity !== null && item.stockQuantity !== undefined && item.stockQuantity < totalItemQty
    );
    const available = itemActive && customizationValid && !stockInsufficient;
    const unavailabilityReason = !item
      ? "Item was removed from the menu."
      : !itemActive
        ? "This item is currently unavailable."
        : !customizationValid
          ? customizationError
          : stockInsufficient
            ? `Only ${item.stockQuantity} left in stock.`
            : null;

    const basePriceCents = item?.price ?? null;
    const unitTotalBeforeDiscountCents = basePriceCents !== null ? basePriceCents + customizationTotalCents : null;
    const effectiveDiscountPercent = item ? Math.max(item.discountPercent ?? 0, paidPromoDiscountPercent) : 0;
    const priceBreakdown = unitTotalBeforeDiscountCents !== null
      ? calculateDiscountedUnitPriceCents(unitTotalBeforeDiscountCents, effectiveDiscountPercent)
      : null;
    const unitPrice = priceBreakdown?.discountedUnitPriceCents ?? unitTotalBeforeDiscountCents;
    const lineTotal = available && unitPrice !== null ? unitPrice * entry.quantity : null;

    const previousUnitPriceCents = typeof entry.quotedUnitPriceCents === "number" ? entry.quotedUnitPriceCents : null;
    const priceChanged = Boolean(available && unitPrice !== null && previousUnitPriceCents !== null && previousUnitPriceCents !== unitPrice);

    return {
      lineId,
      menuItemId: entry.menuItemId.toString(),
      name: item?.name ?? "Unavailable menu item",
      description: item?.description ?? null,
      category: item?.category ?? null,
      basePriceCents,
      customizationTotalCents,
      unitTotalBeforeDiscountCents,
      unitPrice,
      originalUnitPrice: unitTotalBeforeDiscountCents,
      previousUnitPriceCents: priceChanged ? previousUnitPriceCents : null,
      priceChanged,
      itemDiscountCents: priceBreakdown ? priceBreakdown.discountCents * entry.quantity : 0,
      discountPercent: effectiveDiscountPercent,
      quantity: entry.quantity,
      lineTotal,
      specialInstructions,
      selections: resolvedSelections,
      customizationGroups: item ? (itemCustomizationGroups.get(item._id.toString()) ?? []) : [],
      stockQuantity: item?.stockQuantity ?? null,
      isAvailable: available,
      unavailabilityReason,
      imageUrl: item?.image?.imageId ? `/api/restaurants/${cart?.restaurantId}/menu-images/${item.image.imageId}` : null
    };
  }));

  const subtotal = items.reduce((total, item) => total + (item.lineTotal ?? 0), 0);
  const offer = restaurant
    ? await calculateAutomaticOfferForCart(customerId, restaurant._id.toString(), items
      .filter((item) => item.isAvailable && item.unitPrice !== null)
      .map((item) => ({
        lineId: item.lineId,
        menuItemId: item.menuItemId,
        name: item.name,
        category: item.category,
        unitPrice: item.unitPrice as number,
        quantity: item.quantity
      })))
    : null;
  const discountCents = offer?.discountCents ?? 0;
  const offeredByLineId = new Map<string, any>();
  for (const snapshot of (offer?.items ?? [])) {
    if (snapshot.lineId) offeredByLineId.set(snapshot.lineId, snapshot);
    else if (!offeredByLineId.has(snapshot.menuItemId)) offeredByLineId.set(snapshot.menuItemId, snapshot);
  }

  const offerItems = items.map((item) => {
    const snapshot = offeredByLineId.get(item.lineId) ?? offeredByLineId.get(item.menuItemId);
    return {
      ...item,
      discountedUnitPrice: snapshot ? Math.round(snapshot.finalLineTotalCents / item.quantity) : item.unitPrice,
      discountCents: snapshot?.discountCents ?? 0,
      lineTotal: snapshot?.finalLineTotalCents ?? item.lineTotal
    };
  });

  const priceChanges = offerItems
    .filter((item) => item.priceChanged && item.previousUnitPriceCents !== null && item.unitPrice !== null)
    .map((item) => ({
      lineId: item.lineId,
      menuItemId: item.menuItemId,
      name: item.name,
      previousUnitPriceCents: item.previousUnitPriceCents as number,
      currentUnitPriceCents: item.unitPrice as number
    }));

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
    priceChanges,
    hasPriceChanges: priceChanges.length > 0,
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
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const allowed = new Set(["menuItemId", "quantity", "selections", "specialInstructions"]);
  if (Object.keys(body).some((key) => !allowed.has(key))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.");
  }
  assertObjectId(body.menuItemId, "menuItemId");
  const quantity = parseQuantity(body.quantity);
  const [{ item }, existingCartDoc] = await Promise.all([
    availableMenuItem(body.menuItemId),
    CustomerCart.findOne({ customerId })
  ]);

  const [paidPromoDiscountPercent, resolved] = await Promise.all([
    getActiveRestaurantPromoDiscountPercent(item.restaurantId.toString()),
    resolveAndValidateSelectionsForItem({
      menuItem: item,
      rawSelections: body.selections,
      specialInstructions: body.specialInstructions,
      allowDefaultResolution: body.selections === undefined
    })
  ]);
  const effectiveDiscountPercent = Math.max(item.discountPercent ?? 0, paidPromoDiscountPercent);
  const unitPriceBeforeDiscount = item.price + resolved.customizationTotalCents;
  const quotedUnitPriceCents = calculateDiscountedUnitPriceCents(unitPriceBeforeDiscount, effectiveDiscountPercent).discountedUnitPriceCents;

  const newEntry = {
    lineId: randomUUID(),
    menuItemId: item._id,
    quantity,
    specialInstructions: resolved.specialInstructions,
    configHash: resolved.configHash,
    quotedUnitPriceCents,
    selections: resolved.normalizedSelections
  };

  let cart = existingCartDoc;
  if (!cart) {
    if (item.stockQuantity !== null && item.stockQuantity !== undefined && item.stockQuantity < quantity) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", `Only ${item.stockQuantity} left in stock for ${item.name}.`);
    }
    try {
      const created = await CustomerCart.create({ customerId, restaurantId: item.restaurantId, items: [newEntry] });
      return getCustomerCart(customerId, created.toObject());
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

  const currentQtyForItem = (cart.items as any[])
    .filter((entry) => entry.menuItemId.toString() === item._id.toString())
    .reduce((sum, entry) => sum + entry.quantity, 0);
  if (item.stockQuantity !== null && item.stockQuantity !== undefined && item.stockQuantity < currentQtyForItem + quantity) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", `Only ${item.stockQuantity} left in stock for ${item.name}.`);
  }

  const existing = (cart.items as any[]).find((entry) => {
    const entryHash = entry.configHash || computeCartLineConfigHash(entry.menuItemId.toString(), entry.selections ?? [], entry.specialInstructions ?? "");
    return entry.menuItemId.toString() === item._id.toString() && entryHash === resolved.configHash;
  });

  if (existing) {
    const nextQuantity = existing.quantity + quantity;
    if (nextQuantity > MAX_QUANTITY) {
      throw new RiderError(400, "VALIDATION_ERROR", `Item quantity cannot exceed ${MAX_QUANTITY}.`, ["quantity"]);
    }
    existing.quantity = nextQuantity;
    existing.quotedUnitPriceCents = quotedUnitPriceCents;
    if (!existing.lineId) existing.lineId = randomUUID();
    existing.configHash = resolved.configHash;
  } else {
    cart.items.push(newEntry as any);
  }
  await cart.save();
  return getCustomerCart(customerId, cart.toObject());
}

export async function updateCustomerCartItem(customerId: string, itemKey: string, input: unknown) {
  assertItemKey(itemKey);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const allowed = new Set(["quantity", "selections", "specialInstructions"]);
  if (Object.keys(body).length === 0 || Object.keys(body).some((key) => !allowed.has(key))) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported or missing fields.");
  }

  const cart = await CustomerCart.findOne({ customerId });
  if (!cart) throw new RiderError(404, "NOT_FOUND", "Cart item was not found.");
  const targetIndex = findCartLineIndex(cart.items as any[], itemKey);
  if (targetIndex < 0) throw new RiderError(404, "NOT_FOUND", "Cart item was not found.");

  const entry = (cart.items as any[])[targetIndex];
  const nextQuantity = body.quantity !== undefined ? parseQuantity(body.quantity) : entry.quantity;
  const { item } = await availableMenuItem(entry.menuItemId.toString());
  if (cart.restaurantId?.toString() !== item.restaurantId.toString()) {
    throw new RiderError(404, "NOT_FOUND", "Cart item was not found.");
  }
  const otherLinesQty = (cart.items as any[])
    .filter((other, idx) => idx !== targetIndex && other.menuItemId.toString() === item._id.toString())
    .reduce((sum, other) => sum + other.quantity, 0);
  if (item.stockQuantity !== null && item.stockQuantity !== undefined && item.stockQuantity < otherLinesQty + nextQuantity) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", `Only ${item.stockQuantity} left in stock for ${item.name}.`);
  }

  const paidPromoDiscountPercent = await getActiveRestaurantPromoDiscountPercent(item.restaurantId.toString());
  const effectiveDiscountPercent = Math.max(item.discountPercent ?? 0, paidPromoDiscountPercent);

  if (body.selections !== undefined || body.specialInstructions !== undefined) {
    const rawSelections = body.selections !== undefined
      ? body.selections
      : (entry.selections ?? []).map((s: any) => ({ groupId: String(s.groupId), optionId: String(s.optionId) }));
    const resolved = await resolveAndValidateSelectionsForItem({
      menuItem: item,
      rawSelections,
      specialInstructions: body.specialInstructions !== undefined ? body.specialInstructions : entry.specialInstructions ?? "",
      allowDefaultResolution: false
    });
    const quotedUnitPriceCents = calculateDiscountedUnitPriceCents(
      item.price + resolved.customizationTotalCents,
      effectiveDiscountPercent
    ).discountedUnitPriceCents;

    const duplicateIndex = (cart.items as any[]).findIndex((other, idx) => {
      if (idx === targetIndex) return false;
      const otherHash = other.configHash || computeCartLineConfigHash(other.menuItemId.toString(), other.selections ?? [], other.specialInstructions ?? "");
      return other.menuItemId.toString() === item._id.toString() && otherHash === resolved.configHash;
    });

    if (duplicateIndex >= 0) {
      const targetOther = (cart.items as any[])[duplicateIndex];
      const combinedQty = targetOther.quantity + nextQuantity;
      if (combinedQty > MAX_QUANTITY) {
        throw new RiderError(400, "VALIDATION_ERROR", `Item quantity cannot exceed ${MAX_QUANTITY}.`, ["quantity"]);
      }
      targetOther.quantity = combinedQty;
      targetOther.quotedUnitPriceCents = quotedUnitPriceCents;
      cart.items.splice(targetIndex, 1);
    } else {
      entry.quantity = nextQuantity;
      entry.selections = resolved.normalizedSelections;
      entry.specialInstructions = resolved.specialInstructions;
      entry.configHash = resolved.configHash;
      entry.quotedUnitPriceCents = quotedUnitPriceCents;
      if (!entry.lineId) entry.lineId = randomUUID();
    }
  } else {
    entry.quantity = nextQuantity;
    const currentCustomizationCents = (entry.selections ?? []).reduce((sum: number, s: any) => sum + (s.priceCents ?? 0), 0);
    entry.quotedUnitPriceCents = calculateDiscountedUnitPriceCents(
      item.price + currentCustomizationCents,
      effectiveDiscountPercent
    ).discountedUnitPriceCents;
    if (!entry.lineId) entry.lineId = randomUUID();
  }

  await cart.save();
  return getCustomerCart(customerId, cart.toObject());
}

export async function confirmCustomerCartPrices(customerId: string) {
  const latest = await getCustomerCart(customerId);
  const cart = await CustomerCart.findOne({ customerId });
  if (cart && latest.items.length) {
    const unitPriceByLineId = new Map(latest.items.map((item) => [item.lineId, item.unitPrice]));
    for (let i = 0; i < cart.items.length; i += 1) {
      const entry: any = cart.items[i];
      const lineId = entry.lineId || `${entry.menuItemId.toString()}-${i}`;
      const currentUnitPrice = unitPriceByLineId.get(lineId);
      if (typeof currentUnitPrice === "number" && Number.isSafeInteger(currentUnitPrice)) {
        entry.quotedUnitPriceCents = currentUnitPrice;
        if (!entry.lineId) entry.lineId = lineId;
      }
    }
    await cart.save();
  }
  return getCustomerCart(customerId);
}

export async function removeCustomerCartItem(customerId: string, itemKey: string) {
  assertItemKey(itemKey);
  const cart = await CustomerCart.findOne({ customerId });
  if (!cart) throw new RiderError(404, "NOT_FOUND", "Cart item was not found.");
  const targetIndex = findCartLineIndex(cart.items as any[], itemKey);
  if (targetIndex < 0) throw new RiderError(404, "NOT_FOUND", "Cart item was not found.");
  cart.items.splice(targetIndex, 1);
  if (cart.items.length === 0) cart.restaurantId = null;
  await cart.save();
  return getCustomerCart(customerId, cart.toObject());
}

export async function clearCustomerCart(customerId: string) {
  await CustomerCart.deleteOne({ customerId });
  return getCustomerCart(customerId, null);
}

/**
 * Clears the customer's active cart whenever the newly confirmed delivery location
 * falls outside the cart restaurant's allowed delivery radius (or active branches).
 */
export async function reconcileCustomerCartForLocation(customerId: string, body: unknown) {
  const payload = body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
  const dryRun = payload.dryRun === true;
  const locationInput = payload.location ?? payload.deliveryLocation ?? body;
  const customerPoint = parseLocationPayload(locationInput, "location");
  if (!customerPoint) {
    throw new RiderError(400, "VALIDATION_ERROR", "Location coordinates are required.", ["location"]);
  }

  const cart = await CustomerCart.findOne({ customerId }).lean();
  if (!cart || !Array.isArray(cart.items) || cart.items.length === 0 || !cart.restaurantId) {
    return {
      cleared: false,
      outOfRadius: false,
      reason: null,
      previousRestaurantName: null,
      cart: await getCustomerCart(customerId)
    };
  }

  const restaurant = await Restaurant.findById(cart.restaurantId)
    .select("name address status isAvailable deliveryCoverageKm location branches")
    .lean();

  if (!restaurant || !["APPROVED", "ACTIVE"].includes(restaurant.status ?? "") || restaurant.isAvailable === false) {
    const reason = "This restaurant is unavailable for delivery to your selected location.";
    const previousRestaurantName = restaurant?.name ?? null;
    if (dryRun) {
      return {
        cleared: false,
        outOfRadius: true,
        reason,
        previousRestaurantName,
        cart: await getCustomerCart(customerId)
      };
    }
    const emptyCart = await clearCustomerCart(customerId);
    return {
      cleared: true,
      outOfRadius: true,
      reason,
      previousRestaurantName,
      cart: emptyCart
    };
  }

  const eligibility = resolveRestaurantDeliveryEligibility(restaurant as any, customerPoint);
  if (!eligibility.eligible) {
    const reason = eligibility.reason ?? "Selected location is outside this restaurant's delivery radius.";
    const previousRestaurantName = restaurant.name ?? null;
    if (dryRun) {
      return {
        cleared: false,
        outOfRadius: true,
        reason,
        previousRestaurantName,
        cart: await getCustomerCart(customerId)
      };
    }
    const emptyCart = await clearCustomerCart(customerId);
    return {
      cleared: true,
      outOfRadius: true,
      reason,
      previousRestaurantName,
      cart: emptyCart
    };
  }

  return {
    cleared: false,
    outOfRadius: false,
    reason: null,
    previousRestaurantName: null,
    cart: await getCustomerCart(customerId)
  };
}

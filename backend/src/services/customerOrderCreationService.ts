import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { CustomerCart } from "../models/CustomerCart";
import { CustomerAddress } from "../models/CustomerAddress";
import { User } from "../models/User";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { Delivery } from "../models/Delivery";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { PAYMENT_METHOD, PAYMENT_STATUS } from "../constants/payment";
import { RiderError } from "../utils/riderErrors";
import { calculateDiscountedUnitPriceCents, isValidCents } from "../utils/money";
import { getActiveRestaurantPromoDiscountPercent } from "./promotionalDealService";
import { ensureCodPaymentInitiated, payableAmount } from "./paymentService";
import { notifyOrderPlaced, notifySafely } from "./notificationEvents";
import { getPlatformConfig } from "./siteSettingsService";
import {
  calculateAutomaticOfferForCart,
  releaseCouponUsageReservation,
  reserveCouponUsage,
  validateCouponForOrder
} from "./couponService";
import { selectNearestBranchForCustomer } from "./restaurantBranchService";
import { CustomizationGroup } from "../models/CustomizationGroup";
import { resolveAndValidateSelectionsForItem } from "./productCustomizationService";
import { fromGeoJsonPoint, resolveRestaurantDeliveryEligibility } from "../utils/geospatial";

function snapshot(
  address: {
    label: string;
    customLabel?: string | null;
    recipientName: string;
    phone: string;
    country?: string | null;
    city?: string | null;
    area?: string | null;
    streetAddress: string;
    building?: string | null;
    apartment?: string | null;
    postalCode?: string | null;
    deliveryInstructions?: string | null;
  },
  coords?: { latitude: number; longitude: number } | null
) {
  return {
    label: address.label,
    ...(address.customLabel ? { customLabel: address.customLabel } : {}),
    recipientName: address.recipientName,
    phone: address.phone,
    ...(address.country ? { country: address.country } : {}),
    ...(address.city ? { city: address.city } : {}),
    ...(address.area ? { area: address.area } : {}),
    streetAddress: address.streetAddress,
    ...(address.building ? { building: address.building } : {}),
    ...(address.apartment ? { apartment: address.apartment } : {}),
    ...(address.postalCode ? { postalCode: address.postalCode } : {}),
    ...(address.deliveryInstructions ? { deliveryInstructions: address.deliveryInstructions } : {}),
    ...(coords ? { latitude: coords.latitude, longitude: coords.longitude } : {})
  };
}

function validIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(value);
}

function requestFingerprint(input: Record<string, unknown>, cart: { restaurantId?: unknown; items: Array<{ menuItemId: unknown; quantity: number; configHash?: string | null }> }) {
  const items = cart.items
    .map((item) => ({ menuItemId: String(item.menuItemId), quantity: item.quantity, configHash: item.configHash ?? "" }))
    .sort((left, right) => left.menuItemId.localeCompare(right.menuItemId) || left.configHash.localeCompare(right.configHash));
  const request = {
    type: input.type,
    addressId: input.type === "DELIVERY" ? (input.addressId ?? null) : null,
    deliveryLocation: input.type === "DELIVERY" ? (input.deliveryLocation ?? null) : null,
    paymentMethod: input.paymentMethod,
    couponCode: typeof input.couponCode === "string" ? input.couponCode.trim().toUpperCase() : null,
    scheduledFor: input.scheduledFor ?? null,
    branchId: input.branchId ?? null,
    restaurantId: String(cart.restaurantId),
    items
  };
  return createHash("sha256").update(JSON.stringify(request)).digest("hex");
}

async function retryExistingOrder(customerId: string, input: Record<string, unknown>, order: any) {
  const cart = await CustomerCart.findOne({ customerId }).lean();
  if (cart?.items.length && order.requestFingerprint) {
    if (requestFingerprint(input, cart) !== order.requestFingerprint) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "This idempotency key was already used for a different cart.");
    }
  }
  return completeCreatedOrder(order, parseDeliveryLocation(input.deliveryLocation));
}

export function serializeCustomerOrder(order: any) {
  return {
    id: order._id.toString(),
    orderReference: order._id.toString().slice(-8).toUpperCase(),
    status: order.status,
    type: order.type,
    scheduledFor: order.scheduledFor ?? null,
    restaurantId: order.restaurantId.toString(),
    items: order.items.map((item: any) => ({
      menuItemId: item.menuItemId?.toString() ?? null,
      itemName: item.itemName,
      description: item.description ?? null,
      category: item.category ?? null,
      selectedOptions: item.selectedOptions ?? [],
      basePriceCents: item.basePriceCents ?? item.originalUnitPrice ?? item.unitPrice,
      customizationTotalCents: item.customizationTotalCents ?? (item.selectedOptions ?? []).reduce((s: number, o: any) => s + (o.additionalPrice ?? 0), 0),
      unitTotalBeforeDiscountCents: item.unitTotalBeforeDiscountCents ?? item.originalUnitPrice ?? item.unitPrice,
      specialInstructions: item.specialInstructions ?? "",
      unitPrice: item.unitPrice,
      originalUnitPrice: item.originalUnitPrice ?? item.unitPrice,
      itemDiscountCents: item.itemDiscountCents ?? 0,
      discountPercent: item.discountPercent ?? 0,
      quantity: item.quantity,
      lineTotal: item.lineTotal ?? item.unitPrice * item.quantity
    })),
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    platformFeeCents: order.platformFeeCents ?? 0,
    taxCents: order.taxCents ?? 0,
    discountCents: order.discountCents ?? 0,
    couponCode: order.couponCode ?? null,
    offerSnapshots: (order.offerSnapshots ?? []).map((offer: any) => ({
      offerId: offer.offerId?.toString(),
      offerTitle: offer.offerTitle,
      discountType: offer.discountType,
      discountValue: offer.discountValue,
      restaurantId: offer.restaurantId?.toString(),
      originalSubtotalCents: offer.originalSubtotalCents,
      discountCents: offer.discountCents,
      finalSubtotalCents: offer.finalSubtotalCents,
      appliedAt: offer.appliedAt,
      items: (offer.items ?? []).map((item: any) => ({
        menuItemId: item.menuItemId?.toString(),
        originalUnitPriceCents: item.originalUnitPriceCents,
        originalLineTotalCents: item.originalLineTotalCents,
        discountCents: item.discountCents,
        finalLineTotalCents: item.finalLineTotalCents
      }))
    })),
    total: payableAmount(order),
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus ?? "UNKNOWN",
    deliveryAddressSnapshot: order.type === "DELIVERY" ? order.deliveryAddressSnapshot ?? null : null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt
  };
}

type DeliveryLocationInput = { latitude: number; longitude: number };

function parseDeliveryLocation(value: unknown): DeliveryLocationInput | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new RiderError(400, "VALIDATION_ERROR", "deliveryLocation must be a JSON object.", ["deliveryLocation"]);
  }
  const location = value as Record<string, unknown>;
  const unsupported = Object.keys(location).filter((key) => key !== "latitude" && key !== "longitude");
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "deliveryLocation contains unsupported fields.", unsupported);
  if (typeof location.latitude !== "number" || !Number.isFinite(location.latitude) || location.latitude < -90 || location.latitude > 90) {
    throw new RiderError(400, "VALIDATION_ERROR", "deliveryLocation latitude must be between -90 and 90.", ["deliveryLocation.latitude"]);
  }
  if (typeof location.longitude !== "number" || !Number.isFinite(location.longitude) || location.longitude < -180 || location.longitude > 180) {
    throw new RiderError(400, "VALIDATION_ERROR", "deliveryLocation longitude must be between -180 and 180.", ["deliveryLocation.longitude"]);
  }
  return { latitude: location.latitude, longitude: location.longitude };
}

async function completeCreatedOrder(order: any, deliveryLocation?: DeliveryLocationInput) {
  if (order.paymentMethod === PAYMENT_METHOD.COD) await ensureCodPaymentInitiated(order);
  if (deliveryLocation && order.type === "DELIVERY") {
    await CustomerDeliveryLocation.updateOne(
      { orderId: order._id },
      {
        $setOnInsert: {
          orderId: order._id,
          customerId: order.customerId,
          location: { type: "Point", coordinates: [deliveryLocation.longitude, deliveryLocation.latitude] },
          consentedAt: new Date(),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
        }
      },
      { upsert: true, runValidators: true }
    );
  }
  if (order.paymentMethod === PAYMENT_METHOD.COD && order.type === "DELIVERY") {
    const deliveryExists = await Delivery.exists({ orderId: order._id });
    if (!deliveryExists) {
      try {
        await Delivery.create({
          orderId: order._id,
          restaurantId: order.restaurantId,
          customerId: order.customerId,
          deliveryStatus: DELIVERY_STATUS.PENDING_ASSIGNMENT,
          assignmentStatus: ASSIGNMENT_STATUS.PENDING,
          isActive: true,
          deliveryAddressSnapshot: order.deliveryAddressSnapshot
        });
      } catch (error) {
        if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
        if (!(await Delivery.exists({ orderId: order._id }))) throw error;
      }
    }
  }
  if (order.paymentMethod === PAYMENT_METHOD.COD) {
    await CustomerCart.deleteOne({ customerId: order.customerId });
    await notifySafely(`order-created:${order._id}`, () => notifyOrderPlaced(order._id));
  }
  return serializeCustomerOrder(order);
}

export async function createOwnedCustomerOrder(customerId: string, body: unknown) {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  const input = body as Record<string, unknown>;
  const allowed = new Set(["addressId", "branchId", "type", "paymentMethod", "idempotencyKey", "deliveryLocation", "deliveryAddress", "couponCode", "scheduledFor", "confirmUpdatedPrices", "expectedSubtotalCents"]);
  const unsupported = Object.keys(input).filter((key) => !allowed.has(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  let selectedBranchId: string | undefined;
  if (input.branchId !== undefined && input.branchId !== null && input.branchId !== "") {
    if (typeof input.branchId !== "string" || !mongoose.Types.ObjectId.isValid(input.branchId)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Selected branch ID is invalid.", ["branchId"]);
    }
    selectedBranchId = input.branchId;
  }
  if (input.expectedSubtotalCents !== undefined && (typeof input.expectedSubtotalCents !== "number" || !Number.isSafeInteger(input.expectedSubtotalCents) || input.expectedSubtotalCents < 0)) {
    throw new RiderError(400, "VALIDATION_ERROR", "expectedSubtotalCents must be a valid integer amount.", ["expectedSubtotalCents"]);
  }
  let scheduledFor: Date | null = null;
  if (input.scheduledFor !== undefined && input.scheduledFor !== null && input.scheduledFor !== "") {
    if (typeof input.scheduledFor !== "string") {
      throw new RiderError(400, "VALIDATION_ERROR", "scheduledFor must be a valid ISO date string.", ["scheduledFor"]);
    }
    const parsed = new Date(input.scheduledFor);
    if (Number.isNaN(parsed.getTime())) {
      throw new RiderError(400, "VALIDATION_ERROR", "scheduledFor is not a valid date.", ["scheduledFor"]);
    }
    const now = Date.now();
    if (parsed.getTime() < now + 29 * 60_000) {
      throw new RiderError(400, "VALIDATION_ERROR", "Scheduled orders must be at least 30 minutes in the future.", ["scheduledFor"]);
    }
    if (parsed.getTime() > now + 7 * 24 * 60 * 60_000) {
      throw new RiderError(400, "VALIDATION_ERROR", "Scheduled orders can be booked up to 7 days in advance.", ["scheduledFor"]);
    }
    scheduledFor = parsed;
  }
  if (input.type !== "DELIVERY" && input.type !== "PICKUP") {
    throw new RiderError(400, "VALIDATION_ERROR", "Order type must be DELIVERY or PICKUP.", ["type"]);
  }
  const deliveryLocation = parseDeliveryLocation(input.deliveryLocation);
  if (deliveryLocation && input.type !== "DELIVERY") {
    throw new RiderError(400, "VALIDATION_ERROR", "deliveryLocation is available only for delivery orders.", ["deliveryLocation"]);
  }
  if (!validIdempotencyKey(input.idempotencyKey)) {
    throw new RiderError(400, "VALIDATION_ERROR", "A valid idempotency key is required.", ["idempotencyKey"]);
  }
  if (input.paymentMethod !== PAYMENT_METHOD.COD && input.paymentMethod !== PAYMENT_METHOD.STRIPE) {
    throw new RiderError(400, "VALIDATION_ERROR", "Payment method is invalid.", ["paymentMethod"]);
  }
  if (input.type === "PICKUP" && input.paymentMethod !== PAYMENT_METHOD.STRIPE) {
    throw new RiderError(400, "VALIDATION_ERROR", "Pickup orders require advance card payment.", ["paymentMethod"]);
  }
  if (input.paymentMethod === PAYMENT_METHOD.STRIPE &&
    (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_WEBHOOK_SECRET)) {
    throw new RiderError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Online payments are not configured.");
  }
  const existingOrder = await Order.findOne({ customerId, idempotencyKey: input.idempotencyKey }).select("+idempotencyKey +requestFingerprint");
  if (existingOrder) return retryExistingOrder(customerId, input, existingOrder);

  const cart = await CustomerCart.findOne({ customerId }).lean();
  if (!cart || cart.items.length < 1 || !cart.restaurantId) throw new RiderError(400, "VALIDATION_ERROR", "Your cart is empty.", ["cart"]);
  const restaurant = await Restaurant.findOne({ _id: cart.restaurantId, status: { $in: ["ACTIVE", "APPROVED"] } }).lean();
  if (!restaurant || restaurant.isAvailable === false) throw new RiderError(409, "INVALID_STATUS_TRANSITION", "The restaurant is unavailable.");
  if (cart.items.length > 100) throw new RiderError(400, "VALIDATION_ERROR", "Cart contains too many items.", ["cart"]);
  const distinctMenuItemIds = Array.from(new Set(cart.items.map((item) => item.menuItemId.toString())));
  const menuItems = await MenuItem.find({
    _id: { $in: distinctMenuItemIds },
    restaurantId: restaurant._id,
    isAvailable: true,
    isSuggested: { $ne: true },
    catalogPreviewEnabled: { $ne: true },
    approvalStatus: { $in: ["APPROVED", null] },
    priceStatus: { $in: ["VERIFIED", null] },
    priceApprovalStatus: { $in: ["APPROVED", null] }
  }).lean();
  if (menuItems.length !== distinctMenuItemIds.length) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "One or more cart items are unavailable. Update your cart before placing the order.");
  }
  const allGroupIds = Array.from(new Set([
    ...menuItems.flatMap((m) => (m.customizationGroupIds ?? []).map((id: unknown) => String(id))),
    ...cart.items.flatMap((entry: any) => (entry.selections ?? []).map((s: any) => String(s.groupId)))
  ])).filter((id) => mongoose.Types.ObjectId.isValid(id));
  const [rawGroups, paidPromoDiscountPercent] = await Promise.all([
    allGroupIds.length ? CustomizationGroup.find({ _id: { $in: allGroupIds }, restaurantId: restaurant._id }).lean() : Promise.resolve([]),
    getActiveRestaurantPromoDiscountPercent(restaurant._id.toString())
  ]);
  const groupsById = new Map(rawGroups.map((g) => [g._id.toString(), g]));
  const itemById = new Map(menuItems.map((item) => [item._id.toString(), item]));

  const totalQuantityByItem = new Map<string, number>();
  for (const entry of cart.items) {
    const key = entry.menuItemId.toString();
    totalQuantityByItem.set(key, (totalQuantityByItem.get(key) ?? 0) + entry.quantity);
  }
  for (const [key, qty] of totalQuantityByItem.entries()) {
    const menuItem = itemById.get(key);
    if (menuItem && menuItem.stockQuantity !== null && menuItem.stockQuantity !== undefined && menuItem.stockQuantity < qty) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", `Insufficient inventory for ${menuItem.name}.`);
    }
  }

  let subtotal = 0;
  let stalePriceDetected = false;
  const items = [];
  for (const entry of cart.items as any[]) {
    const menuItem = itemById.get(entry.menuItemId.toString());
    if (!menuItem || !Number.isSafeInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > 100 || !isValidCents(menuItem.price)) {
      throw new RiderError(409, "INVALID_STATUS_TRANSITION", "Cart item data is no longer valid.");
    }
    const resolved = await resolveAndValidateSelectionsForItem({
      menuItem,
      rawSelections: (entry.selections ?? []).map((s: any) => ({ groupId: String(s.groupId), optionId: String(s.optionId) })),
      specialInstructions: entry.specialInstructions ?? "",
      allowDefaultResolution: false,
      groupsById
    });
    const basePriceCents = menuItem.price;
    const unitTotalBeforeDiscountCents = basePriceCents + resolved.customizationTotalCents;
    if (!isValidCents(unitTotalBeforeDiscountCents)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Order amount exceeds the supported range.");
    }
    const effectiveDiscountPercent = Math.max(menuItem.discountPercent ?? 0, paidPromoDiscountPercent);
    const priceBreakdown = calculateDiscountedUnitPriceCents(unitTotalBeforeDiscountCents, effectiveDiscountPercent);
    if (typeof entry.quotedUnitPriceCents === "number" && entry.quotedUnitPriceCents !== priceBreakdown.discountedUnitPriceCents) {
      stalePriceDetected = true;
    }
    const lineTotal = priceBreakdown.discountedUnitPriceCents * entry.quantity;
    const itemDiscountCents = priceBreakdown.discountCents * entry.quantity;
    subtotal += lineTotal;
    if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(itemDiscountCents)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Order amount exceeds the supported range.");
    }
    items.push({
      lineId: entry.lineId,
      menuItemId: menuItem._id,
      itemName: menuItem.name,
      ...(menuItem.description ? { description: menuItem.description } : {}),
      ...(menuItem.category ? { category: menuItem.category } : {}),
      selectedOptions: resolved.selectedOrderOptions,
      basePriceCents,
      customizationTotalCents: resolved.customizationTotalCents,
      unitTotalBeforeDiscountCents,
      specialInstructions: resolved.specialInstructions,
      unitPrice: priceBreakdown.discountedUnitPriceCents,
      originalUnitPrice: unitTotalBeforeDiscountCents,
      itemDiscountCents,
      discountPercent: effectiveDiscountPercent,
      quantity: entry.quantity,
      lineTotal
    });
  }
  const subtotalMismatch = typeof input.expectedSubtotalCents === "number" && input.expectedSubtotalCents !== subtotal;
  if (((stalePriceDetected && input.confirmUpdatedPrices === false) || subtotalMismatch) && input.confirmUpdatedPrices !== true) {
    throw new RiderError(409, "INVALID_STATUS_TRANSITION", "One or more item prices changed since you added them to your cart. Review your updated cart totals before confirming.");
  }
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) throw new RiderError(400, "VALIDATION_ERROR", "Order subtotal is invalid.", ["items"]);
  const platformConfig = await getPlatformConfig();
  if (!platformConfig.orderingEnabled) {
    throw new RiderError(503, "INVALID_STATUS_TRANSITION", platformConfig.maintenanceMessage || "Ordering is temporarily paused for maintenance.");
  }
  const deliveryFee = input.type === "DELIVERY" ? platformConfig.deliveryFeeCents : 0;
  const platformFeeCents = Math.round(subtotal * platformConfig.platformFeePercent / 100);
  let discountCents = 0;
  let appliedCouponCode: string | null = null;
  let offerSnapshots: any[] = [];
  if (typeof input.couponCode === "string" && input.couponCode.trim()) {
    const validated = await validateCouponForOrder(
      input.couponCode,
      restaurant._id.toString(),
      subtotal,
      customerId,
      items.map((item) => ({
        lineId: item.lineId,
        menuItemId: item.menuItemId.toString(),
        category: item.category ?? null,
        unitPrice: item.unitPrice,
        quantity: item.quantity
      }))
    );
    discountCents = validated.discountCents;
    appliedCouponCode = validated.code;
    offerSnapshots = [{
      offerId: validated.couponId,
      offerTitle: validated.title ?? validated.code,
      discountType: validated.discountType,
      discountValue: validated.discountValue,
      restaurantId: restaurant._id,
      originalSubtotalCents: subtotal,
      discountCents,
      finalSubtotalCents: subtotal - discountCents,
      appliedAt: new Date(),
      items: validated.itemSnapshots.length > 0 ? validated.itemSnapshots : items.map((item) => ({
        menuItemId: item.menuItemId,
        originalUnitPriceCents: item.unitPrice,
        originalLineTotalCents: item.lineTotal,
        discountCents: 0,
        finalLineTotalCents: item.lineTotal
      }))
    }];
  } else {
    const automaticOffer = await calculateAutomaticOfferForCart(
      customerId,
      restaurant._id.toString(),
      items.map((item) => ({
        lineId: item.lineId,
        menuItemId: item.menuItemId.toString(),
        name: item.itemName,
        category: item.category ?? null,
        unitPrice: item.unitPrice,
        quantity: item.quantity
      }))
    );
    if (automaticOffer) {
      discountCents = automaticOffer.discountCents;
      appliedCouponCode = automaticOffer.code;
      offerSnapshots = [{
        offerId: automaticOffer.offerId,
        offerTitle: automaticOffer.offerTitle,
        discountType: automaticOffer.discountType,
        discountValue: automaticOffer.discountValue,
        restaurantId: restaurant._id,
        originalSubtotalCents: automaticOffer.originalSubtotalCents,
        discountCents: automaticOffer.discountCents,
        finalSubtotalCents: automaticOffer.finalSubtotalCents,
        appliedAt: automaticOffer.appliedAt,
        items: automaticOffer.items
      }];
    }
  }

  let addressId: mongoose.Types.ObjectId | undefined;
  let deliveryAddressSnapshot: Record<string, unknown> | undefined;
  let customerCoords: { latitude: number; longitude: number } | undefined = deliveryLocation;
  let eligibilityDistanceKm: number | null = null;
  let eligibilityRadiusKm: number | null = null;
  if (input.type === "DELIVERY") {
    const cleanField = (val: unknown, maxLen: number) =>
      typeof val === "string" ? val.trim().slice(0, maxLen) : "";
    const hasAddressId = typeof input.addressId === "string" && input.addressId.trim().length > 0;
    if (hasAddressId) {
      if (!mongoose.Types.ObjectId.isValid(String(input.addressId))) {
        throw new RiderError(400, "VALIDATION_ERROR", "A valid saved address ID is required.", ["addressId"]);
      }
      const address = await CustomerAddress.findOne({ _id: input.addressId, customerId });
      if (!address) throw new RiderError(404, "NOT_FOUND", "Saved address was not found.");
      addressId = address._id;
      const addrCoords = (address as any).location?.coordinates;
      if (!customerCoords && Array.isArray(addrCoords) && addrCoords.length === 2) {
        customerCoords = { longitude: Number(addrCoords[0]), latitude: Number(addrCoords[1]) };
      }
      deliveryAddressSnapshot = snapshot(address, customerCoords ?? null);
    } else {
      if (!customerCoords) {
        throw new RiderError(400, "VALIDATION_ERROR", "Confirmed delivery location coordinates are required.", ["deliveryLocation"]);
      }
      const addrBody =
        input.deliveryAddress && typeof input.deliveryAddress === "object" && !Array.isArray(input.deliveryAddress)
          ? (input.deliveryAddress as Record<string, unknown>)
          : {};
      const customerUser = await User.findById(customerId).select("name phone").lean();
      const recipientName = cleanField(addrBody.recipientName, 100) || cleanField(customerUser?.name, 100) || "Customer";
      const phone = cleanField(addrBody.phone, 25) || cleanField(customerUser?.phone, 25);
      if (recipientName.length < 2) {
        throw new RiderError(400, "VALIDATION_ERROR", "Recipient name must be at least 2 characters.", ["deliveryAddress.recipientName"]);
      }
      if (!phone || phone.length < 7) {
        throw new RiderError(400, "VALIDATION_ERROR", "A valid contact phone number is required for delivery.", ["deliveryAddress.phone"]);
      }
      const streetAddress =
        cleanField(addrBody.streetAddress, 240) ||
        cleanField(addrBody.displayAddress, 240) ||
        `${customerCoords.latitude.toFixed(5)}, ${customerCoords.longitude.toFixed(5)}`;
      const building = cleanField(addrBody.building, 80) || cleanField(addrBody.houseNumber, 80);
      deliveryAddressSnapshot = snapshot(
        {
          label: "CUSTOM",
          customLabel: "Live location",
          recipientName,
          phone,
          country: cleanField(addrBody.country, 80) || null,
          city: cleanField(addrBody.city, 80) || null,
          area: cleanField(addrBody.area, 100) || null,
          streetAddress,
          building: building || null,
          apartment: cleanField(addrBody.apartment, 80) || null,
          postalCode: cleanField(addrBody.postalCode, 40) || null,
          deliveryInstructions: cleanField(addrBody.deliveryInstructions, 300) || null
        },
        customerCoords
      );
    }

    const hasRestaurantOrBranchGeo =
      Boolean(fromGeoJsonPoint((restaurant as any).location)) ||
      (Array.isArray((restaurant as any).branches) &&
        (restaurant as any).branches.some((b: any) => b.isActive !== false && Boolean(fromGeoJsonPoint(b.location))));

    if (customerCoords && (hasRestaurantOrBranchGeo || selectedBranchId)) {
      const eligibility = resolveRestaurantDeliveryEligibility(restaurant, customerCoords, selectedBranchId);
      if (!eligibility.eligible) {
        throw new RiderError(
          409,
          "INVALID_STATUS_TRANSITION",
          eligibility.reason || "Your confirmed location is outside this restaurant's delivery radius."
        );
      }
      eligibilityDistanceKm = eligibility.distanceKm;
      eligibilityRadiusKm = eligibility.effectiveRadiusKm;
      if (!selectedBranchId && eligibility.matchedBranchId) {
        selectedBranchId = eligibility.matchedBranchId;
      }
    }
  } else if (input.addressId !== undefined) {
    throw new RiderError(400, "VALIDATION_ERROR", "Pickup orders do not accept a delivery address.", ["addressId"]);
  }

  const nearestBranch = selectNearestBranchForCustomer(restaurant, customerCoords, selectedBranchId);
  const couponReservation = appliedCouponCode && offerSnapshots[0]?.offerId
    ? await reserveCouponUsage(offerSnapshots[0].offerId, customerId, appliedCouponCode)
    : null;

  const decrementedStock: Array<[string, number]> = [];
  const rollbackStock = async () => {
    await Promise.all(decrementedStock.map(([menuItemId, totalQty]) =>
      MenuItem.updateOne({ _id: menuItemId, stockQuantity: { $type: "number" } as any }, { $inc: { stockQuantity: totalQty } })
    ));
  };

  for (const [menuItemId, totalQty] of totalQuantityByItem.entries()) {
    const stockItem = await MenuItem.findById(menuItemId).select("name stockQuantity").lean();
    if (typeof stockItem?.stockQuantity === "number") {
      const decResult = await MenuItem.updateOne(
        { _id: menuItemId, stockQuantity: { $type: "number", $gte: totalQty } as any },
        { $inc: { stockQuantity: -totalQty } }
      );
      if (decResult.modifiedCount !== 1) {
        await rollbackStock();
        throw new RiderError(409, "INVALID_STATUS_TRANSITION", `"${stockItem.name}" does not have enough stock left.`);
      }
      decrementedStock.push([menuItemId, totalQty]);
    }
  }

  let order;
  try {
    order = await Order.create({
      customerId,
      restaurantId: restaurant._id,
      ...(nearestBranch.branchId ? { branchId: nearestBranch.branchId } : {}),
      branchName: nearestBranch.branchName,
      branchAddress: nearestBranch.branchAddress,
      ...(nearestBranch.branchLocation ? { branchLocation: nearestBranch.branchLocation } : {}),
      type: input.type,
      ...(scheduledFor ? { scheduledFor } : {}),
      items: items.map(({ lineId: _lineId, ...rest }) => rest),
      subtotal,
      deliveryFee,
      platformFeeCents,
      discountCents,
      offerSnapshots,
      ...(appliedCouponCode ? { couponCode: appliedCouponCode } : {}),
      paymentMethod: input.paymentMethod,
      paymentStatus: input.paymentMethod === PAYMENT_METHOD.COD ? PAYMENT_STATUS.UNPAID : PAYMENT_STATUS.PENDING,
      idempotencyKey: input.idempotencyKey,
      requestFingerprint: requestFingerprint(input, cart),
      ...(addressId ? { deliveryAddressId: addressId } : {}),
      ...(deliveryAddressSnapshot ? { deliveryAddressSnapshot } : {}),
      ...(eligibilityDistanceKm !== null ? { deliveryDistanceKm: eligibilityDistanceKm } : {}),
      ...(eligibilityRadiusKm !== null ? { deliveryRadiusKm: eligibilityRadiusKm } : {})
    });
  } catch (error) {
    await rollbackStock();
    if (couponReservation) await releaseCouponUsageReservation(couponReservation);
    if (!(typeof error === "object" && error !== null && "code" in error && error.code === 11000)) throw error;
    const retryOrder = await Order.findOne({ customerId, idempotencyKey: input.idempotencyKey }).select("+idempotencyKey +requestFingerprint");
    if (!retryOrder) throw error;
    return retryExistingOrder(customerId, input, retryOrder);
  }
  return completeCreatedOrder(order, customerCoords);
}

export async function getOwnedCustomerOrder(customerId: string, orderId: string) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new RiderError(400, "VALIDATION_ERROR", "Order ID is invalid.", ["orderId"]);
  const order = await Order.findOne({ _id: orderId, customerId }).lean();
  if (!order) throw new RiderError(404, "NOT_FOUND", "Order was not found.");
  const restaurant = await Restaurant.findById(order.restaurantId).select("name logo.documentId logo.mimeType").lean();
  return {
    ...serializeCustomerOrder(order),
    restaurant: restaurant ? {
      id: restaurant._id.toString(),
      name: restaurant.name,
      imageUrl: restaurant.logo?.documentId && restaurant.logo.mimeType?.startsWith("image/")
        ? `/api/restaurants/${restaurant._id}/images/logo`
        : null
    } : null
  };
}

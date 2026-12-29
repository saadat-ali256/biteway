import mongoose from "mongoose";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { Review } from "../models/Review";
import { User } from "../models/User";
import { RiderError } from "../utils/riderErrors";
import { deleteMenuImage, storeMenuImage, type MenuImageInput } from "../utils/menuImageStorage";
import { isValidCents } from "../utils/money";
import { createCommunityPost, uploadCommunityPostImage } from "./communityPostService";
import { createNotification } from "./notificationService";
import { getPublicProductDealMap } from "./couponService";
import { getActiveRestaurantPromoDiscountPercent } from "./promotionalDealService";
import { CustomizationGroup } from "../models/CustomizationGroup";
import {
  effectiveDeliveryRadiusKm,
  parseOptionalQueryCoordinates,
  resolveRestaurantDeliveryEligibility,
  type EligibilityMatch,
  type LatLng
} from "../utils/geospatial";
import { findEligibleRestaurantsNearPoint, serializeRestaurantLocationMeta } from "./restaurantGeoService";
import {
  computeProductCustomizationSummary,
  loadPublicCustomizationGroupsByMenuItems
} from "./productCustomizationService";

const PUBLIC_STATUS = { $in: ["APPROVED", "ACTIVE"] as const };

function publicImageUrl(restaurantId: unknown, imageId?: string) {
  return imageId ? `/api/restaurants/${String(restaurantId)}/menu-images/${imageId}` : null;
}

export function publicMenuItemImageUrl(restaurantId: unknown, item: {
  image?: { imageId?: string } | null;
  isSuggested?: boolean;
  imageSourceType?: string;
  imageSourceUrl?: string | null;
  imageLicense?: string | null;
}) {
  if (item.isSuggested && (
    item.imageSourceType !== "LICENSED" ||
    !item.imageSourceUrl ||
    !item.imageLicense
  )) return null;
  return item.image?.imageId ? publicImageUrl(restaurantId, item.image.imageId) : null;
}

function restaurantData(restaurant: any, eligibility?: EligibilityMatch | null) {
  const isCatalogPreview = restaurant.status === "PENDING" && restaurant.catalogPreviewEnabled === true;
  const geoMeta = serializeRestaurantLocationMeta(restaurant, eligibility);
  return {
    id: restaurant._id.toString(),
    name: restaurant.name,
    description: restaurant.description ?? null,
    address: restaurant.address,
    cuisineCategory: restaurant.cuisineCategory ?? null,
    operatingHours: restaurant.operatingHours ?? null,
    operatingSchedule: restaurant.operatingSchedule ?? null,
    status: restaurant.status,
    isAvailable: restaurant.status === "PENDING" ? false : restaurant.isAvailable !== false,
    catalogPreview: isCatalogPreview,
    previewLabel: isCatalogPreview
      ? "Catalog Preview — Restaurant Participation Not Confirmed"
      : null,
    ...geoMeta,
    deliveryArea: restaurant.deliveryArea ?? "",
    defaultPrepMinutes: restaurant.defaultPrepMinutes ?? 25,
    logoUrl: restaurant.logo?.documentId && restaurant.logo.mimeType.startsWith("image/") ? `/api/restaurants/${restaurant._id}/images/logo?v=${encodeURIComponent(restaurant.logo.documentId)}` : null,
    coverImageUrl: restaurant.coverImage?.documentId && restaurant.coverImage.mimeType.startsWith("image/") ? `/api/restaurants/${restaurant._id}/images/cover?v=${encodeURIComponent(restaurant.coverImage.documentId)}` : null,
    previewImageUrl: isCatalogPreview &&
      restaurant.catalogPreviewImageSourceType === "LICENSED_STOCK" &&
      restaurant.catalogPreviewImage?.documentId &&
      restaurant.catalogPreviewImage.mimeType.startsWith("image/")
      ? `/api/restaurants/${restaurant._id}/images/preview?v=${encodeURIComponent(restaurant.catalogPreviewImage.documentId)}`
      : null,
    previewImageSourceType: isCatalogPreview && restaurant.catalogPreviewImageSourceType === "LICENSED_STOCK"
      ? "LICENSED_STOCK"
      : "UNAVAILABLE",
    previewImageSourceUrl: isCatalogPreview ? restaurant.catalogPreviewImageSourceUrl ?? null : null,
    previewImageLicense: isCatalogPreview ? restaurant.catalogPreviewImageLicense ?? null : null,
    galleryImages: (restaurant.galleryImages ?? []).map((img: any) => ({
      documentId: img.documentId,
      originalName: img.originalName,
      url: `/api/restaurants/${restaurant._id}/gallery/${encodeURIComponent(img.documentId)}`
    }))
  };
}

function isPublicOrderableMenuItem(item: any, catalogPreview: boolean): boolean {
  return !catalogPreview &&
    item.isAvailable !== false &&
    item.isSuggested !== true &&
    (item.approvalStatus == null || item.approvalStatus === "APPROVED") &&
    (item.priceStatus == null || item.priceStatus === "VERIFIED") &&
    (item.priceApprovalStatus == null || item.priceApprovalStatus === "APPROVED");
}

export async function getPublicRestaurant(restaurantId: string, customerPoint?: LatLng | null) {
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) throw new RiderError(400, "VALIDATION_ERROR", "Restaurant ID is invalid.", ["restaurantId"]);
  const restaurant = await Restaurant.findOne({
    _id: restaurantId,
    $or: [
      { status: PUBLIC_STATUS },
      { status: "PENDING", catalogPreviewEnabled: true }
    ]
  }).lean();
  if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Restaurant was not found or is unavailable.");
  const eligibility = customerPoint ? resolveRestaurantDeliveryEligibility(restaurant, customerPoint) : null;
  return restaurantData(restaurant, eligibility);
}

export async function getPublicRestaurantMenu(restaurantId: string, customerPoint?: LatLng | null) {
  const restaurant = await getPublicRestaurant(restaurantId, customerPoint);
  const itemFilter: Record<string, unknown> = { restaurantId };
  if (restaurant.catalogPreview) {
    itemFilter.isSuggested = true;
    itemFilter.catalogPreviewEnabled = true;
  } else {
    itemFilter.isSuggested = { $ne: true };
    itemFilter.catalogPreviewEnabled = { $ne: true };
    itemFilter.approvalStatus = { $in: ["APPROVED", null] };
  }
  const items = await MenuItem.find(itemFilter)
    .select("_id restaurantId name description category price estimatedPriceCents priceStatus isAvailable stockQuantity ingredients allergens cuisineTags dietaryTags spiceLevel isDeal discountPercent addons customizationGroupIds image.imageId isSuggested isEstimated sourceType approvalStatus priceApprovalStatus imageSourceType imageSourceUrl imageLicense imageAltText")
    .sort({ category: 1, name: 1, _id: 1 })
    .lean();
  const itemObjectIds = items.map((item) => item._id);
  const [activeDeals, paidPromoDiscountPercent, customGroupsMap, orderCountsAgg, itemRatingsAgg] = await Promise.all([
    getPublicProductDealMap(items.map((item) => ({
      id: item._id.toString(),
      restaurantId,
      category: item.category ?? null,
      price: item.price
    }))),
    restaurant.catalogPreview ? Promise.resolve(0) : getActiveRestaurantPromoDiscountPercent(restaurantId),
    restaurant.catalogPreview ? Promise.resolve(new Map()) : loadPublicCustomizationGroupsByMenuItems(items),
    !restaurant.catalogPreview && itemObjectIds.length
      ? Order.aggregate<{ _id: unknown; qty: number }>([
          { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), status: { $in: ["DELIVERED", "COMPLETED", "ACCEPTED", "PREPARING", "READY"] } } },
          { $unwind: "$items" },
          { $match: { "items.menuItemId": { $in: itemObjectIds } } },
          { $group: { _id: "$items.menuItemId", qty: { $sum: "$items.quantity" } } }
        ])
      : Promise.resolve([]),
    !restaurant.catalogPreview && itemObjectIds.length
      ? Review.aggregate<{ _id: unknown; avgRating: number; count: number }>([
          { $match: { menuItemId: { $in: itemObjectIds }, status: "VISIBLE" } },
          { $group: { _id: "$menuItemId", avgRating: { $avg: "$rating" }, count: { $sum: 1 } } }
        ])
      : Promise.resolve([])
  ]);
  const orderCountByItem = new Map(orderCountsAgg.map((row) => [String(row._id), row.qty]));
  const ratingByItem = new Map(itemRatingsAgg.map((row) => [String(row._id), { averageRating: Math.round(row.avgRating * 10) / 10, reviewCount: row.count }]));
  return {
    restaurant,
    items: items.map((item) => {
      const basePrice = item.isSuggested && item.estimatedPriceCents != null ? item.estimatedPriceCents : item.price;
      const customizationGroups = customGroupsMap.get(item._id.toString()) ?? [];
      const customSummary = computeProductCustomizationSummary(basePrice, customizationGroups);
      const orderCount = orderCountByItem.get(item._id.toString()) ?? 0;
      const rating = ratingByItem.get(item._id.toString()) ?? null;
      return {
        id: item._id.toString(),
        name: item.name,
        description: item.description ?? null,
        category: item.category ?? null,
        price: basePrice,
        estimatedPriceCents: item.estimatedPriceCents ?? null,
        priceStatus: item.priceStatus ?? "MISSING",
        isSuggested: item.isSuggested === true,
        isEstimated: item.isEstimated === true,
        sourceType: item.sourceType ?? "UNVERIFIED",
        approvalStatus: item.approvalStatus ?? "PENDING",
        imageSourceType: item.imageSourceType ?? "UNAVAILABLE",
        imageSourceUrl: item.imageSourceUrl ?? null,
        imageLicense: item.imageLicense ?? null,
        imageAltText: item.imageAltText ?? null,
        previewLabel: item.isSuggested ? "AI-Suggested Menu — Not Confirmed by Restaurant" : null,
        isAvailable: isPublicOrderableMenuItem(item, restaurant.catalogPreview),
        stockQuantity: item.stockQuantity ?? null,
        ingredients: item.ingredients ?? [],
        allergens: item.allergens ?? [],
        cuisineTags: item.cuisineTags ?? [],
        dietaryTags: item.dietaryTags ?? [],
        spiceLevel: item.spiceLevel ?? "NONE",
        isDeal: item.isDeal === true,
        discountPercent: Math.max(item.discountPercent ?? 0, paidPromoDiscountPercent),
        activeDeal: activeDeals.get(`${restaurantId}:${item._id.toString()}`) ?? null,
        addons: (item.addons ?? []).map((a: any) => ({ name: a.name, priceCents: a.priceCents })),
        customizationGroups,
        isCustomizable: customSummary.isCustomizable,
        startingPriceCents: customSummary.startingPriceCents,
        hasVariableVariantPricing: customSummary.hasVariableVariantPricing,
        orderCount,
        isBestseller: orderCount >= 3,
        rating,
        imageUrl: publicMenuItemImageUrl(restaurantId, item),
        selectedOptions: []
      };
    })
  };
}

export async function searchPublicMenuItems(query: Record<string, unknown>) {
  const search = typeof query.search === "string" ? query.search.trim().slice(0, 100) : "";
  const category = typeof query.category === "string" ? query.category.trim().slice(0, 60) : "";
  const sort = typeof query.sort === "string" ? query.sort : "popular";
  const page = Math.max(1, Math.min(1000, Number(query.page ?? 1) || 1));
  const limit = Math.max(1, Math.min(48, Number(query.limit ?? 24) || 24));
  const coords = parseOptionalQueryCoordinates({
    latitude: query.latitude,
    longitude: query.longitude
  });

  const baseRestaurantFilter = {
    $or: [
      { status: PUBLIC_STATUS, isAvailable: { $ne: false } },
      { status: "PENDING", catalogPreviewEnabled: true }
    ]
  };

  let restaurants: any[] = [];
  const eligibilityMap = new Map<string, EligibilityMatch>();
  if (coords) {
    const matches = await findEligibleRestaurantsNearPoint(coords, baseRestaurantFilter);
    restaurants = matches.map((entry) => {
      eligibilityMap.set(entry.restaurant._id.toString(), entry.eligibility);
      return entry.restaurant;
    });
  } else {
    restaurants = await Restaurant.find(baseRestaurantFilter as any)
      .select("_id name address cuisineCategory isAvailable catalogPreviewEnabled status deliveryCoverageKm location branches logo coverImage")
      .lean();
  }
  const restaurantMap = new Map(restaurants.map((r) => [r._id.toString(), r]));
  const restaurantIds = restaurants.map((r) => r._id);

  if (coords && restaurantIds.length === 0) {
    return {
      items: [],
      categories: [],
      pagination: { page, limit, total: 0, totalPages: 1 }
    };
  }

  const previewRestaurantIds = restaurants.filter((restaurant) => restaurant.status === "PENDING" && restaurant.catalogPreviewEnabled === true).map((restaurant) => restaurant._id);
  const activeRestaurantIds = restaurants.filter((restaurant) => restaurant.status !== "PENDING").map((restaurant) => restaurant._id);
  const filter: Record<string, unknown> = {
    $or: [
      { restaurantId: { $in: previewRestaurantIds }, isSuggested: true, catalogPreviewEnabled: true },
      { restaurantId: { $in: activeRestaurantIds }, isAvailable: true, isSuggested: { $ne: true } }
    ]
  };
  if (category) {
    filter.category = new RegExp(`^${category.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
  }
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matchingRestaurants = restaurants
      .filter((r) => r.name.toLowerCase().includes(search.toLowerCase()))
      .map((r) => r._id);
    filter.$and = [{
      $or: [
        { name: { $regex: escaped, $options: "i" } },
        { description: { $regex: escaped, $options: "i" } },
        ...(matchingRestaurants.length ? [{ restaurantId: { $in: matchingRestaurants } }] : [])
      ]
    }];
  }

  const sortSpec: Record<string, 1 | -1> = sort === "name"
    ? { name: 1, _id: 1 }
    : sort === "price-low"
      ? { price: 1, _id: 1 }
      : sort === "price-high"
        ? { price: -1, _id: 1 }
        : { createdAt: -1, _id: 1 };

  const [items, total, categories] = await Promise.all([
    MenuItem.find(filter)
      .select("_id restaurantId name description category price estimatedPriceCents priceStatus isAvailable stockQuantity customizationGroupIds addons discountPercent isDeal image.imageId isSuggested isEstimated sourceType approvalStatus imageSourceType imageSourceUrl imageLicense imageAltText")
      .sort(sortSpec)
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    MenuItem.countDocuments(filter),
    MenuItem.distinct("category", filter)
  ]);
  const [activeDeals, customGroupsMap] = await Promise.all([
    getPublicProductDealMap(items.map((item) => ({
      id: item._id.toString(),
      restaurantId: item.restaurantId.toString(),
      category: item.category ?? null,
      price: item.price
    }))),
    loadPublicCustomizationGroupsByMenuItems(items.filter((item) => !item.isSuggested))
  ]);

  return {
    items: items
      .filter((item) => restaurantMap.has(item.restaurantId.toString()))
      .map((item) => {
        const restaurant = restaurantMap.get(item.restaurantId.toString())!;
        const basePrice = item.isSuggested && item.estimatedPriceCents != null ? item.estimatedPriceCents : item.price;
        const customizationGroups = customGroupsMap.get(item._id.toString()) ?? [];
        const customSummary = computeProductCustomizationSummary(basePrice, customizationGroups);
        return {
          restaurant: restaurantData(restaurant, eligibilityMap.get(restaurant._id.toString()) ?? null),
          item: {
            id: item._id.toString(),
            name: item.name,
            description: item.description ?? null,
            category: item.category ?? null,
            price: basePrice,
            estimatedPriceCents: item.estimatedPriceCents ?? null,
            priceStatus: item.priceStatus ?? "MISSING",
            isSuggested: item.isSuggested === true,
            isEstimated: item.isEstimated === true,
            sourceType: item.sourceType ?? "UNVERIFIED",
            imageSourceType: item.imageSourceType ?? "UNAVAILABLE",
            imageSourceUrl: item.imageSourceUrl ?? null,
            imageLicense: item.imageLicense ?? null,
            imageAltText: item.imageAltText ?? null,
            approvalStatus: item.approvalStatus ?? "PENDING",
            previewLabel: item.isSuggested ? "AI-Suggested Menu — Not Confirmed by Restaurant" : null,
            isAvailable: isPublicOrderableMenuItem(item, false),
            stockQuantity: item.stockQuantity ?? null,
            isDeal: item.isDeal === true,
            discountPercent: item.discountPercent ?? 0,
            addons: (item.addons ?? []).map((a: any) => ({ name: a.name, priceCents: a.priceCents })),
            customizationGroups,
            isCustomizable: customSummary.isCustomizable,
            startingPriceCents: customSummary.startingPriceCents,
            hasVariableVariantPricing: customSummary.hasVariableVariantPricing,
            activeDeal: activeDeals.get(`${item.restaurantId.toString()}:${item._id.toString()}`) ?? null,
            imageUrl: publicMenuItemImageUrl(item.restaurantId, item),
            selectedOptions: []
          }
        };
      }),
    categories: uniqueMenuCategories(categories),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit))
    }
  };
}

async function ownedApprovedRestaurant(ownerId: string) {
  const user = await User.findById(ownerId).select("role status emailVerified").lean();
  if (!user || !["RESTAURANT_OWNER", "RESTAURANT"].includes(user.role) || user.status !== "ACTIVE" || !user.emailVerified) {
    throw new RiderError(403, "FORBIDDEN", "An active, verified restaurant owner account is required.");
  }
  const restaurant = await Restaurant.findOne({ ownerId, status: PUBLIC_STATUS });
  if (!restaurant) throw new RiderError(403, "FORBIDDEN", "Only an approved restaurant can manage its menu or orders.");
  return restaurant;
}

function normalizeStringTags(raw: unknown, field: string, maxItems = 20): string[] {
  if (!Array.isArray(raw)) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be an array of strings.`, [field]);
  }
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") {
      throw new RiderError(400, "VALIDATION_ERROR", `Each entry in ${field} must be text.`, [field]);
    }
    const clean = entry.trim().slice(0, 60);
    if (clean) seen.add(clean);
    if (seen.size >= maxItems) break;
  }
  return Array.from(seen);
}

function parseAddons(raw: unknown): Array<{ name: string; priceCents: number }> {
  if (!Array.isArray(raw) || raw.length > 25) {
    throw new RiderError(400, "VALIDATION_ERROR", "addons must be an array of up to 25 add-on options.", ["addons"]);
  }
  return raw.map((entry) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Each add-on must be an object.", ["addons"]);
    }
    const row = entry as Record<string, unknown>;
    const name = typeof row.name === "string" ? row.name.trim().slice(0, 80) : "";
    const priceCents = Number(row.priceCents);
    if (!name || !isValidCents(priceCents)) {
      throw new RiderError(400, "VALIDATION_ERROR", "Each add-on requires a valid name and non-negative priceCents.", ["addons"]);
    }
    return { name, priceCents };
  });
}

function parseMenuInput(input: unknown, partial: boolean) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  const body = input as Record<string, unknown>;
  const allowed = new Set([
    "name", "description", "category", "price", "isAvailable", "stockQuantity", "lowStockThreshold",
    "ingredients", "allergens", "cuisineTags", "dietaryTags", "spiceLevel", "isDeal", "discountPercent", "addons",
    "customizationGroupIds", "image", "removeImage"
  ]);
  const unsupported = Object.keys(body).filter((key) => !allowed.has(key));
  if (unsupported.length) throw new RiderError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  if ("ingredients" in body) body.ingredients = normalizeStringTags(body.ingredients, "ingredients");
  if ("allergens" in body) body.allergens = normalizeStringTags(body.allergens, "allergens");
  if ("cuisineTags" in body) body.cuisineTags = normalizeStringTags(body.cuisineTags, "cuisineTags");
  if ("dietaryTags" in body) body.dietaryTags = normalizeStringTags(body.dietaryTags, "dietaryTags");
  if ("spiceLevel" in body) {
    if (typeof body.spiceLevel !== "string" || !["NONE", "MILD", "MEDIUM", "HOT"].includes(body.spiceLevel)) {
      throw new RiderError(400, "VALIDATION_ERROR", "spiceLevel must be NONE, MILD, MEDIUM, or HOT.", ["spiceLevel"]);
    }
  }
  if ("discountPercent" in body) {
    if (typeof body.discountPercent !== "number" || !Number.isSafeInteger(body.discountPercent) || body.discountPercent < 0 || body.discountPercent > 90) {
      throw new RiderError(400, "VALIDATION_ERROR", "discountPercent must be an integer between 0 and 90.", ["discountPercent"]);
    }
  }
  if ("addons" in body) body.addons = parseAddons(body.addons);
  if ("customizationGroupIds" in body) {
    if (!Array.isArray(body.customizationGroupIds) || body.customizationGroupIds.length > 50) {
      throw new RiderError(400, "VALIDATION_ERROR", "customizationGroupIds must be an array of up to 50 IDs.", ["customizationGroupIds"]);
    }
    const cleanIds = Array.from(new Set(
      body.customizationGroupIds.map((gid) => {
        if (typeof gid !== "string" || !mongoose.Types.ObjectId.isValid(gid)) {
          throw new RiderError(400, "VALIDATION_ERROR", "customizationGroupIds contains an invalid ID.", ["customizationGroupIds"]);
        }
        return gid;
      })
    ));
    body.customizationGroupIds = cleanIds;
  }
  if ("stockQuantity" in body && body.stockQuantity !== null) {
    if (typeof body.stockQuantity !== "number" || !Number.isSafeInteger(body.stockQuantity) || body.stockQuantity < 0) {
      throw new RiderError(400, "VALIDATION_ERROR", "Stock quantity must be null or a non-negative whole number.", ["stockQuantity"]);
    }
  }
  if ("lowStockThreshold" in body) {
    if (typeof body.lowStockThreshold !== "number" || !Number.isSafeInteger(body.lowStockThreshold) || body.lowStockThreshold < 0) {
      throw new RiderError(400, "VALIDATION_ERROR", "Low stock threshold must be a non-negative whole number.", ["lowStockThreshold"]);
    }
  }
  if (!partial || "name" in body) {
    if (typeof body.name !== "string" || body.name.trim().length < 2 || body.name.trim().length > 120) {
      throw new RiderError(400, "VALIDATION_ERROR", "Item name must be between 2 and 120 characters.", ["name"]);
    }
  }
  if ("description" in body && (typeof body.description !== "string" || body.description.length > 1000)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Description must not exceed 1000 characters.", ["description"]);
  }
  if ("category" in body && (typeof body.category !== "string" || body.category.trim().length > 60)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Category must not exceed 60 characters.", ["category"]);
  }
  if (!partial || "price" in body) {
    if (!isValidCents(body.price)) throw new RiderError(400, "VALIDATION_ERROR", "Price must be a non-negative integer number of USD cents.", ["price"]);
  }
  if ("isAvailable" in body && typeof body.isAvailable !== "boolean") {
    throw new RiderError(400, "VALIDATION_ERROR", "Availability must be a boolean.", ["isAvailable"]);
  }
  if ("isDeal" in body && typeof body.isDeal !== "boolean") {
    throw new RiderError(400, "VALIDATION_ERROR", "isDeal must be a boolean.", ["isDeal"]);
  }
  if ("removeImage" in body && typeof body.removeImage !== "boolean") {
    throw new RiderError(400, "VALIDATION_ERROR", "removeImage must be a boolean.", ["removeImage"]);
  }
  if ((!partial && "removeImage" in body) || (body.removeImage === true && "image" in body)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Image removal cannot be combined with this request.", ["image"]);
  }
  let image: MenuImageInput | undefined;
  if ("image" in body) {
    if (typeof body.image !== "object" || body.image === null || Array.isArray(body.image)) throw new RiderError(400, "VALIDATION_ERROR", "Image information is invalid.", ["image"]);
    const file = body.image as Record<string, unknown>;
    if (Object.keys(file).some((key) => !["fileName", "mimeType", "base64"].includes(key)) ||
        typeof file.fileName !== "string" || file.fileName.trim().length === 0 || file.fileName.length > 500 ||
        typeof file.mimeType !== "string" || typeof file.base64 !== "string" || file.base64.length > 21_000_000) {
      throw new RiderError(400, "VALIDATION_ERROR", "Image information is invalid or too large.", ["image"]);
    }
    const cleanBase64 = file.base64.includes(",") ? file.base64.slice(file.base64.indexOf(",") + 1) : file.base64;
    const rawMime = file.mimeType.trim().toLowerCase();
    const inferredMime = rawMime || (
      file.fileName.toLowerCase().endsWith(".png")
        ? "image/png"
        : file.fileName.toLowerCase().endsWith(".webp")
          ? "image/webp"
          : "image/jpeg"
    );
    image = { fileName: file.fileName.slice(-180), mimeType: inferredMime, base64: cleanBase64 };
  }
  return { body, image };
}

function ownerMenuItem(item: any) {
  return {
    id: item._id.toString(),
    name: item.name,
    description: item.description ?? "",
    category: item.category ?? "",
    price: item.price,
    isAvailable: item.isAvailable,
    stockQuantity: item.stockQuantity ?? null,
    lowStockThreshold: item.lowStockThreshold ?? 5,
    ingredients: item.ingredients ?? [],
    allergens: item.allergens ?? [],
    cuisineTags: item.cuisineTags ?? [],
    dietaryTags: item.dietaryTags ?? [],
    spiceLevel: item.spiceLevel ?? "NONE",
    isDeal: item.isDeal === true,
    discountPercent: item.discountPercent ?? 0,
    addons: (item.addons ?? []).map((a: any) => ({ name: a.name, priceCents: a.priceCents })),
    customizationGroupIds: (item.customizationGroupIds ?? []).map((id: unknown) => String(id)),
    imageUrl: item.image?.imageId ? publicImageUrl(item.restaurantId, item.image.imageId) : null,
    updatedAt: item.updatedAt
  };
}

function uniqueMenuCategories(values: unknown[]) {
  const categories = new Map<string, string>();
  for (const value of values) {
    if (typeof value !== "string") continue;
    const category = value.trim();
    if (!category) continue;
    const key = category.toLowerCase();
    if (!categories.has(key)) categories.set(key, category);
  }
  return Array.from(categories.values()).sort((left, right) => left.localeCompare(right));
}

function parseMenuCategory(input: unknown) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  if (Object.keys(body).some((key) => key !== "category") ||
      typeof body.category !== "string" ||
      body.category.trim().length < 1 ||
      body.category.trim().length > 60) {
    throw new RiderError(400, "VALIDATION_ERROR", "Category must be between 1 and 60 characters.", ["category"]);
  }
  return body.category.trim();
}

async function restaurantById(restaurantId: string) {
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Restaurant ID is invalid.", ["restaurantId"]);
  }
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Restaurant was not found.");
  return restaurant;
}

async function listRestaurantMenu(restaurant: any) {
  const items = await MenuItem.find({ restaurantId: restaurant._id }).select("+image.storagePath").sort({ category: 1, name: 1 }).lean();
  const categories = uniqueMenuCategories([
    ...(restaurant.menuCategories ?? []),
    ...items.map((item) => item.category)
  ]);
  return { restaurant: restaurantData(restaurant), items: items.map(ownerMenuItem), categories };
}

export async function listOwnedMenu(ownerId: string) {
  return listRestaurantMenu(await ownedApprovedRestaurant(ownerId));
}

export async function listAdminRestaurantMenu(restaurantId: string) {
  return listRestaurantMenu(await restaurantById(restaurantId));
}

async function createRestaurantMenuCategory(restaurant: any, input: unknown, ownerId?: string) {
  const category = parseMenuCategory(input);
  const itemCategories = await MenuItem.distinct("category", { restaurantId: restaurant._id });
  const currentCategories = uniqueMenuCategories([...(restaurant.menuCategories ?? []), ...itemCategories]);
  if (currentCategories.some((current) => current.toLowerCase() === category.toLowerCase())) {
    return { categories: currentCategories, created: false };
  }

  const updated = await Restaurant.findOneAndUpdate(
    ownerId ? { _id: restaurant._id, ownerId } : { _id: restaurant._id },
    { $addToSet: { menuCategories: category } },
    { new: true, runValidators: true }
  ).lean();
  if (!updated) throw new RiderError(404, "NOT_FOUND", "Restaurant was not found.");
  return {
    categories: uniqueMenuCategories([...(updated.menuCategories ?? []), ...itemCategories]),
    created: true
  };
}

export async function createOwnedMenuCategory(ownerId: string, input: unknown) {
  return createRestaurantMenuCategory(await ownedApprovedRestaurant(ownerId), input, ownerId);
}

export async function createAdminRestaurantMenuCategory(restaurantId: string, input: unknown) {
  return createRestaurantMenuCategory(await restaurantById(restaurantId), input);
}

async function createRestaurantMenuItem(restaurant: any, input: unknown) {
  const { body, image } = parseMenuInput(input, false);
  const groupIds = (body.customizationGroupIds as string[] | undefined) ?? [];
  if (groupIds.length) {
    const validCount = await CustomizationGroup.countDocuments({ _id: { $in: groupIds }, restaurantId: restaurant._id });
    if (validCount !== groupIds.length) {
      throw new RiderError(403, "FORBIDDEN", "All customization groups must belong to this restaurant.");
    }
  }
  const storedImage = image ? await storeMenuImage(image) : undefined;
  const isApprovedRestaurant = restaurant.status === "APPROVED" || restaurant.status === "ACTIVE";
  const item = await MenuItem.create({
    restaurantId: restaurant._id,
    name: (body.name as string).trim(),
    ...(body.description !== undefined ? { description: (body.description as string).trim() } : {}),
    ...(body.category !== undefined ? { category: (body.category as string).trim() } : {}),
    price: body.price as number,
    isAvailable: (body.isAvailable ?? true) as boolean,
    isSuggested: false,
    catalogPreviewEnabled: false,
    sourceType: "OFFICIAL",
    verificationStatus: isApprovedRestaurant ? "VERIFIED" : "PENDING",
    approvalStatus: isApprovedRestaurant ? "APPROVED" : "PENDING",
    priceStatus: "VERIFIED",
    priceApprovalStatus: isApprovedRestaurant ? "APPROVED" : "PENDING",
    ...(body.stockQuantity !== undefined ? { stockQuantity: body.stockQuantity as number } : {}),
    ...(body.lowStockThreshold !== undefined ? { lowStockThreshold: body.lowStockThreshold as number } : {}),
    ...(body.ingredients !== undefined ? { ingredients: body.ingredients as string[] } : {}),
    ...(body.allergens !== undefined ? { allergens: body.allergens as string[] } : {}),
    ...(body.cuisineTags !== undefined ? { cuisineTags: body.cuisineTags as string[] } : {}),
    ...(body.dietaryTags !== undefined ? { dietaryTags: body.dietaryTags as string[] } : {}),
    ...(body.spiceLevel !== undefined ? { spiceLevel: body.spiceLevel as "NONE" | "MILD" | "MEDIUM" | "HOT" } : {}),
    ...(body.isDeal !== undefined ? { isDeal: body.isDeal as boolean } : {}),
    ...(body.discountPercent !== undefined ? { discountPercent: body.discountPercent as number } : {}),
    ...(body.addons !== undefined ? { addons: body.addons as Array<{ name: string; priceCents: number }> } : {}),
    ...(body.customizationGroupIds !== undefined ? { customizationGroupIds: groupIds } : {}),
    ...(storedImage ? { image: storedImage } : {})
  });
  const savedCategory = typeof body.category === "string" ? body.category.trim() : "";
  if (savedCategory && !(restaurant.menuCategories ?? []).some((c: string) => c.toLowerCase() === savedCategory.toLowerCase())) {
    await Restaurant.updateOne({ _id: restaurant._id }, { $addToSet: { menuCategories: savedCategory } });
  }

  if (restaurant.ownerId && !restaurant.catalogPreviewEnabled) {
    const ownerUserId = restaurant.ownerId.toString();
    const priceLabel = `$${(Number(item.price ?? 0) / 100).toFixed(2)}`;
    const restaurantIdStr = restaurant._id.toString();

    void (async () => {
      let imageIds: string[] = [];
      if (image) {
        const uploaded = await uploadCommunityPostImage(ownerUserId, {
          buffer: Buffer.from(image.base64, "base64"),
          mimetype: image.mimeType,
          originalname: image.fileName
        }).catch(() => null);
        if (uploaded?.imageId) imageIds = [uploaded.imageId];
      }

      const categoryTag = item.category ? item.category.replace(/[^a-zA-Z0-9_]/g, "").toLowerCase() : "";
      const hashtags = ["newmenu", ...(categoryTag ? [categoryTag] : []), ...(item.isDeal ? ["deal"] : [])];
      const caption = [
        `New on our menu: ${item.name} (${priceLabel})${item.isDeal ? " — Special Deal!" : ""}`,
        item.description?.trim() ? item.description.trim() : ""
      ].filter(Boolean).join("\n");

      await createCommunityPost(ownerUserId, {
        caption,
        hashtags,
        imageIds,
        taggedRestaurantId: restaurantIdStr
      }).catch(() => undefined);

      const customers = await User.find({ role: "CUSTOMER", status: "ACTIVE" }).select("_id").lean();
      const title = `New item at ${restaurant.name}`;
      const message = `${item.name} (${priceLabel})${item.isDeal ? " · Special Deal!" : ""} is now available at ${restaurant.name}.`;
      await Promise.allSettled(
        customers.map((customer) =>
          createNotification({
            recipientId: customer._id,
            recipientRole: "CUSTOMER",
            type: "OPERATIONAL_ALERT",
            title,
            message,
            relatedEntityType: "RESTAURANT",
            relatedEntityId: restaurant._id,
            link: `/restaurants/${restaurantIdStr}`,
            dedupeKey: `new-menu-item:${item._id.toString()}:${customer._id.toString()}`
          })
        )
      );
    })().catch(() => undefined);
  }

  return ownerMenuItem(item);
}

export async function createOwnedMenuItem(ownerId: string, input: unknown) {
  return createRestaurantMenuItem(await ownedApprovedRestaurant(ownerId), input);
}

export async function createAdminRestaurantMenuItem(restaurantId: string, input: unknown) {
  return createRestaurantMenuItem(await restaurantById(restaurantId), input);
}

async function updateRestaurantMenuItem(restaurant: any, itemId: string, input: unknown) {
  if (!mongoose.Types.ObjectId.isValid(itemId)) throw new RiderError(400, "VALIDATION_ERROR", "Menu item ID is invalid.", ["menuItemId"]);
  const { body, image } = parseMenuInput(input, true);
  const update: Record<string, unknown> = {};
  if ("name" in body) update.name = (body.name as string).trim();
  if ("description" in body) update.description = (body.description as string).trim();
  if ("category" in body) update.category = (body.category as string).trim();
  if ("price" in body) update.price = body.price;
  if ("isAvailable" in body) update.isAvailable = body.isAvailable;
  if ("stockQuantity" in body) update.stockQuantity = body.stockQuantity;
  if ("lowStockThreshold" in body) update.lowStockThreshold = body.lowStockThreshold;
  if ("ingredients" in body) update.ingredients = body.ingredients;
  if ("allergens" in body) update.allergens = body.allergens;
  if ("cuisineTags" in body) update.cuisineTags = body.cuisineTags;
  if ("dietaryTags" in body) update.dietaryTags = body.dietaryTags;
  if ("spiceLevel" in body) update.spiceLevel = body.spiceLevel;
  if ("isDeal" in body) update.isDeal = body.isDeal;
  if ("discountPercent" in body) update.discountPercent = body.discountPercent;
  if ("addons" in body) update.addons = body.addons;
  if ("customizationGroupIds" in body) {
    const groupIds = body.customizationGroupIds as string[];
    if (groupIds.length) {
      const validCount = await CustomizationGroup.countDocuments({ _id: { $in: groupIds }, restaurantId: restaurant._id });
      if (validCount !== groupIds.length) {
        throw new RiderError(403, "FORBIDDEN", "All customization groups must belong to this restaurant.");
      }
    }
    update.customizationGroupIds = groupIds;
  }
  let newStoredImagePath: string | undefined;
  let oldStoragePath: string | undefined;
  if (body.removeImage === true || image) {
    const existing = await MenuItem.findOne({ _id: itemId, restaurantId: restaurant._id })
      .select("+image.storagePath")
      .lean();
    if (!existing) throw new RiderError(404, "NOT_FOUND", "Menu item was not found.");
    oldStoragePath = (existing as any).image?.storagePath;
  }
  if (body.removeImage === true) update.$unset = { image: 1 };
  if (image) {
    const stored = await storeMenuImage(image);
    newStoredImagePath = stored.storagePath;
    update.image = stored;
  }
  if (Object.keys(update).length === 0) throw new RiderError(400, "VALIDATION_ERROR", "At least one menu item field must be provided.");
  let item;
  try {
    item = await MenuItem.findOneAndUpdate(
      { _id: itemId, restaurantId: restaurant._id },
      update,
      { new: true, runValidators: true }
    ).select("+image.storagePath").lean();
  } catch (err) {
    if (newStoredImagePath) void deleteMenuImage(newStoredImagePath);
    throw err;
  }
  if (!item) {
    if (newStoredImagePath) void deleteMenuImage(newStoredImagePath);
    throw new RiderError(404, "NOT_FOUND", "Menu item was not found.");
  }
  if (oldStoragePath && oldStoragePath !== (item as any).image?.storagePath) {
    void deleteMenuImage(oldStoragePath);
  }
  return ownerMenuItem(item);
}

export async function updateOwnedMenuItem(ownerId: string, itemId: string, input: unknown) {
  return updateRestaurantMenuItem(await ownedApprovedRestaurant(ownerId), itemId, input);
}

export async function updateAdminRestaurantMenuItem(restaurantId: string, itemId: string, input: unknown) {
  return updateRestaurantMenuItem(await restaurantById(restaurantId), itemId, input);
}

async function deactivateRestaurantMenuItem(restaurant: any, itemId: string) {
  if (!mongoose.Types.ObjectId.isValid(itemId)) throw new RiderError(400, "VALIDATION_ERROR", "Menu item ID is invalid.", ["menuItemId"]);
  const item = await MenuItem.findOneAndUpdate(
    { _id: itemId, restaurantId: restaurant._id },
    { $set: { isAvailable: false } },
    { new: true }
  ).lean();
  if (!item) throw new RiderError(404, "NOT_FOUND", "Menu item was not found.");
  return { id: item._id.toString(), isAvailable: item.isAvailable };
}

export async function deactivateOwnedMenuItem(ownerId: string, itemId: string, permanent = false) {
  const restaurant = await ownedApprovedRestaurant(ownerId);
  if (!permanent) {
    return deactivateRestaurantMenuItem(restaurant, itemId);
  }
  if (!mongoose.Types.ObjectId.isValid(itemId)) throw new RiderError(400, "VALIDATION_ERROR", "Menu item ID is invalid.", ["menuItemId"]);
  const deleted = await MenuItem.findOneAndDelete({ _id: itemId, restaurantId: restaurant._id })
    .select("+image.storagePath")
    .lean();
  if (!deleted) throw new RiderError(404, "NOT_FOUND", "Menu item was not found.");
  const oldStoragePath = (deleted as any).image?.storagePath;
  if (oldStoragePath) void deleteMenuImage(oldStoragePath);
  return { id: deleted._id.toString(), deleted: true };
}

export async function bulkUpdateOwnedMenuItems(ownerId: string, input: unknown) {
  const restaurant = await ownedApprovedRestaurant(ownerId);
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const body = input as Record<string, unknown>;
  const itemIds = Array.isArray(body.itemIds)
    ? body.itemIds.filter((id): id is string => typeof id === "string" && mongoose.Types.ObjectId.isValid(id))
    : [];
  if (itemIds.length === 0 || itemIds.length > 100) {
    throw new RiderError(400, "VALIDATION_ERROR", "Select between 1 and 100 menu items.", ["itemIds"]);
  }

  const updateSet: Record<string, unknown> = {};
  if ("isAvailable" in body) {
    if (typeof body.isAvailable !== "boolean") throw new RiderError(400, "VALIDATION_ERROR", "isAvailable must be boolean.", ["isAvailable"]);
    updateSet.isAvailable = body.isAvailable;
  }
  if ("discountPercent" in body) {
    const dp = Number(body.discountPercent);
    if (!Number.isSafeInteger(dp) || dp < 0 || dp > 90) {
      throw new RiderError(400, "VALIDATION_ERROR", "discountPercent must be 0..90.", ["discountPercent"]);
    }
    updateSet.discountPercent = dp;
  }
  if (Object.keys(updateSet).length === 0) {
    throw new RiderError(400, "VALIDATION_ERROR", "Specify isAvailable or discountPercent to update.");
  }

  const result = await MenuItem.updateMany(
    { _id: { $in: itemIds }, restaurantId: restaurant._id },
    { $set: updateSet }
  );
  return { matchedCount: result.matchedCount, modifiedCount: result.modifiedCount };
}

export async function readPublicRestaurantGalleryImage(restaurantId: string, documentId: string) {
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) throw new RiderError(400, "VALIDATION_ERROR", "Restaurant ID is invalid.", ["restaurantId"]);
  const restaurant = await Restaurant.findOne({ _id: restaurantId, status: PUBLIC_STATUS })
    .select("+galleryImages.storagePath")
    .lean();
  const img = (restaurant?.galleryImages ?? []).find((entry: any) => entry.documentId === documentId);
  if (!img || !img.mimeType.startsWith("image/")) throw new RiderError(404, "NOT_FOUND", "Gallery image was not found.");
  return { storagePath: img.storagePath, mimeType: img.mimeType, originalName: img.originalName };
}

export async function readPublicRestaurantImage(restaurantId: string, kind: "logo" | "cover" | "preview") {
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) throw new RiderError(400, "VALIDATION_ERROR", "Restaurant ID is invalid.", ["restaurantId"]);
  if (kind === "preview") {
    const restaurant = await Restaurant.findOne({
      _id: restaurantId,
      status: "PENDING",
      catalogPreviewEnabled: true,
      catalogPreviewImageSourceType: "LICENSED_STOCK"
    }).select("+catalogPreviewImage.storagePath").lean();
    const image = restaurant?.catalogPreviewImage;
    if (!image || !image.mimeType.startsWith("image/")) throw new RiderError(404, "NOT_FOUND", "Restaurant image was not found.");
    return { storagePath: image.storagePath, mimeType: image.mimeType, originalName: image.originalName };
  }
  const restaurant = await Restaurant.findOne({ _id: restaurantId, status: PUBLIC_STATUS })
    .select(kind === "logo" ? "+logo.storagePath" : "+coverImage.storagePath")
    .lean();
  const image = kind === "logo" ? restaurant?.logo : restaurant?.coverImage;
  if (!image || !image.mimeType.startsWith("image/")) throw new RiderError(404, "NOT_FOUND", "Restaurant image was not found.");
  return { storagePath: image.storagePath, mimeType: image.mimeType, originalName: image.originalName };
}

export async function readPublicMenuImage(restaurantId: string, imageId: string) {
  if (!mongoose.Types.ObjectId.isValid(restaurantId)) throw new RiderError(400, "VALIDATION_ERROR", "Restaurant ID is invalid.", ["restaurantId"]);
  const restaurant = await Restaurant.findOne({
    _id: restaurantId,
    $or: [
      { status: PUBLIC_STATUS },
      { status: "PENDING", catalogPreviewEnabled: true }
    ]
  }).select("status catalogPreviewEnabled").lean();
  if (!restaurant) throw new RiderError(404, "NOT_FOUND", "Restaurant was not found or is unavailable.");
  const itemFilter: Record<string, unknown> = { restaurantId, "image.imageId": imageId };
  if (restaurant.status === "PENDING" && restaurant.catalogPreviewEnabled === true) {
    itemFilter.isSuggested = true;
    itemFilter.catalogPreviewEnabled = true;
    itemFilter.imageSourceType = "LICENSED";
    itemFilter.imageSourceUrl = { $type: "string", $ne: "" };
    itemFilter.imageLicense = { $type: "string", $ne: "" };
  }
  const item = await MenuItem.findOne(itemFilter).select("+image.storagePath").lean();
  if (!item?.image) throw new RiderError(404, "NOT_FOUND", "Menu image was not found.");
  return { storagePath: item.image.storagePath, mimeType: item.image.mimeType };
}

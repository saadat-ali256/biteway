import type { QueryFilter } from "mongoose";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { Review } from "../models/Review";
import { getActiveRestaurantPromoDiscountMap } from "./promotionalDealService";
import { User } from "../models/User";
import {
  effectiveDeliveryRadiusKm,
  resolveRestaurantDeliveryEligibility,
  type LatLng
} from "../utils/geospatial";
import type { RestaurantDiscoveryQuery } from "../utils/restaurantQuery";
import {
  findEligibleRestaurantsNearPoint,
  serializeRestaurantLocationMeta
} from "./restaurantGeoService";
import {
  computeProductCustomizationSummary,
  loadPublicCustomizationGroupsByMenuItems
} from "./productCustomizationService";

export interface PublicRestaurant {
  _id: string;
  name: string;
  description?: string | null;
  address: string;
  cuisineCategory?: string | null;
  operatingHours?: string | null;
  operatingSchedule?: Record<string, { open: string; close: string; closed: boolean }> | null;
  deliveryCoverageKm?: number;
  configuredDeliveryCoverageKm?: number;
  effectiveDeliveryRadiusKm?: number;
  distanceKm?: number | null;
  straightLineDistanceKm?: number | null;
  canDeliver?: boolean;
  location?: LatLng | null;
  matchedBranch?: {
    id: string;
    name: string | null;
    address: string | null;
    location: LatLng | null;
  } | null;
  branches?: Array<{
    id: string;
    name: string;
    address: string;
    deliveryRadiusKm: number;
    location: LatLng | null;
  }>;
  deliveryArea?: string;
  defaultPrepMinutes?: number;
  averageRating?: number | null;
  reviewCount?: number;
  orderCount?: number;
  status: "PENDING" | "APPROVED" | "ACTIVE";
  isAvailable: boolean;
  catalogPreview: boolean;
  previewLabel: string | null;
  logoUrl: string | null;
  coverImageUrl: string | null;
  previewImageUrl: string | null;
  previewImageSourceType: "LICENSED_STOCK" | "UNAVAILABLE";
  previewImageSourceUrl: string | null;
  previewImageLicense: string | null;
}

export interface RestaurantPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface RestaurantPage {
  restaurants: PublicRestaurant[];
  pagination: RestaurantPagination;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function listRestaurants(query: RestaurantDiscoveryQuery): Promise<RestaurantPage> {
  const filter: QueryFilter<any> = {
    $or: [
      { status: { $in: [query.status, "APPROVED"] } },
      { status: "PENDING", catalogPreviewEnabled: true }
    ]
  };
  if (query.search) {
    filter.name = { $regex: escapeRegex(query.search), $options: "i" };
  }
  if (query.cuisineCategory) {
    filter.cuisineCategory = { $regex: escapeRegex(query.cuisineCategory), $options: "i" };
  }
  const hasCoordinates = query.latitude !== undefined && query.longitude !== undefined;
  if (query.location && !hasCoordinates) {
    const locationRegex = { $regex: escapeRegex(query.location), $options: "i" };
    (filter as Record<string, unknown>).$and = [
      { $or: [
        { address: locationRegex },
        { deliveryArea: locationRegex }
      ] }
    ];
  }

  const skip = (query.page - 1) * query.limit;
  const direction: 1 | -1 = query.sortOrder === "asc" ? 1 : -1;

  let records: any[] = [];
  let total = 0;
  const eligibilityMap = new Map<string, ReturnType<typeof resolveRestaurantDeliveryEligibility>>();

  if (hasCoordinates) {
    const customerPoint = { latitude: query.latitude!, longitude: query.longitude! };
    const eligibleMatches = await findEligibleRestaurantsNearPoint(customerPoint, filter as Record<string, unknown>);
    eligibleMatches.sort((a, b) => {
      if (query.sortBy === "name") {
        return direction * a.restaurant.name.localeCompare(b.restaurant.name);
      }
      if (query.sortBy === "createdAt") {
        const aTime = new Date(a.restaurant.createdAt ?? 0).getTime();
        const bTime = new Date(b.restaurant.createdAt ?? 0).getTime();
        return direction * (aTime - bTime);
      }
      const distA = a.eligibility.distanceKm ?? Number.MAX_SAFE_INTEGER;
      const distB = b.eligibility.distanceKm ?? Number.MAX_SAFE_INTEGER;
      return direction * (distA - distB);
    });
    total = eligibleMatches.length;
    const paged = eligibleMatches.slice(skip, skip + query.limit);
    records = paged.map((entry) => {
      eligibilityMap.set(entry.restaurant._id.toString(), entry.eligibility);
      return entry.restaurant;
    });
  } else {
    const sortField = query.sortBy === "distance" ? "createdAt" : query.sortBy;
    const sort: Record<string, 1 | -1> = { [sortField]: direction, _id: direction };
    [records, total] = await Promise.all([
      Restaurant.find(filter)
        .select("_id name description address status cuisineCategory operatingHours operatingSchedule deliveryCoverageKm deliveryArea defaultPrepMinutes isAvailable catalogPreviewEnabled location branches logo.documentId logo.mimeType coverImage.documentId coverImage.mimeType catalogPreviewImage.documentId catalogPreviewImage.mimeType catalogPreviewImageSourceType catalogPreviewImageSourceUrl catalogPreviewImageLicense")
        .sort(sort)
        .skip(skip)
        .limit(query.limit)
        .lean(),
      Restaurant.countDocuments(filter)
    ]);
  }

  const restaurantIds = records.map((r) => r._id);
  const reviewStats = restaurantIds.length
    ? await Review.aggregate<{ _id: unknown; avgRating: number; count: number }>([
      { $match: { restaurantId: { $in: restaurantIds }, status: "VISIBLE" } },
      { $group: { _id: "$restaurantId", avgRating: { $avg: "$rating" }, count: { $sum: 1 } } }
    ])
    : [];
  const ratingMap = new Map(reviewStats.map((s) => [String(s._id), { averageRating: Math.round(s.avgRating * 10) / 10, reviewCount: s.count }]));

  const totalPages = Math.ceil(total / query.limit);
  return {
    restaurants: records.map((restaurant) => {
      const stats = ratingMap.get(restaurant._id.toString());
      const eligibility = eligibilityMap.get(restaurant._id.toString()) ?? null;
      const locationMeta = serializeRestaurantLocationMeta(restaurant, eligibility);
      return {
        _id: restaurant._id.toString(),
        name: restaurant.name,
        description: restaurant.description,
        address: restaurant.address,
        cuisineCategory: restaurant.cuisineCategory ?? null,
        operatingHours: restaurant.operatingHours ?? null,
        operatingSchedule: restaurant.operatingSchedule ?? null,
        ...locationMeta,
        deliveryArea: restaurant.deliveryArea ?? "",
        defaultPrepMinutes: restaurant.defaultPrepMinutes ?? 25,
        averageRating: stats?.averageRating ?? null,
        reviewCount: stats?.reviewCount ?? 0,
        status: restaurant.status as "PENDING" | "APPROVED" | "ACTIVE",
        isAvailable: restaurant.isAvailable !== false,
        catalogPreview: restaurant.status === "PENDING" && restaurant.catalogPreviewEnabled === true,
        previewLabel: restaurant.status === "PENDING" && restaurant.catalogPreviewEnabled === true
          ? "Catalog Preview — Restaurant Participation Not Confirmed"
          : null,
        logoUrl: restaurant.logo?.documentId && restaurant.logo.mimeType.startsWith("image/") ? `/api/restaurants/${restaurant._id}/images/logo?v=${encodeURIComponent(restaurant.logo.documentId)}` : null,
        coverImageUrl: restaurant.coverImage?.documentId && restaurant.coverImage.mimeType.startsWith("image/") ? `/api/restaurants/${restaurant._id}/images/cover?v=${encodeURIComponent(restaurant.coverImage.documentId)}` : null,
        previewImageUrl: restaurant.status === "PENDING" &&
          restaurant.catalogPreviewEnabled === true &&
          restaurant.catalogPreviewImageSourceType === "LICENSED_STOCK" &&
          restaurant.catalogPreviewImage?.documentId &&
          restaurant.catalogPreviewImage.mimeType.startsWith("image/")
          ? `/api/restaurants/${restaurant._id}/images/preview?v=${encodeURIComponent(restaurant.catalogPreviewImage.documentId)}`
          : null,
        previewImageSourceType: restaurant.catalogPreviewImageSourceType === "LICENSED_STOCK" ? "LICENSED_STOCK" : "UNAVAILABLE",
        previewImageSourceUrl: restaurant.catalogPreviewImageSourceUrl ?? null,
        previewImageLicense: restaurant.catalogPreviewImageLicense ?? null
      };
    }),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: query.page < totalPages,
      hasPreviousPage: query.page > 1
    }
  };
}

export async function getPublicMarketplaceHighlights(customerPoint?: LatLng | null) {
  let restaurants: any[] = [];
  const eligibilityMap = new Map<string, ReturnType<typeof resolveRestaurantDeliveryEligibility>>();
  if (customerPoint) {
    const matches = await findEligibleRestaurantsNearPoint(customerPoint, { status: { $in: ["APPROVED", "ACTIVE"] } });
    restaurants = matches.map((entry) => {
      eligibilityMap.set(entry.restaurant._id.toString(), entry.eligibility);
      return entry.restaurant;
    });
  } else {
    restaurants = await Restaurant.find({ status: { $in: ["APPROVED", "ACTIVE"] } })
      .select("_id name description address status cuisineCategory operatingHours operatingSchedule deliveryCoverageKm deliveryArea defaultPrepMinutes isAvailable location branches logo.documentId logo.mimeType coverImage.documentId coverImage.mimeType createdAt")
      .lean();
  }

  const restaurantIds = restaurants.map((r) => r._id);
  const [reviewStats, orderStats, visibleReviews, availableItems, itemOrderAgg] = await Promise.all([
    restaurantIds.length
      ? Review.aggregate<{ _id: unknown; avgRating: number; count: number }>([
        { $match: { restaurantId: { $in: restaurantIds }, status: "VISIBLE" } },
        { $group: { _id: "$restaurantId", avgRating: { $avg: "$rating" }, count: { $sum: 1 } } }
      ])
      : [],
    restaurantIds.length
      ? Order.aggregate<{ _id: unknown; count: number }>([
        { $match: { restaurantId: { $in: restaurantIds }, status: { $in: ["DELIVERED", "COMPLETED"] } } },
        { $group: { _id: "$restaurantId", count: { $sum: 1 } } }
      ])
      : [],
    Review.find({ status: "VISIBLE" }).sort({ createdAt: -1 }).limit(6).lean(),
    restaurantIds.length
      ? MenuItem.find({
        restaurantId: { $in: restaurantIds },
        isAvailable: true,
        $or: [{ stockQuantity: null }, { stockQuantity: { $exists: false } }, { stockQuantity: { $gt: 0 } }]
      })
        .select("_id restaurantId name description category price isAvailable stockQuantity ingredients allergens cuisineTags dietaryTags spiceLevel discountPercent addons customizationGroupIds image.imageId createdAt")
        .sort({ discountPercent: -1, createdAt: -1 })
        .limit(60)
        .lean()
      : [],
    Order.aggregate<{ _id: unknown; qty: number }>([
      { $match: { status: { $in: ["DELIVERED", "COMPLETED", "ACCEPTED", "PREPARING", "READY"] } } },
      { $unwind: "$items" },
      { $group: { _id: "$items.menuItemId", qty: { $sum: "$items.quantity" } } }
    ])
  ]);

  const ratingMap = new Map(reviewStats.map((s) => [String(s._id), { averageRating: Math.round(s.avgRating * 10) / 10, reviewCount: s.count }]));
  const orderCountMap = new Map(orderStats.map((o) => [String(o._id), o.count]));
  const itemPopularityMap = new Map(itemOrderAgg.map((i) => [String(i._id), i.qty]));
  const promoDiscountMap = await getActiveRestaurantPromoDiscountMap(restaurantIds.map((id) => String(id)));
  const customGroupsMap = await loadPublicCustomizationGroupsByMenuItems(availableItems);

  const mappedRestaurants = restaurants.map((restaurant) => {
    const id = restaurant._id.toString();
    const rating = ratingMap.get(id);
    const orders = orderCountMap.get(id) ?? 0;
    const eligibility = eligibilityMap.get(id) ?? null;
    const locationMeta = serializeRestaurantLocationMeta(restaurant, eligibility);
    return {
      _id: id,
      name: restaurant.name,
      description: restaurant.description,
      address: restaurant.address,
      cuisineCategory: restaurant.cuisineCategory ?? null,
      operatingHours: restaurant.operatingHours ?? null,
      operatingSchedule: restaurant.operatingSchedule ?? null,
      ...locationMeta,
      deliveryArea: restaurant.deliveryArea ?? "",
      defaultPrepMinutes: restaurant.defaultPrepMinutes ?? 25,
      averageRating: rating?.averageRating ?? null,
      reviewCount: rating?.reviewCount ?? 0,
      orderCount: orders,
      status: restaurant.status as "PENDING" | "APPROVED" | "ACTIVE",
      isAvailable: restaurant.isAvailable !== false,
      catalogPreview: restaurant.status === "PENDING" && restaurant.catalogPreviewEnabled === true,
      previewLabel: restaurant.status === "PENDING" && restaurant.catalogPreviewEnabled === true
        ? "Catalog Preview — Restaurant Participation Not Confirmed"
        : null,
      logoUrl: restaurant.logo?.documentId && restaurant.logo.mimeType.startsWith("image/") ? `/api/restaurants/${id}/images/logo?v=${encodeURIComponent(restaurant.logo.documentId)}` : null,
      coverImageUrl: restaurant.coverImage?.documentId && restaurant.coverImage.mimeType.startsWith("image/") ? `/api/restaurants/${id}/images/cover?v=${encodeURIComponent(restaurant.coverImage.documentId)}` : null,
      previewImageUrl: null,
      previewImageSourceType: "UNAVAILABLE" as const,
      previewImageSourceUrl: null,
      previewImageLicense: null,
      _score: (restaurant.isAvailable !== false ? 1000 : 0) + (rating?.averageRating ?? 0) * 100 + Math.min(orders, 200) * 5 + (rating?.reviewCount ?? 0)
    };
  });

  mappedRestaurants.sort((a, b) => b._score - a._score);
  const recommendedRestaurants: PublicRestaurant[] = mappedRestaurants.slice(0, 6).map(({ _score: _ignored, ...rest }) => rest);

  const restaurantLookup = new Map(mappedRestaurants.map((r) => [r._id, r]));
  const trendingDishes = availableItems
    .filter((item) => {
      const rest = restaurantLookup.get(String(item.restaurantId));
      return Boolean(rest && rest.isAvailable);
    })
    .map((item) => {
      const rest = restaurantLookup.get(String(item.restaurantId))!;
      const orderedQty = itemPopularityMap.get(item._id.toString()) ?? 0;
      const score = orderedQty * 20 + (item.discountPercent ?? 0) * 3 + (item.image?.imageId ? 10 : 0);
      return {
        score,
        menu: {
          restaurant: {
            id: rest._id,
            name: rest.name,
            description: rest.description ?? null,
            address: rest.address,
            cuisineCategory: rest.cuisineCategory ?? null,
            operatingHours: rest.operatingHours ?? null,
            status: rest.status,
            isAvailable: rest.isAvailable,
            logoUrl: rest.logoUrl,
            coverImageUrl: rest.coverImageUrl
          },
          items: []
        },
        item: (() => {
          const customizationGroups = customGroupsMap.get(item._id.toString()) ?? [];
          const customSummary = computeProductCustomizationSummary(item.price, customizationGroups);
          return {
            id: item._id.toString(),
            name: item.name,
            description: item.description ?? null,
            category: item.category ?? null,
            price: item.price,
            isAvailable: true,
            stockQuantity: item.stockQuantity ?? null,
            ingredients: item.ingredients ?? [],
            allergens: item.allergens ?? [],
            cuisineTags: item.cuisineTags ?? [],
            dietaryTags: item.dietaryTags ?? [],
            spiceLevel: item.spiceLevel ?? null,
            discountPercent: Math.max(item.discountPercent ?? 0, promoDiscountMap.get(rest._id.toString()) ?? 0),
            addons: (item.addons ?? []).map((a: any) => ({ name: a.name, priceCents: a.priceCents })),
            customizationGroups,
            isCustomizable: customSummary.isCustomizable,
            startingPriceCents: customSummary.startingPriceCents,
            hasVariableVariantPricing: customSummary.hasVariableVariantPricing,
            orderCount: orderedQty,
            isBestseller: orderedQty >= 3,
            imageUrl: item.image?.imageId ? `/api/restaurants/${rest._id}/menu-images/${item.image.imageId}` : null,
            selectedOptions: []
          };
        })(),
        orderedQty
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ score: _s, ...entry }) => entry);

  const reviewRestIds = [...new Set(visibleReviews.map((r) => r.restaurantId.toString()))];
  const reviewUserIds = [...new Set(visibleReviews.map((r) => r.customerId.toString()))];
  const [revRestaurants, revUsers] = await Promise.all([
    reviewRestIds.length ? Restaurant.find({ _id: { $in: reviewRestIds }, status: { $in: ["APPROVED", "ACTIVE"] } }).select("name").lean() : [],
    reviewUserIds.length ? User.find({ _id: { $in: reviewUserIds } }).select("name").lean() : []
  ]);
  const revRestNameMap = new Map(revRestaurants.map((r) => [r._id.toString(), r.name]));
  const revUserNameMap = new Map(revUsers.map((u) => [u._id.toString(), u.name.trim().split(/\s+/)[0] || "Customer"]));

  const recentReviews = visibleReviews
    .filter((rev) => revRestNameMap.has(rev.restaurantId.toString()))
    .map((rev) => ({
      id: rev._id.toString(),
      restaurantId: rev.restaurantId.toString(),
      restaurantName: revRestNameMap.get(rev.restaurantId.toString()) || "Restaurant",
      customerName: revUserNameMap.get(rev.customerId.toString()) || "Customer",
      rating: rev.rating,
      comment: rev.comment ?? "",
      restaurantReply: rev.restaurantReply ?? null,
      createdAt: rev.createdAt
    }));

  return {
    recommendedRestaurants,
    trendingDishes,
    recentReviews
  };
}

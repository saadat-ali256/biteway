import mongoose from "mongoose";
import { CustomerPreference } from "../models/CustomerPreference";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";
import { RiderError } from "../utils/riderErrors";

export const ALLOWED_DIETARY_PREFERENCES = [
  "halal",
  "vegetarian",
  "vegan",
  "gluten-free",
  "dairy-free",
  "nut-free",
  "spicy",
  "mild",
  "low-carb",
  "keto"
] as const;

const MAX_FAVORITE_RESTAURANTS = 50;
const MAX_FAVORITE_MENU_ITEMS = 100;
const MAX_RECENTLY_VIEWED = 20;
const MAX_PREFERRED_CUISINES = 10;
const APPROVED_RESTAURANT_STATUS = { $in: ["APPROVED", "ACTIVE"] } as const;

function assertValidCustomerId(customerId: string): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(customerId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Customer ID is invalid.");
  }
  return new mongoose.Types.ObjectId(customerId);
}

function assertValidEntityId(id: string, label: string): mongoose.Types.ObjectId {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new RiderError(400, "VALIDATION_ERROR", `${label} ID is invalid.`);
  }
  return new mongoose.Types.ObjectId(id);
}

function normalizeStringList(input: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of input) {
    if (typeof raw !== "string") continue;
    const cleaned = raw.trim().toLowerCase().slice(0, maxLen);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
    if (result.length >= maxItems) break;
  }
  return result;
}

async function getOrCreatePreference(customerObjectId: mongoose.Types.ObjectId) {
  return CustomerPreference.findOneAndUpdate(
    { customerId: customerObjectId },
    { $setOnInsert: { customerId: customerObjectId } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );
}

export async function getCustomerPreferencesDashboard(customerId: string) {
  const customerObjectId = assertValidCustomerId(customerId);
  const pref = await CustomerPreference.findOne({ customerId: customerObjectId }).lean();

  const favRestIds = pref?.favoriteRestaurantIds ?? [];
  const favItemIds = pref?.favoriteMenuItemIds ?? [];
  const dietaryPreferences = pref?.dietaryPreferences ?? [];
  const preferredCuisines = pref?.preferredCuisines ?? [];
  const preferredMaxBudgetCents = pref?.preferredMaxBudgetCents ?? null;
  const privacySettings = {
    trackRecentlyViewed: pref?.privacySettings?.trackRecentlyViewed ?? true,
    allowPersonalizedRecommendations: pref?.privacySettings?.allowPersonalizedRecommendations ?? true
  };

  const recentEntries = privacySettings.trackRecentlyViewed ? (pref?.recentlyViewed ?? []) : [];
  const recentRestIds = recentEntries.filter((r) => r.itemType === "RESTAURANT").map((r) => r.itemId);
  const recentItemIds = recentEntries.filter((r) => r.itemType === "MENU_ITEM").map((r) => r.itemId);

  const [favRestaurants, favItems, recentRestaurants, recentItems] = await Promise.all([
    favRestIds.length > 0
      ? Restaurant.find({ _id: { $in: favRestIds }, status: APPROVED_RESTAURANT_STATUS })
          .select("name cuisineCategory deliveryArea defaultPrepMinutes")
          .lean()
      : Promise.resolve([]),
    favItemIds.length > 0
      ? MenuItem.find({ _id: { $in: favItemIds }, isAvailable: true })
          .select("name price discountPercent category restaurantId dietaryTags cuisineTags")
          .lean()
      : Promise.resolve([]),
    recentRestIds.length > 0
      ? Restaurant.find({ _id: { $in: recentRestIds }, status: APPROVED_RESTAURANT_STATUS })
          .select("name cuisineCategory")
          .lean()
      : Promise.resolve([]),
    recentItemIds.length > 0
      ? MenuItem.find({ _id: { $in: recentItemIds }, isAvailable: true })
          .select("name price discountPercent category restaurantId")
          .lean()
      : Promise.resolve([])
  ]);

  const itemRestIds = [
    ...favItems.map((i) => i.restaurantId),
    ...recentItems.map((i) => i.restaurantId)
  ];
  const itemRestDocs = itemRestIds.length > 0
    ? await Restaurant.find({ _id: { $in: itemRestIds }, status: APPROVED_RESTAURANT_STATUS }).select("name").lean()
    : [];
  const restNameMap = new Map(itemRestDocs.map((r) => [r._id.toString(), r.name]));

  const recentRestMap = new Map(recentRestaurants.map((r) => [r._id.toString(), r]));
  const recentItemMap = new Map(recentItems.map((i) => [i._id.toString(), i]));

  const recentlyViewed = recentEntries
    .map((entry) => {
      const idStr = entry.itemId.toString();
      if (entry.itemType === "RESTAURANT") {
        const rest = recentRestMap.get(idStr);
        if (!rest) return null;
        return {
          itemType: "RESTAURANT" as const,
          id: idStr,
          name: rest.name,
          subtitle: rest.cuisineCategory || "Restaurant",
          imageUrl: null,
          viewedAt: entry.viewedAt
        };
      }
      const item = recentItemMap.get(idStr);
      const restName = item ? restNameMap.get(item.restaurantId.toString()) : undefined;
      if (!item || !restName) return null;
      return {
        itemType: "MENU_ITEM" as const,
        id: idStr,
        restaurantId: item.restaurantId.toString(),
        name: item.name,
        subtitle: restName,
        priceCents: item.price,
        imageUrl: null,
        viewedAt: entry.viewedAt
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  let recommendedDishes: Array<{
    id: string;
    restaurantId: string;
    restaurantName: string;
    name: string;
    priceCents: number;
    discountPercent: number;
    imageUrl: string | null;
    dietaryTags: string[];
    cuisineTags: string[];
  }> = [];

  if (privacySettings.allowPersonalizedRecommendations) {
    const approvedRestaurants = await Restaurant.find({ status: APPROVED_RESTAURANT_STATUS })
      .select("_id name cuisineCategory")
      .limit(100)
      .lean();
    const approvedMap = new Map(approvedRestaurants.map((r) => [r._id.toString(), r.name]));
    const approvedIds = approvedRestaurants.map((r) => r._id);

    const dishQuery: Record<string, unknown> = {
      restaurantId: { $in: approvedIds },
      isAvailable: true
    };
    if (preferredMaxBudgetCents !== null && preferredMaxBudgetCents >= 100) {
      dishQuery.price = { $lte: preferredMaxBudgetCents };
    }
    const orFilters: Record<string, unknown>[] = [];
    if (dietaryPreferences.length > 0) {
      orFilters.push({ dietaryTags: { $in: dietaryPreferences } });
    }
    if (preferredCuisines.length > 0) {
      orFilters.push({ cuisineTags: { $in: preferredCuisines } });
    }
    if (orFilters.length > 0) {
      dishQuery.$or = orFilters;
    }

    let matched = await MenuItem.find(dishQuery)
      .sort({ discountPercent: -1, updatedAt: -1 })
      .limit(8)
      .select("name price discountPercent restaurantId dietaryTags cuisineTags")
      .lean();

    // Fallback to affordable popular dishes if strict preferences yield zero matches
    if (matched.length === 0) {
      const fallbackQuery: Record<string, unknown> = {
        restaurantId: { $in: approvedIds },
        isAvailable: true,
        ...(preferredMaxBudgetCents !== null ? { price: { $lte: preferredMaxBudgetCents } } : {})
      };
      matched = await MenuItem.find(fallbackQuery)
        .sort({ discountPercent: -1, price: 1 })
        .limit(6)
        .select("name price discountPercent restaurantId dietaryTags cuisineTags")
        .lean();
    }

    recommendedDishes = matched
      .filter((item) => approvedMap.has(item.restaurantId.toString()))
      .map((item) => ({
        id: item._id.toString(),
        restaurantId: item.restaurantId.toString(),
        restaurantName: approvedMap.get(item.restaurantId.toString()) ?? "BiteWay Kitchen",
        name: item.name,
        priceCents: item.price,
        discountPercent: item.discountPercent ?? 0,
        imageUrl: null,
        dietaryTags: item.dietaryTags ?? [],
        cuisineTags: item.cuisineTags ?? []
      }));
  }

  return {
    favoriteRestaurantIds: favRestIds.map((id) => id.toString()),
    favoriteMenuItemIds: favItemIds.map((id) => id.toString()),
    favoriteRestaurants: favRestaurants.map((r) => ({
      id: r._id.toString(),
      name: r.name,
      cuisineType: r.cuisineCategory || "Restaurant",
      logoImageUrl: null,
      averageRating: 0,
      reviewCount: 0,
      deliveryArea: r.deliveryArea || null,
      defaultPrepMinutes: r.defaultPrepMinutes ?? null
    })),
    favoriteMenuItems: favItems
      .filter((i) => restNameMap.has(i.restaurantId.toString()))
      .map((i) => ({
        id: i._id.toString(),
        restaurantId: i.restaurantId.toString(),
        restaurantName: restNameMap.get(i.restaurantId.toString()) ?? "Restaurant",
        name: i.name,
        priceCents: i.price,
        discountPercent: i.discountPercent ?? 0,
        imageUrl: null,
        category: i.category || "Menu"
      })),
    recentlyViewed,
    dietaryPreferences,
    preferredCuisines,
    preferredMaxBudgetCents,
    privacySettings,
    recommendedDishes
  };
}

export async function toggleFavoriteRestaurant(customerId: string, restaurantId: string) {
  const customerObjectId = assertValidCustomerId(customerId);
  const restObjectId = assertValidEntityId(restaurantId, "Restaurant");
  const restaurant = await Restaurant.findOne({ _id: restObjectId, status: APPROVED_RESTAURANT_STATUS }).select("_id").lean();
  if (!restaurant) {
    throw new RiderError(404, "NOT_FOUND", "Restaurant not found.");
  }

  const pref = await getOrCreatePreference(customerObjectId);
  const exists = pref.favoriteRestaurantIds.some((id) => id.toString() === restObjectId.toString());
  if (exists) {
    pref.favoriteRestaurantIds = pref.favoriteRestaurantIds.filter((id) => id.toString() !== restObjectId.toString());
  } else {
    if (pref.favoriteRestaurantIds.length >= MAX_FAVORITE_RESTAURANTS) {
      throw new RiderError(400, "VALIDATION_ERROR", `You can save up to ${MAX_FAVORITE_RESTAURANTS} favorite restaurants.`);
    }
    pref.favoriteRestaurantIds.unshift(restObjectId);
  }
  await pref.save();
  return {
    restaurantId: restObjectId.toString(),
    isFavorite: !exists,
    favoriteRestaurantIds: pref.favoriteRestaurantIds.map((id) => id.toString())
  };
}

export async function toggleFavoriteMenuItem(customerId: string, menuItemId: string) {
  const customerObjectId = assertValidCustomerId(customerId);
  const itemObjectId = assertValidEntityId(menuItemId, "Menu item");
  const item = await MenuItem.findOne({ _id: itemObjectId, isAvailable: true }).select("_id restaurantId").lean();
  if (!item) {
    throw new RiderError(404, "NOT_FOUND", "Menu item not found or unavailable.");
  }
  const restaurant = await Restaurant.findOne({ _id: item.restaurantId, status: APPROVED_RESTAURANT_STATUS }).select("_id").lean();
  if (!restaurant) {
    throw new RiderError(404, "NOT_FOUND", "Restaurant not found.");
  }

  const pref = await getOrCreatePreference(customerObjectId);
  const exists = pref.favoriteMenuItemIds.some((id) => id.toString() === itemObjectId.toString());
  if (exists) {
    pref.favoriteMenuItemIds = pref.favoriteMenuItemIds.filter((id) => id.toString() !== itemObjectId.toString());
  } else {
    if (pref.favoriteMenuItemIds.length >= MAX_FAVORITE_MENU_ITEMS) {
      throw new RiderError(400, "VALIDATION_ERROR", `You can save up to ${MAX_FAVORITE_MENU_ITEMS} favorite dishes.`);
    }
    pref.favoriteMenuItemIds.unshift(itemObjectId);
  }
  await pref.save();
  return {
    menuItemId: itemObjectId.toString(),
    isFavorite: !exists,
    favoriteMenuItemIds: pref.favoriteMenuItemIds.map((id) => id.toString())
  };
}

export async function recordRecentlyViewed(customerId: string, itemType: unknown, itemId: unknown) {
  const customerObjectId = assertValidCustomerId(customerId);
  if (itemType !== "RESTAURANT" && itemType !== "MENU_ITEM") {
    throw new RiderError(400, "VALIDATION_ERROR", "itemType must be RESTAURANT or MENU_ITEM.");
  }
  if (typeof itemId !== "string") {
    throw new RiderError(400, "VALIDATION_ERROR", "itemId is required.");
  }
  const targetId = assertValidEntityId(itemId, itemType === "RESTAURANT" ? "Restaurant" : "Menu item");
  const pref = await getOrCreatePreference(customerObjectId);
  if (pref.privacySettings?.trackRecentlyViewed === false) {
    return { recorded: false };
  }

  if (itemType === "RESTAURANT") {
    const exists = await Restaurant.exists({ _id: targetId, status: APPROVED_RESTAURANT_STATUS });
    if (!exists) throw new RiderError(404, "NOT_FOUND", "Restaurant not found.");
  } else {
    const exists = await MenuItem.exists({ _id: targetId, isAvailable: true });
    if (!exists) throw new RiderError(404, "NOT_FOUND", "Menu item not found.");
  }

  await CustomerPreference.updateOne(
    { customerId: customerObjectId },
    { $pull: { recentlyViewed: { itemType, itemId: targetId } } }
  );
  await CustomerPreference.findOneAndUpdate(
    { customerId: customerObjectId },
    {
      $push: {
        recentlyViewed: {
          $each: [{ itemType, itemId: targetId, viewedAt: new Date() }],
          $position: 0,
          $slice: MAX_RECENTLY_VIEWED
        }
      }
    }
  );
  return { recorded: true };
}

export async function clearRecentlyViewed(customerId: string) {
  const customerObjectId = assertValidCustomerId(customerId);
  await CustomerPreference.updateOne(
    { customerId: customerObjectId },
    { $set: { recentlyViewed: [] } }
  );
  return { cleared: true };
}

export async function updateCustomerPreferences(customerId: string, payload: Record<string, unknown>) {
  const customerObjectId = assertValidCustomerId(customerId);
  const update: Record<string, unknown> = {};

  if (payload.dietaryPreferences !== undefined) {
    const allowedSet = new Set<string>(ALLOWED_DIETARY_PREFERENCES);
    update.dietaryPreferences = normalizeStringList(payload.dietaryPreferences, ALLOWED_DIETARY_PREFERENCES.length, 32)
      .filter((tag) => allowedSet.has(tag));
  }
  if (payload.preferredCuisines !== undefined) {
    update.preferredCuisines = normalizeStringList(payload.preferredCuisines, MAX_PREFERRED_CUISINES, 40);
  }
  if (payload.preferredMaxBudgetCents !== undefined) {
    if (payload.preferredMaxBudgetCents === null || payload.preferredMaxBudgetCents === "") {
      update.preferredMaxBudgetCents = null;
    } else {
      const budget = Number(payload.preferredMaxBudgetCents);
      if (!Number.isSafeInteger(budget) || budget < 100 || budget > 500_000) {
        throw new RiderError(400, "VALIDATION_ERROR", "Budget must be between $1.00 and $5,000.00.");
      }
      update.preferredMaxBudgetCents = budget;
    }
  }
  if (payload.privacySettings && typeof payload.privacySettings === "object") {
    const ps = payload.privacySettings as Record<string, unknown>;
    if (typeof ps.trackRecentlyViewed === "boolean") {
      update["privacySettings.trackRecentlyViewed"] = ps.trackRecentlyViewed;
      if (!ps.trackRecentlyViewed) {
        update.recentlyViewed = [];
      }
    }
    if (typeof ps.allowPersonalizedRecommendations === "boolean") {
      update["privacySettings.allowPersonalizedRecommendations"] = ps.allowPersonalizedRecommendations;
    }
  }

  await CustomerPreference.findOneAndUpdate(
    { customerId: customerObjectId },
    { $set: update, $setOnInsert: { customerId: customerObjectId } },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );

  return getCustomerPreferencesDashboard(customerId);
}

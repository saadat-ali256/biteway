import mongoose from "mongoose";
import { CommunityHashtag } from "../models/CommunityHashtag";
import { CommunityPost } from "../models/CommunityPost";
import { CommunityProfile } from "../models/CommunityProfile";
import { CommunitySettings } from "../models/CommunitySettings";
import { MenuItem } from "../models/MenuItem";
import { PromotionalDeal } from "../models/PromotionalDeal";
import { Restaurant } from "../models/Restaurant";
import { Review } from "../models/Review";
import { SearchQueryLog } from "../models/SearchQueryLog";
import { SiteSettings } from "../models/SiteSettings";
import { User } from "../models/User";
import { RiderError } from "../utils/riderErrors";
import {
  assertValidObjectId,
  escapeRegex,
  hasSuspiciousNoSqlOperators,
  parsePagination,
  sanitizePlainText
} from "../utils/inputSanitizer";
import { generateValidatedAiJson } from "./geminiAiService";
import { getPlatformFeatureFlags } from "./platformFeatureService";
import {
  findFuzzyVocabularyMatches,
  normalizeSearchQuery,
  type NormalizedSearchIntent
} from "./searchFoundationService";

export const GLOBAL_SEARCH_SCOPES = [
  "all",
  "restaurants",
  "dishes",
  "categories",
  "ingredients",
  "posts",
  "profiles",
  "hashtags",
  "offers"
] as const;

export type GlobalSearchScope = (typeof GLOBAL_SEARCH_SCOPES)[number];

export const GLOBAL_SEARCH_SORTS = [
  "relevance",
  "rating",
  "price-low",
  "price-high",
  "newest",
  "popular"
] as const;

export type GlobalSearchSort = (typeof GLOBAL_SEARCH_SORTS)[number];

interface AiSearchExpansion {
  keywords: string[];
  cuisineHints: string[];
  dietaryHints: string[];
  spicePreference: "MILD" | "MEDIUM" | "HOT" | null;
  maxPriceCents: number | null;
  correctedQuery: string | null;
}

import { parseOptionalQueryCoordinates, type EligibilityMatch } from "../utils/geospatial";
import { findEligibleRestaurantsNearPoint } from "./restaurantGeoService";

const PUBLIC_RESTAURANT_STATUSES = ["APPROVED", "ACTIVE"] as const;

function parseOptionalNonNegInt(raw: unknown, field: string, max: number): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > max) {
    throw new RiderError(400, "VALIDATION_ERROR", `${field} must be between 0 and ${max}.`, [field]);
  }
  return Math.round(num);
}

function parseOptionalRating(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 5) {
    throw new RiderError(400, "VALIDATION_ERROR", "minRating must be between 0 and 5.", ["minRating"]);
  }
  return num;
}

export function parseGlobalSearchOptions(rawQuery: unknown) {
  if (typeof rawQuery !== "object" || rawQuery === null || Array.isArray(rawQuery)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Query parameters must be key-value pairs.");
  }
  if (hasSuspiciousNoSqlOperators(rawQuery)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Query parameters contain invalid characters.");
  }

  const qObj = rawQuery as Record<string, unknown>;
  const q = sanitizePlainText(typeof qObj.q === "string" ? qObj.q : "", 160);
  const scopeRaw = typeof qObj.type === "string" ? qObj.type.trim().toLowerCase() : "all";
  const type: GlobalSearchScope = (GLOBAL_SEARCH_SCOPES as readonly string[]).includes(scopeRaw)
    ? (scopeRaw as GlobalSearchScope)
    : "all";
  const sortRaw = typeof qObj.sort === "string" ? qObj.sort.trim().toLowerCase() : "relevance";
  const sort: GlobalSearchSort = (GLOBAL_SEARCH_SORTS as readonly string[]).includes(sortRaw)
    ? (sortRaw as GlobalSearchSort)
    : "relevance";

  const cuisine = sanitizePlainText(typeof qObj.cuisine === "string" ? qObj.cuisine : "", 60);
  const category = sanitizePlainText(typeof qObj.category === "string" ? qObj.category : "", 60);
  const dietary = sanitizePlainText(typeof qObj.dietary === "string" ? qObj.dietary : "", 40);
  const restaurantIdRaw = typeof qObj.restaurantId === "string" ? qObj.restaurantId.trim() : "";
  const restaurantId = restaurantIdRaw ? assertValidObjectId(restaurantIdRaw, "restaurantId") : null;

  const minPriceCents = parseOptionalNonNegInt(qObj.minPriceCents, "minPriceCents", 10_000_000);
  const maxPriceCents = parseOptionalNonNegInt(qObj.maxPriceCents, "maxPriceCents", 10_000_000);
  if (minPriceCents !== null && maxPriceCents !== null && minPriceCents > maxPriceCents) {
    throw new RiderError(400, "VALIDATION_ERROR", "minPriceCents cannot exceed maxPriceCents.", ["minPriceCents", "maxPriceCents"]);
  }

  const minRating = parseOptionalRating(qObj.minRating);
  const availableOnly = qObj.availableOnly === "true" || qObj.availableOnly === true;
  const useAi = qObj.ai !== "false";
  const coords = parseOptionalQueryCoordinates({
    latitude: qObj.latitude,
    longitude: qObj.longitude
  });

  const maxLimit = type === "all" ? 24 : 36;
  const defaultLimit = type === "all" ? 12 : 18;
  const pagination = parsePagination(qObj, { page: 1, limit: defaultLimit, maxLimit });

  return {
    q,
    type,
    sort,
    cuisine,
    category,
    dietary,
    restaurantId,
    minPriceCents,
    maxPriceCents,
    minRating,
    availableOnly,
    useAi,
    coords,
    ...pagination
  };
}

function shouldInvokeGeminiForSearch(
  rawQuery: string,
  intent: NormalizedSearchIntent,
  aiSearchEnabled: boolean,
  useAi: boolean
): boolean {
  if (!useAi || !aiSearchEnabled) return false;
  if (rawQuery.length < 3) return false;
  const wordCount = rawQuery.trim().split(/\s+/).length;
  return wordCount >= 2 || intent.detectedLanguage !== "english" || /[^\x00-\x7F]/.test(rawQuery);
}

function validateAiExpansion(raw: unknown): AiSearchExpansion | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const normalizeArr = (val: unknown, maxItems = 8) =>
    Array.isArray(val)
      ? val
          .filter((item): item is string => typeof item === "string")
          .map((item) => sanitizePlainText(item, 40).toLowerCase())
          .filter((item) => item.length >= 2)
          .slice(0, maxItems)
      : [];

  const spice =
    obj.spicePreference === "MILD" || obj.spicePreference === "MEDIUM" || obj.spicePreference === "HOT"
      ? obj.spicePreference
      : null;

  const maxPriceCents =
    typeof obj.maxPriceCents === "number" && Number.isFinite(obj.maxPriceCents) && obj.maxPriceCents > 0 && obj.maxPriceCents <= 10_000_000
      ? Math.round(obj.maxPriceCents)
      : null;

  const correctedQuery =
    typeof obj.correctedQuery === "string" && obj.correctedQuery.trim().length >= 2
      ? sanitizePlainText(obj.correctedQuery, 80)
      : null;

  return {
    keywords: normalizeArr(obj.keywords, 8),
    cuisineHints: normalizeArr(obj.cuisineHints, 5),
    dietaryHints: normalizeArr(obj.dietaryHints, 5),
    spicePreference: spice,
    maxPriceCents,
    correctedQuery
  };
}

function computeTextScore(
  fields: Array<{ text: string; weight: number }>,
  exactRawQuery: string,
  searchTerms: string[]
): number {
  if (!exactRawQuery && searchTerms.length === 0) return 1;
  const rawLower = exactRawQuery.toLowerCase().replace(/^[@#]+/, "");
  let score = 0;

  for (const field of fields) {
    if (!field.text) continue;
    const lower = field.text.toLowerCase();
    if (rawLower && lower === rawLower) score += field.weight * 6;
    else if (rawLower && lower.startsWith(rawLower)) score += field.weight * 4;
    else if (rawLower && lower.includes(rawLower)) score += field.weight * 3;

    for (const term of searchTerms) {
      if (term.length < 2) continue;
      if (lower === term) score += field.weight * 2.5;
      else if (lower.includes(term)) score += field.weight * 1.4;
    }
  }
  return score;
}

function restaurantImageUrl(restaurant: any, kind: "logo" | "cover"): string | null {
  const img = kind === "logo" ? restaurant.logo : restaurant.coverImage;
  if (!img?.documentId || !String(img.mimeType || "").startsWith("image/")) return null;
  return `/api/restaurants/${restaurant._id}/images/${kind}?v=${encodeURIComponent(img.documentId)}`;
}

async function loadRestaurantRatingMap(): Promise<Map<string, { averageRating: number; reviewCount: number }>> {
  const stats = await Review.aggregate<{ _id: mongoose.Types.ObjectId; avgRating: number; reviewCount: number }>([
    { $match: { status: "VISIBLE" } },
    { $group: { _id: "$restaurantId", avgRating: { $avg: "$rating" }, reviewCount: { $sum: 1 } } }
  ]);
  const map = new Map<string, { averageRating: number; reviewCount: number }>();
  for (const row of stats) {
    if (!row._id) continue;
    map.set(row._id.toString(), {
      averageRating: Math.round(row.avgRating * 10) / 10,
      reviewCount: row.reviewCount
    });
  }
  return map;
}

async function recordSearchLog(
  rawQuery: string,
  intent: NormalizedSearchIntent,
  scope: GlobalSearchScope,
  totalResults: number,
  viewerUserId?: string | null
): Promise<void> {
  const clean = sanitizePlainText(rawQuery, 160);
  if (clean.length < 2) return;
  const normalized = clean.toLowerCase();
  const now = new Date();

  try {
    await SearchQueryLog.findOneAndUpdate(
      { normalizedQuery: normalized, userId: null },
      {
        $set: {
          displayQuery: clean,
          detectedLanguage: intent.detectedLanguage,
          scope,
          lastResultCount: totalResults,
          lastSearchedAt: now
        },
        $inc: { hitCount: 1 }
      },
      { upsert: true, new: true }
    );

    if (viewerUserId && mongoose.Types.ObjectId.isValid(viewerUserId)) {
      const userObjId = new mongoose.Types.ObjectId(viewerUserId);
      await SearchQueryLog.findOneAndUpdate(
        { userId: userObjId, normalizedQuery: normalized },
        {
          $set: {
            displayQuery: clean,
            detectedLanguage: intent.detectedLanguage,
            scope,
            lastResultCount: totalResults,
            lastSearchedAt: now
          },
          $inc: { hitCount: 1 }
        },
        { upsert: true, new: true }
      );

      const overflow = await SearchQueryLog.find({ userId: userObjId })
        .sort({ lastSearchedAt: -1 })
        .skip(20)
        .select("_id")
        .lean();
      if (overflow.length > 0) {
        await SearchQueryLog.deleteMany({ _id: { $in: overflow.map((d) => d._id) } });
      }
    }
  } catch {
    // Non-critical analytics failure should never block search results.
  }
}

export async function executeGlobalSearch(
  rawQueryParams: unknown,
  context: { viewerUserId?: string | null; clientIp?: string | null } = {}
) {
  const options = parseGlobalSearchOptions(rawQueryParams);
  const flags = await getPlatformFeatureFlags();
  if (!flags.globalSearchEnabled) {
    throw new RiderError(503, "MAINTENANCE_MODE", "Global search is temporarily unavailable.");
  }

  const baseIntent = normalizeSearchQuery(options.q);
  let aiExpansion: AiSearchExpansion | null = null;
  let aiUsed = false;

  if (shouldInvokeGeminiForSearch(options.q, baseIntent, flags.aiSearchEnabled, options.useAi)) {
    const aiResult = await generateValidatedAiJson<AiSearchExpansion>({
      feature: "SMART_SEARCH",
      systemInstruction:
        "You translate English, Roman Urdu, and Urdu food search queries into structured JSON search hints for a food marketplace. Never invent restaurant or dish names. Return JSON with keys: keywords (string[]), cuisineHints (string[]), dietaryHints (string[]), spicePreference ('MILD'|'MEDIUM'|'HOT'|null), maxPriceCents (number|null), correctedQuery (string|null).",
      prompt: `Extract search intent from query: "${options.q}". Detected language: ${baseIntent.detectedLanguage}. Existing terms: ${baseIntent.expandedKeywords.join(", ")}.`,
      cacheKey: `nl-search:${options.q.toLowerCase()}`,
      userId: context.viewerUserId,
      clientIp: context.clientIp,
      validator: validateAiExpansion
    });
    if (aiResult.ok && aiResult.data) {
      aiExpansion = aiResult.data;
      aiUsed = true;
    }
  }

  const effectiveMaxPriceCents = options.maxPriceCents ?? baseIntent.maxPriceCents ?? aiExpansion?.maxPriceCents ?? null;
  const effectiveSpice = baseIntent.spicePreference ?? aiExpansion?.spicePreference ?? null;

  const searchTermsSet = new Set<string>([
    ...baseIntent.normalizedTerms,
    ...baseIntent.expandedKeywords,
    ...(aiExpansion?.keywords ?? []),
    ...(aiExpansion?.cuisineHints ?? []),
    ...(aiExpansion?.dietaryHints ?? [])
  ]);

  if (options.q) {
    const strippedRaw = options.q.toLowerCase().replace(/^[@#]+/, "").trim();
    if (strippedRaw.length >= 2) searchTermsSet.add(strippedRaw);
  }

  // Load ratings, approved restaurants, community settings, site promos, and active deals in parallel
  const baseRestFilter = {
    status: { $in: [...PUBLIC_RESTAURANT_STATUSES] },
    ...(options.restaurantId ? { _id: options.restaurantId } : {})
  };
  const eligibilityByRestaurantId = new Map<string, EligibilityMatch>();
  const [ratingMap, allApprovedRestaurants, allMenuItemsRaw, communitySettings, siteSettings] = await Promise.all([
    loadRestaurantRatingMap(),
    options.coords
      ? findEligibleRestaurantsNearPoint(options.coords, baseRestFilter).then((matches) =>
          matches.map((m) => {
            eligibilityByRestaurantId.set(m.restaurant._id.toString(), m.eligibility);
            return m.restaurant;
          })
        )
      : Restaurant.find(baseRestFilter)
          .select("_id name description address cuisineCategory operatingHours deliveryCoverageKm status isAvailable location branches createdAt logo.documentId logo.mimeType coverImage.documentId coverImage.mimeType")
          .lean(),
    MenuItem.find({
      ...(options.restaurantId ? { restaurantId: options.restaurantId } : {})
    })
      .select("_id restaurantId name description category price isAvailable stockQuantity ingredients cuisineTags dietaryTags spiceLevel image.imageId createdAt")
      .lean(),
    CommunitySettings.findOne({ key: "default" }).lean(),
    SiteSettings.findOne({ key: "homepage" }).select("promotions").lean()
  ]);

  const restaurantById = new Map<string, any>();
  for (const r of allApprovedRestaurants) {
    restaurantById.set(r._id.toString(), r);
  }

  // Filter menu items to only those belonging to approved restaurants
  const approvedMenuItems = allMenuItemsRaw.filter((item) => restaurantById.has(item.restaurantId.toString()));

  // Build dynamic vocabulary for fuzzy typo detection ("Did you mean")
  const vocabulary: string[] = [];
  for (const r of allApprovedRestaurants) {
    vocabulary.push(r.name);
    if (r.cuisineCategory) vocabulary.push(r.cuisineCategory);
  }
  for (const item of approvedMenuItems) {
    vocabulary.push(item.name);
    if (item.category) vocabulary.push(item.category);
    for (const tag of item.cuisineTags ?? []) vocabulary.push(tag);
    for (const tag of item.dietaryTags ?? []) vocabulary.push(tag);
  }
  const fuzzyMatches = options.q
    ? findFuzzyVocabularyMatches(baseIntent.normalizedTerms, vocabulary, 2)
    : [];
  for (const f of fuzzyMatches) searchTermsSet.add(f);

  const searchTerms = [...searchTermsSet].filter((t) => t.length >= 2).slice(0, 24);
  const queryActive = options.q.length > 0;

  // 1. Restaurants
  const cuisineLower = options.cuisine.toLowerCase();
  const matchedRestaurants = allApprovedRestaurants
    .filter((r) => {
      const available = r.isAvailable !== false;
      if (options.availableOnly && !available) return false;
      if (cuisineLower && !String(r.cuisineCategory ?? "").toLowerCase().includes(cuisineLower)) return false;
      const ratingStats = ratingMap.get(r._id.toString());
      if (options.minRating !== null && (!ratingStats || ratingStats.averageRating < options.minRating)) return false;
      return true;
    })
    .map((r) => {
      const ratingStats = ratingMap.get(r._id.toString()) ?? { averageRating: 0, reviewCount: 0 };
      const score = queryActive
        ? computeTextScore(
            [
              { text: r.name, weight: 5 },
              { text: r.cuisineCategory ?? "", weight: 4 },
              { text: r.description ?? "", weight: 2 },
              { text: r.address ?? "", weight: 1.5 }
            ],
            options.q,
            searchTerms
          )
        : 1;
      return {
        record: r,
        ratingStats,
        score
      };
    })
    .filter((entry) => !queryActive || entry.score > 0);

  // 2. Dishes (Menu items)
  const categoryLower = options.category.toLowerCase();
  const dietaryLower = options.dietary.toLowerCase();

  const matchedDishes = approvedMenuItems
    .filter((item) => {
      const rest = restaurantById.get(item.restaurantId.toString());
      if (!rest) return false;
      const restAvailable = rest.isAvailable !== false;
      const itemAvailable =
        item.isAvailable === true && (item.stockQuantity === null || item.stockQuantity === undefined || item.stockQuantity > 0);

      if (options.availableOnly && (!restAvailable || !itemAvailable)) return false;
      if (cuisineLower) {
        const restCuisine = String(rest.cuisineCategory ?? "").toLowerCase();
        const tags = (item.cuisineTags ?? []).map((t: string) => t.toLowerCase());
        if (!restCuisine.includes(cuisineLower) && !tags.some((t: string) => t.includes(cuisineLower))) return false;
      }
      if (categoryLower && !String(item.category ?? "").toLowerCase().includes(categoryLower)) return false;
      if (dietaryLower) {
        const dTags = (item.dietaryTags ?? []).map((t: string) => t.toLowerCase());
        if (!dTags.some((t: string) => t.includes(dietaryLower))) return false;
      }
      if (options.minPriceCents !== null && item.price < options.minPriceCents) return false;
      if (effectiveMaxPriceCents !== null && item.price > effectiveMaxPriceCents) return false;
      const ratingStats = ratingMap.get(rest._id.toString());
      if (options.minRating !== null && (!ratingStats || ratingStats.averageRating < options.minRating)) return false;
      return true;
    })
    .map((item) => {
      const rest = restaurantById.get(item.restaurantId.toString())!;
      const ratingStats = ratingMap.get(rest._id.toString()) ?? { averageRating: 0, reviewCount: 0 };
      let score = queryActive
        ? computeTextScore(
            [
              { text: item.name, weight: 5 },
              { text: item.category ?? "", weight: 3.5 },
              { text: (item.cuisineTags ?? []).join(" "), weight: 3 },
              { text: (item.dietaryTags ?? []).join(" "), weight: 3 },
              { text: (item.ingredients ?? []).join(" "), weight: 2.5 },
              { text: item.description ?? "", weight: 2 },
              { text: rest.name, weight: 2 }
            ],
            options.q,
            searchTerms
          )
        : 1;
      if (effectiveSpice && item.spiceLevel === effectiveSpice && score > 0) {
        score += 2;
      }
      return { item, restaurant: rest, ratingStats, score };
    })
    .filter((entry) => !queryActive || entry.score > 0);

  // Also promote restaurants whose dishes matched strongly when the restaurant name didn't match directly
  const existingRestIds = new Set(matchedRestaurants.map((e) => e.record._id.toString()));
  if (queryActive) {
    for (const dishEntry of matchedDishes) {
      const rid = dishEntry.restaurant._id.toString();
      if (existingRestIds.has(rid)) continue;
      if (options.availableOnly && dishEntry.restaurant.isAvailable === false) continue;
      if (cuisineLower && !String(dishEntry.restaurant.cuisineCategory ?? "").toLowerCase().includes(cuisineLower)) continue;
      if (options.minRating !== null && dishEntry.ratingStats.averageRating < options.minRating) continue;
      existingRestIds.add(rid);
      matchedRestaurants.push({
        record: dishEntry.restaurant,
        ratingStats: dishEntry.ratingStats,
        score: Math.max(1, dishEntry.score * 0.45)
      });
    }
  }

  // Sort Restaurants & Dishes
  matchedRestaurants.sort((a, b) => {
    if (options.sort === "rating" || options.sort === "popular") {
      return (
        b.ratingStats.averageRating - a.ratingStats.averageRating ||
        b.ratingStats.reviewCount - a.ratingStats.reviewCount ||
        b.score - a.score
      );
    }
    if (options.sort === "newest") {
      return new Date(b.record.createdAt).getTime() - new Date(a.record.createdAt).getTime();
    }
    return b.score - a.score || b.ratingStats.averageRating - a.ratingStats.averageRating || a.record.name.localeCompare(b.record.name);
  });

  matchedDishes.sort((a, b) => {
    if (options.sort === "price-low" || (options.sort === "relevance" && baseIntent.wantsCheapest)) {
      return a.item.price - b.item.price || b.score - a.score;
    }
    if (options.sort === "price-high") {
      return b.item.price - a.item.price || b.score - a.score;
    }
    if (options.sort === "rating") {
      return b.ratingStats.averageRating - a.ratingStats.averageRating || b.score - a.score;
    }
    if (options.sort === "newest") {
      return new Date(b.item.createdAt).getTime() - new Date(a.item.createdAt).getTime();
    }
    return b.score - a.score || b.ratingStats.averageRating - a.ratingStats.averageRating || a.item.price - b.item.price;
  });

  // 3. Categories & Cuisines (derived from real DB records)
  const categoryFacetMap = new Map<
    string,
    { id: string; name: string; kind: "CUISINE" | "CATEGORY"; restaurantIds: Set<string>; dishCount: number }
  >();
  for (const r of allApprovedRestaurants) {
    if (r.cuisineCategory) {
      const key = `CUISINE:${r.cuisineCategory.trim().toLowerCase()}`;
      if (!categoryFacetMap.has(key)) {
        categoryFacetMap.set(key, {
          id: key,
          name: r.cuisineCategory.trim(),
          kind: "CUISINE",
          restaurantIds: new Set(),
          dishCount: 0
        });
      }
      categoryFacetMap.get(key)!.restaurantIds.add(r._id.toString());
    }
  }
  for (const item of approvedMenuItems) {
    if (item.category) {
      const key = `CATEGORY:${item.category.trim().toLowerCase()}`;
      if (!categoryFacetMap.has(key)) {
        categoryFacetMap.set(key, {
          id: key,
          name: item.category.trim(),
          kind: "CATEGORY",
          restaurantIds: new Set(),
          dishCount: 0
        });
      }
      const entry = categoryFacetMap.get(key)!;
      entry.restaurantIds.add(item.restaurantId.toString());
      entry.dishCount += 1;
    }
    for (const cTag of item.cuisineTags ?? []) {
      const cleanTag = String(cTag).trim();
      if (!cleanTag) continue;
      const key = `CUISINE:${cleanTag.toLowerCase()}`;
      if (!categoryFacetMap.has(key)) {
        categoryFacetMap.set(key, {
          id: key,
          name: cleanTag,
          kind: "CUISINE",
          restaurantIds: new Set(),
          dishCount: 0
        });
      }
      const entry = categoryFacetMap.get(key)!;
      entry.restaurantIds.add(item.restaurantId.toString());
      entry.dishCount += 1;
    }
  }

  const matchedCategories = [...categoryFacetMap.values()]
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      restaurantCount: entry.restaurantIds.size,
      dishCount: entry.dishCount,
      score: queryActive ? computeTextScore([{ text: entry.name, weight: 4 }], options.q, searchTerms) : entry.dishCount + entry.restaurantIds.size
    }))
    .filter((entry) => !queryActive || entry.score > 0)
    .sort((a, b) => b.score - a.score || b.dishCount - a.dishCount || a.name.localeCompare(b.name));

  // 4. Ingredients & Dietary Tags (derived from real DB menu items)
  const ingredientMap = new Map<
    string,
    { id: string; name: string; kind: "INGREDIENT" | "DIETARY"; dishCount: number; sampleDishes: string[] }
  >();
  for (const item of approvedMenuItems) {
    if (options.availableOnly && !item.isAvailable) continue;
    for (const ing of item.ingredients ?? []) {
      const clean = String(ing).trim();
      if (!clean) continue;
      const key = `INGREDIENT:${clean.toLowerCase()}`;
      if (!ingredientMap.has(key)) {
        ingredientMap.set(key, { id: key, name: clean, kind: "INGREDIENT", dishCount: 0, sampleDishes: [] });
      }
      const entry = ingredientMap.get(key)!;
      entry.dishCount += 1;
      if (entry.sampleDishes.length < 3 && !entry.sampleDishes.includes(item.name)) entry.sampleDishes.push(item.name);
    }
    for (const diet of item.dietaryTags ?? []) {
      const clean = String(diet).trim();
      if (!clean) continue;
      const key = `DIETARY:${clean.toLowerCase()}`;
      if (!ingredientMap.has(key)) {
        ingredientMap.set(key, { id: key, name: clean, kind: "DIETARY", dishCount: 0, sampleDishes: [] });
      }
      const entry = ingredientMap.get(key)!;
      entry.dishCount += 1;
      if (entry.sampleDishes.length < 3 && !entry.sampleDishes.includes(item.name)) entry.sampleDishes.push(item.name);
    }
  }

  const matchedIngredients = [...ingredientMap.values()]
    .map((entry) => ({
      ...entry,
      score: queryActive ? computeTextScore([{ text: entry.name, weight: 4 }], options.q, searchTerms) : entry.dishCount
    }))
    .filter((entry) => !queryActive || entry.score > 0)
    .sort((a, b) => b.score - a.score || b.dishCount - a.dishCount || a.name.localeCompare(b.name));

  // 5, 6, 7. Community Posts, Public Profiles, Hashtags (STRICT PRIVACY & MODERATION GUARD)
  const communityVisible = communitySettings?.publicFeedVisible !== false && !communitySettings?.maintenanceMode;
  const blockedHashtags = new Set((communitySettings?.blockedHashtags ?? []).map((t: string) => t.toLowerCase()));

  let matchedProfiles: Array<{
    id: string;
    username: string;
    displayName: string;
    bio: string;
    communityRole: string;
    avatarUrl: string | null;
    followersCount: number;
    postsCount: number;
    linkedRestaurantId: string | null;
    score: number;
  }> = [];
  let matchedPosts: Array<{
    id: string;
    caption: string;
    hashtags: string[];
    taggedRestaurantId: string | null;
    taggedRestaurantName: string | null;
    images: Array<{ url: string; thumbnailUrl: string }>;
    likesCount: number;
    commentsCount: number;
    createdAt: Date;
    author: { displayName: string; username: string; communityRole: string; avatarUrl: string | null } | null;
    score: number;
  }> = [];
  let matchedHashtags: Array<{
    id: string;
    tag: string;
    postsCount: number;
    isFeatured: boolean;
    isTrendingPinned: boolean;
    score: number;
  }> = [];

  if (communityVisible) {
    const regexClauses = searchTerms.map((t) => new RegExp(escapeRegex(t.replace(/^[@#]+/, "")), "i"));
    const [activeProfilesRaw, candidatePostsRaw, activeHashtagsRaw] = await Promise.all([
      CommunityProfile.find({ status: "ACTIVE" })
        .select("_id userId username displayName bio communityRole avatarUrl followersCount postsCount linkedRestaurantId")
        .lean(),
      CommunityPost.find({
        status: "PUBLISHED",
        ...(regexClauses.length
          ? { $or: [{ caption: { $in: regexClauses } }, { hashtags: { $in: regexClauses } }] }
          : {})
      })
        .sort({ isFeatured: -1, likesCount: -1, createdAt: -1 })
        .limit(80)
        .select("_id authorId authorProfileId caption hashtags taggedRestaurantId images likesCount commentsCount createdAt")
        .lean(),
      CommunityHashtag.find({ status: "ACTIVE" })
        .sort({ isTrendingPinned: -1, isFeatured: -1, postsCount: -1 })
        .limit(80)
        .select("_id tag postsCount isFeatured isTrendingPinned")
        .lean()
    ]);

    // Verify linked User accounts are ACTIVE (never expose suspended/deleted user profiles or posts)
    const userIds = activeProfilesRaw.map((p) => p.userId);
    const activeUsers = userIds.length
      ? await User.find({ _id: { $in: userIds }, status: "ACTIVE" }).select("_id").lean()
      : [];
    const activeUserIdSet = new Set(activeUsers.map((u) => u._id.toString()));
    const activeProfileMap = new Map<string, any>();

    for (const p of activeProfilesRaw) {
      if (!activeUserIdSet.has(p.userId.toString())) continue;
      activeProfileMap.set(p._id.toString(), p);
    }

    matchedProfiles = [...activeProfileMap.values()]
      .map((p) => ({
        id: p._id.toString(),
        username: p.username,
        displayName: p.displayName,
        bio: p.bio ?? "",
        communityRole: p.communityRole,
        avatarUrl: p.avatarUrl ?? null,
        followersCount: p.followersCount ?? 0,
        postsCount: p.postsCount ?? 0,
        linkedRestaurantId: p.linkedRestaurantId ? p.linkedRestaurantId.toString() : null,
        score: queryActive
          ? computeTextScore(
              [
                { text: p.username, weight: 5 },
                { text: p.displayName, weight: 5 },
                { text: p.bio ?? "", weight: 2 },
                { text: p.communityRole, weight: 1.5 }
              ],
              options.q,
              searchTerms
            )
          : (p.followersCount ?? 0) + 1
      }))
      .filter((p) => !queryActive || p.score > 0)
      .sort((a, b) => {
        if (options.sort === "popular") return b.followersCount - a.followersCount;
        return b.score - a.score || b.followersCount - a.followersCount;
      });

    matchedPosts = candidatePostsRaw
      .filter((post) => {
        if (!activeProfileMap.has(post.authorProfileId.toString())) return false;
        const postTags = (post.hashtags ?? []).map((t: string) => t.toLowerCase());
        if (postTags.some((t: string) => blockedHashtags.has(t))) return false;
        return true;
      })
      .map((post) => {
        const author = activeProfileMap.get(post.authorProfileId.toString())!;
        const taggedRest = post.taggedRestaurantId ? restaurantById.get(post.taggedRestaurantId.toString()) : null;
        return {
          id: post._id.toString(),
          caption: post.caption ?? "",
          hashtags: post.hashtags ?? [],
          taggedRestaurantId: post.taggedRestaurantId ? post.taggedRestaurantId.toString() : null,
          taggedRestaurantName: taggedRest ? taggedRest.name : null,
          images: (post.images ?? []).map((img: any) => ({ url: img.url, thumbnailUrl: img.thumbnailUrl })),
          likesCount: post.likesCount ?? 0,
          commentsCount: post.commentsCount ?? 0,
          createdAt: post.createdAt,
          author: {
            displayName: author.displayName,
            username: author.username,
            communityRole: author.communityRole,
            avatarUrl: author.avatarUrl ?? null
          },
          score: queryActive
            ? computeTextScore(
                [
                  { text: post.caption ?? "", weight: 4 },
                  { text: (post.hashtags ?? []).join(" "), weight: 4 },
                  { text: taggedRest?.name ?? "", weight: 2.5 },
                  { text: author.displayName, weight: 1.5 }
                ],
                options.q,
                searchTerms
              )
            : (post.likesCount ?? 0) + 1
        };
      })
      .filter((post) => !queryActive || post.score > 0)
      .sort((a, b) => {
        if (options.sort === "newest") return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        if (options.sort === "popular") return b.likesCount - a.likesCount;
        return b.score - a.score || b.likesCount - a.likesCount;
      });

    matchedHashtags = activeHashtagsRaw
      .filter((h) => !blockedHashtags.has(String(h.tag).toLowerCase()))
      .map((h) => ({
        id: h._id.toString(),
        tag: h.tag,
        postsCount: h.postsCount ?? 0,
        isFeatured: Boolean(h.isFeatured),
        isTrendingPinned: Boolean(h.isTrendingPinned),
        score: queryActive
          ? computeTextScore([{ text: h.tag, weight: 5 }], options.q.replace(/^#/, ""), searchTerms)
          : (h.postsCount ?? 0) + (h.isTrendingPinned ? 50 : 0)
      }))
      .filter((h) => !queryActive || h.score > 0)
      .sort((a, b) => b.score - a.score || b.postsCount - a.postsCount);
  }

  // 8. Promotional Offers (Active restaurant deals + homepage promo banners)
  const now = new Date();
  const activeDealsRaw = await PromotionalDeal.find({
    status: "ACTIVE",
    startsAt: { $lte: now },
    $or: [{ endsAt: null }, { endsAt: { $gte: now } }],
    ...(options.restaurantId ? { restaurantId: options.restaurantId } : {})
  })
    .sort({ discountPercent: -1, createdAt: -1 })
    .lean();

  const matchedDeals = activeDealsRaw
    .filter((d) => restaurantById.has(d.restaurantId.toString()))
    .map((d) => {
      const rest = restaurantById.get(d.restaurantId.toString())!;
      return {
        id: d._id.toString(),
        source: "DEAL" as const,
        title: d.title,
        description: d.description ?? "",
        badgeText: d.badgeText ?? "DEAL",
        discountPercent: d.discountPercent ?? 0,
        restaurantId: d.restaurantId.toString(),
        restaurantName: rest.name,
        linkUrl: `/restaurants/${d.restaurantId.toString()}`,
        score: queryActive
          ? computeTextScore(
              [
                { text: d.title, weight: 5 },
                { text: d.description ?? "", weight: 3 },
                { text: d.badgeText ?? "", weight: 2 },
                { text: rest.name, weight: 3 },
                { text: rest.cuisineCategory ?? "", weight: 2 }
              ],
              options.q,
              searchTerms
            )
          : (d.discountPercent ?? 0) + 1
      };
    })
    .filter((d) => !queryActive || d.score > 0);

  const homepagePromos = !options.restaurantId
    ? ((siteSettings as any)?.promotions ?? [])
        .map((p: any) => ({
          id: `promo-${p.id}`,
          source: "HOMEPAGE_PROMOTION" as const,
          title: p.altText,
          description: "Featured BiteWay promotion",
          badgeText: "PROMO",
          discountPercent: 0,
          restaurantId: null as string | null,
          restaurantName: null as string | null,
          linkUrl: p.linkUrl || "/menu",
          score: queryActive ? computeTextScore([{ text: p.altText ?? "", weight: 4 }], options.q, searchTerms) : 1
        }))
        .filter((p: any) => !queryActive || p.score > 0)
    : [];

  const matchedOffers = [...matchedDeals, ...homepagePromos].sort((a, b) => b.score - a.score || b.discountPercent - a.discountPercent);

  const counts = {
    restaurants: matchedRestaurants.length,
    dishes: matchedDishes.length,
    categories: matchedCategories.length,
    ingredients: matchedIngredients.length,
    posts: matchedPosts.length,
    profiles: matchedProfiles.length,
    hashtags: matchedHashtags.length,
    offers: matchedOffers.length,
    total:
      matchedRestaurants.length +
      matchedDishes.length +
      matchedCategories.length +
      matchedIngredients.length +
      matchedPosts.length +
      matchedProfiles.length +
      matchedHashtags.length +
      matchedOffers.length
  };

  const paginateList = <T>(arr: T[], scopeMatch: boolean) => {
    if (options.type === "all") return arr.slice(0, options.limit);
    if (!scopeMatch) return [];
    return arr.slice(options.skip, options.skip + options.limit);
  };

  const activeTotalForScope =
    options.type === "all"
      ? counts.total
      : counts[options.type];

  const totalPages = Math.max(1, Math.ceil(activeTotalForScope / options.limit));

  if (options.q && options.page === 1) {
    await recordSearchLog(options.q, baseIntent, options.type, counts.total, context.viewerUserId);
  }

  return {
    query: options.q,
    scope: options.type,
    sort: options.sort,
    detectedLanguage: baseIntent.detectedLanguage,
    didYouMean: aiExpansion?.correctedQuery ?? (fuzzyMatches.length ? fuzzyMatches[0] : null),
    appliedHints: {
      aiEnhanced: aiUsed,
      maxPriceCents: effectiveMaxPriceCents,
      spicePreference: effectiveSpice,
      typoMatches: fuzzyMatches,
      wantsCheapest: baseIntent.wantsCheapest
    },
    counts,
    pagination: {
      page: options.page,
      limit: options.limit,
      total: activeTotalForScope,
      totalPages,
      hasNextPage: options.page < totalPages,
      hasPreviousPage: options.page > 1
    },
    results: {
      restaurants: paginateList(matchedRestaurants, options.type === "restaurants").map(({ record, ratingStats }) => ({
        _id: record._id.toString(),
        name: record.name,
        description: record.description ?? null,
        address: record.address,
        cuisineCategory: record.cuisineCategory ?? null,
        operatingHours: record.operatingHours ?? null,
        status: record.status,
        isAvailable: record.isAvailable !== false,
        averageRating: ratingStats.reviewCount > 0 ? ratingStats.averageRating : null,
        reviewCount: ratingStats.reviewCount,
        logoUrl: restaurantImageUrl(record, "logo"),
        coverImageUrl: restaurantImageUrl(record, "cover")
      })),
      dishes: paginateList(matchedDishes, options.type === "dishes").map(({ item, restaurant, ratingStats }) => ({
        restaurant: {
          id: restaurant._id.toString(),
          name: restaurant.name,
          description: restaurant.description ?? null,
          address: restaurant.address,
          cuisineCategory: restaurant.cuisineCategory ?? null,
          operatingHours: restaurant.operatingHours ?? null,
          status: restaurant.status,
          isAvailable: restaurant.isAvailable !== false,
          averageRating: ratingStats.reviewCount > 0 ? ratingStats.averageRating : null,
          reviewCount: ratingStats.reviewCount,
          logoUrl: restaurantImageUrl(restaurant, "logo"),
          coverImageUrl: restaurantImageUrl(restaurant, "cover")
        },
        item: {
          id: item._id.toString(),
          name: item.name,
          description: item.description ?? null,
          category: item.category ?? null,
          price: item.price,
          isAvailable:
            item.isAvailable === true && (item.stockQuantity === null || item.stockQuantity === undefined || item.stockQuantity > 0),
          stockQuantity: item.stockQuantity ?? null,
          ingredients: item.ingredients ?? [],
          cuisineTags: item.cuisineTags ?? [],
          dietaryTags: item.dietaryTags ?? [],
          spiceLevel: item.spiceLevel ?? null,
          imageUrl: item.image?.imageId ? `/api/restaurants/${restaurant._id}/menu-images/${item.image.imageId}` : null,
          selectedOptions: []
        }
      })),
      categories: paginateList(matchedCategories, options.type === "categories").map(({ score: _s, ...c }) => c),
      ingredients: paginateList(matchedIngredients, options.type === "ingredients").map(({ score: _s, ...i }) => i),
      posts: paginateList(matchedPosts, options.type === "posts").map(({ score: _s, ...p }) => p),
      profiles: paginateList(matchedProfiles, options.type === "profiles").map(({ score: _s, ...p }) => p),
      hashtags: paginateList(matchedHashtags, options.type === "hashtags").map(({ score: _s, ...h }) => h),
      offers: paginateList(matchedOffers, options.type === "offers").map(({ score: _s, ...o }) => o)
    }
  };
}

export async function getSearchSuggestions(
  rawQueryParams: unknown,
  context: { viewerUserId?: string | null } = {}
) {
  if (typeof rawQueryParams !== "object" || rawQueryParams === null || Array.isArray(rawQueryParams)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Query parameters must be key-value pairs.");
  }
  if (hasSuspiciousNoSqlOperators(rawQueryParams)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Query parameters contain invalid characters.");
  }

  const flags = await getPlatformFeatureFlags();
  if (!flags.globalSearchEnabled) {
    return {
      query: "",
      didYouMean: null,
      suggestions: [],
      recent: [],
      trending: []
    };
  }

  const qObj = rawQueryParams as Record<string, unknown>;
  const q = sanitizePlainText(typeof qObj.q === "string" ? qObj.q : "", 100);
  const intent = normalizeSearchQuery(q);
  const cleanQuery = q.replace(/^[@#]+/, "");
  const coords = parseOptionalQueryCoordinates({
    latitude: qObj.latitude,
    longitude: qObj.longitude
  });

  const [approvedRestaurants, communitySettings, trendingLogs, userRecentLogs] = await Promise.all([
    coords
      ? findEligibleRestaurantsNearPoint(coords, { status: { $in: [...PUBLIC_RESTAURANT_STATUSES] } }).then((matches) =>
          matches.map((m) => m.restaurant)
        )
      : Restaurant.find({ status: { $in: [...PUBLIC_RESTAURANT_STATUSES] } }).select("_id name cuisineCategory isAvailable").lean(),
    CommunitySettings.findOne({ key: "default" }).select("publicFeedVisible maintenanceMode blockedHashtags").lean(),
    SearchQueryLog.find({ userId: null, lastResultCount: { $gt: 0 } })
      .sort({ hitCount: -1, lastSearchedAt: -1 })
      .limit(8)
      .select("displayQuery hitCount")
      .lean(),
    context.viewerUserId && mongoose.Types.ObjectId.isValid(context.viewerUserId)
      ? SearchQueryLog.find({ userId: new mongoose.Types.ObjectId(context.viewerUserId) })
          .sort({ lastSearchedAt: -1 })
          .limit(8)
          .select("displayQuery lastSearchedAt")
          .lean()
      : Promise.resolve([])
  ]);

  const approvedIds = approvedRestaurants.map((r) => r._id);
  const communityVisible = communitySettings?.publicFeedVisible !== false && !communitySettings?.maintenanceMode;
  const blockedHashtags = new Set((communitySettings?.blockedHashtags ?? []).map((t: string) => t.toLowerCase()));

  const regexList = (cleanQuery
    ? [...new Set([cleanQuery, ...intent.normalizedTerms, ...intent.expandedKeywords.slice(0, 5)])]
    : []
  )
    .filter((t) => t.length >= 1)
    .map((t) => new RegExp(t.length === 1 ? `^${escapeRegex(t)}` : escapeRegex(t), "i"));

  const [matchingDishes, matchingHashtags, matchingProfiles, matchingDeals, fallbackHashtags] = await Promise.all([
    regexList.length
      ? MenuItem.find({
          restaurantId: { $in: approvedIds },
          isAvailable: true,
          $or: [
            { name: { $in: regexList } },
            { category: { $in: regexList } },
            { ingredients: { $in: regexList } },
            { dietaryTags: { $in: regexList } }
          ]
        })
          .limit(6)
          .select("name category restaurantId")
          .lean()
      : Promise.resolve([]),
    communityVisible && regexList.length
      ? CommunityHashtag.find({ status: "ACTIVE", tag: { $in: regexList } })
          .sort({ postsCount: -1 })
          .limit(4)
          .select("tag postsCount")
          .lean()
      : Promise.resolve([]),
    communityVisible && regexList.length
      ? CommunityProfile.find({
          status: "ACTIVE",
          $or: [{ username: { $in: regexList } }, { displayName: { $in: regexList } }]
        })
          .sort({ followersCount: -1 })
          .limit(4)
          .select("userId username displayName communityRole")
          .lean()
      : Promise.resolve([]),
    regexList.length
      ? PromotionalDeal.find({
          status: "ACTIVE",
          restaurantId: { $in: approvedIds },
          $or: [{ title: { $in: regexList } }, { badgeText: { $in: regexList } }]
        })
          .limit(3)
          .select("title restaurantId discountPercent")
          .lean()
      : Promise.resolve([]),
    communityVisible
      ? CommunityHashtag.find({ status: "ACTIVE" })
          .sort({ isTrendingPinned: -1, postsCount: -1 })
          .limit(6)
          .select("tag postsCount")
          .lean()
      : Promise.resolve([])
  ]);

  // Verify profile user accounts are ACTIVE
  const activeProfileUsers = matchingProfiles.length
    ? await User.find({ _id: { $in: matchingProfiles.map((p) => p.userId) }, status: "ACTIVE" }).select("_id").lean()
    : [];
  const activeProfileUserSet = new Set(activeProfileUsers.map((u) => u._id.toString()));

  const suggestions: Array<{ label: string; type: string; query: string; subtitle?: string; href: string }> = [];
  const seen = new Set<string>();
  const pushSuggestion = (item: { label: string; type: string; query: string; subtitle?: string; href: string }) => {
    const key = `${item.type}:${item.label.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    suggestions.push(item);
  };

  if (regexList.length) {
    for (const r of approvedRestaurants) {
      if (regexList.some((re) => re.test(r.name) || (r.cuisineCategory && re.test(r.cuisineCategory)))) {
        pushSuggestion({
          label: r.name,
          type: "restaurant",
          query: r.name,
          subtitle: r.cuisineCategory ?? "Restaurant",
          href: `/restaurants/${r._id.toString()}`
        });
      }
      if (r.cuisineCategory && regexList.some((re) => re.test(r.cuisineCategory!))) {
        pushSuggestion({
          label: r.cuisineCategory,
          type: "cuisine",
          query: r.cuisineCategory,
          subtitle: "Cuisine",
          href: `/search?q=${encodeURIComponent(r.cuisineCategory)}&cuisine=${encodeURIComponent(r.cuisineCategory)}`
        });
      }
      if (suggestions.length >= 6) break;
    }

    for (const d of matchingDishes) {
      pushSuggestion({
        label: d.name,
        type: "dish",
        query: d.name,
        subtitle: d.category ?? "Dish",
        href: `/search?q=${encodeURIComponent(d.name)}&type=dishes`
      });
    }

    for (const deal of matchingDeals) {
      pushSuggestion({
        label: deal.title,
        type: "offer",
        query: deal.title,
        subtitle: `${deal.discountPercent}% off deal`,
        href: `/restaurants/${deal.restaurantId.toString()}`
      });
    }

    for (const p of matchingProfiles) {
      if (!activeProfileUserSet.has(p.userId.toString())) continue;
      pushSuggestion({
        label: `${p.displayName} (@${p.username})`,
        type: "profile",
        query: p.username,
        subtitle: p.communityRole,
        href: `/community/profile/${encodeURIComponent(p.username)}`
      });
    }

    for (const h of matchingHashtags) {
      if (blockedHashtags.has(h.tag.toLowerCase())) continue;
      pushSuggestion({
        label: `#${h.tag}`,
        type: "hashtag",
        query: `#${h.tag}`,
        subtitle: `${h.postsCount} posts`,
        href: `/community/hashtags/${encodeURIComponent(h.tag)}`
      });
    }
  }

  // Fuzzy correction hint for suggestions dropdown
  const fallbackDishVocab =
    cleanQuery.length >= 3 && matchingDishes.length === 0 && approvedIds.length > 0
      ? await MenuItem.find({ restaurantId: { $in: approvedIds }, isAvailable: true })
          .limit(60)
          .select("name category")
          .lean()
      : [];
  const vocab = approvedRestaurants
    .map((r) => r.name)
    .concat(matchingDishes.map((d) => d.name))
    .concat(fallbackDishVocab.map((d) => d.name));
  const fuzzy = q ? findFuzzyVocabularyMatches(intent.normalizedTerms, vocab, 2) : [];

  const trendingTerms: Array<{ label: string; query: string; count?: number }> = [];
  const trendingSeen = new Set<string>();
  for (const log of trendingLogs) {
    const key = log.displayQuery.toLowerCase();
    if (!trendingSeen.has(key)) {
      trendingSeen.add(key);
      trendingTerms.push({ label: log.displayQuery, query: log.displayQuery, count: log.hitCount });
    }
  }
  for (const h of fallbackHashtags) {
    if (trendingTerms.length >= 8) break;
    if (blockedHashtags.has(h.tag.toLowerCase())) continue;
    const label = `#${h.tag}`;
    if (!trendingSeen.has(label.toLowerCase())) {
      trendingSeen.add(label.toLowerCase());
      trendingTerms.push({ label, query: label, count: h.postsCount });
    }
  }
  for (const r of approvedRestaurants) {
    if (trendingTerms.length >= 8) break;
    if (r.cuisineCategory && !trendingSeen.has(r.cuisineCategory.toLowerCase())) {
      trendingSeen.add(r.cuisineCategory.toLowerCase());
      trendingTerms.push({ label: r.cuisineCategory, query: r.cuisineCategory });
    }
  }

  return {
    query: q,
    didYouMean: fuzzy[0] ?? null,
    suggestions: suggestions.slice(0, 10),
    recent: userRecentLogs.map((r) => ({ query: r.displayQuery, searchedAt: r.lastSearchedAt })),
    trending: trendingTerms.slice(0, 8)
  };
}

export async function clearUserRecentSearches(userId: string): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new RiderError(400, "VALIDATION_ERROR", "User ID is invalid.");
  }
  await SearchQueryLog.deleteMany({ userId: new mongoose.Types.ObjectId(userId) });
}

import mongoose from "mongoose";
import { AiAssistantConversation } from "../models/AiAssistantConversation";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { PromotionalDeal } from "../models/PromotionalDeal";
import { Restaurant } from "../models/Restaurant";
import { Review } from "../models/Review";
import { assertValidObjectId, hasSuspiciousNoSqlOperators, sanitizePlainText } from "../utils/inputSanitizer";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import { generateValidatedAiJson, scrubSensitiveDataFromPrompt } from "./geminiAiService";
import { getPlatformFeatureFlags } from "./platformFeatureService";
import { detectQueryLanguage, normalizeSearchQuery } from "./searchFoundationService";
import { getPlatformConfig } from "./siteSettingsService";

export type AssistantLanguage = "english" | "roman_urdu" | "urdu";

export interface AssistantPreferencesInput {
  maxBudgetCents?: number | null;
  cuisine?: string;
  dietary?: string;
  spiceLevel?: "MILD" | "MEDIUM" | "HOT" | null;
}

export interface AssistantDishRecommendation {
  id: string;
  restaurantId: string;
  restaurantName: string;
  name: string;
  description: string | null;
  category: string | null;
  priceCents: number;
  isAvailable: boolean;
  spiceLevel: string | null;
  dietaryTags: string[];
  averageRating: number | null;
  reviewCount: number;
}

export interface AssistantRestaurantRecommendation {
  id: string;
  name: string;
  cuisineCategory: string | null;
  address: string;
  operatingHours: string | null;
  isAvailable: boolean;
  averageRating: number | null;
  reviewCount: number;
}

export interface AssistantComparison {
  kind: "DISHES" | "RESTAURANTS";
  title: string;
  items: Array<{
    id: string;
    name: string;
    subtitle: string;
    priceCents: number | null;
    averageRating: number | null;
    reviewCount: number;
    isAvailable: boolean;
    highlights: string[];
    href: string;
  }>;
}

interface AiGeneratedAssistantPayload {
  reply: string;
  recommendedDishIds: string[];
  recommendedRestaurantIds: string[];
  comparisonIds: string[];
  comparisonKind: "DISHES" | "RESTAURANTS" | null;
  comparisonTitle: string | null;
  followUps: string[];
}

const PUBLIC_RESTAURANT_STATUSES = ["APPROVED", "ACTIVE"] as const;

function detectAssistantLanguage(text: string): AssistantLanguage {
  const base = detectQueryLanguage(text);
  if (base !== "english") return base;
  const romanUrduCues = [
    "kya",
    "batao",
    "batain",
    "chahiye",
    "yaar",
    "bhai",
    "khana",
    "kitna",
    "kitni",
    "kitne",
    "milega",
    "sasta",
    "sasti",
    "behtareen",
    "qareeb",
    "order",
    "kaunsa",
    "kaunsi",
    "mazedaar",
    "teekha"
  ];
  const lower = text.toLowerCase();
  if (
    romanUrduCues.filter((cue) => new RegExp(`\\b${cue}\\b`, "i").test(lower)).length >= 2 ||
    /\b(kya|batao|batain|milega|kaunsa|kaunsi|mazedaar|behtareen)\b/i.test(lower)
  ) {
    return "roman_urdu";
  }
  return "english";
}

function isMutatingActionRequest(text: string): boolean {
  return /\b(place\s+(?:an?|my|the)\s+order|checkout\s+for\s+me|order\s+now\s+for\s+me|issue\s+(?:a\s+)?refund|refund\s+my\s+order|cancel\s+my\s+order\s+now|change\s+delivery\s+status|assign\s+rider|approve\s+restaurant|add\s+to\s+cart\s+automatically)\b/i.test(
    text
  );
}

function isComparisonIntent(text: string): boolean {
  return /\b(compare|comparison|vs|versus|better|difference|faraq|muqabla)\b/i.test(text) || /موازنہ|فرق/.test(text);
}

function isFaqIntent(text: string): boolean {
  return (
    /\b(order|orders|delivery|fee|tax|track|tracking|refund|cancel|cancellation|cod|cash|stripe|card|payment|support|hours|open|closed|faq|how\s+does|policy)\b/i.test(
      text
    ) || /آرڈر|ڈیلیوری|ادائیگی|فیس|ٹریک|منسوخ/.test(text)
  );
}

function formatMoney(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function parsePreferences(raw: unknown): AssistantPreferencesInput {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const prefs: AssistantPreferencesInput = {};
  if (obj.maxBudgetCents !== undefined && obj.maxBudgetCents !== null && obj.maxBudgetCents !== "") {
    const num = Number(obj.maxBudgetCents);
    if (!Number.isFinite(num) || num < 0 || num > 10_000_000) {
      throw new RiderError(400, "VALIDATION_ERROR", "maxBudgetCents must be a non-negative integer.", ["maxBudgetCents"]);
    }
    prefs.maxBudgetCents = Math.round(num);
  }
  if (typeof obj.cuisine === "string") prefs.cuisine = sanitizePlainText(obj.cuisine, 60);
  if (typeof obj.dietary === "string") prefs.dietary = sanitizePlainText(obj.dietary, 40);
  if (obj.spiceLevel === "MILD" || obj.spiceLevel === "MEDIUM" || obj.spiceLevel === "HOT") {
    prefs.spiceLevel = obj.spiceLevel;
  }
  return prefs;
}

function validateAiAssistantJson(raw: unknown): AiGeneratedAssistantPayload | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.reply !== "string" || obj.reply.trim().length < 2) return null;

  const strList = (val: unknown, max: number) =>
    Array.isArray(val)
      ? val
          .filter((x): x is string => typeof x === "string")
          .map((x) => sanitizePlainText(x, 80))
          .filter(Boolean)
          .slice(0, max)
      : [];

  const comparisonKind =
    obj.comparisonKind === "DISHES" || obj.comparisonKind === "RESTAURANTS" ? obj.comparisonKind : null;

  return {
    reply: sanitizePlainText(obj.reply, 2400),
    recommendedDishIds: strList(obj.recommendedDishIds, 6),
    recommendedRestaurantIds: strList(obj.recommendedRestaurantIds, 4),
    comparisonIds: strList(obj.comparisonIds, 4),
    comparisonKind,
    comparisonTitle: typeof obj.comparisonTitle === "string" ? sanitizePlainText(obj.comparisonTitle, 100) : null,
    followUps: strList(obj.followUps, 4)
  };
}

function defaultFollowUps(lang: AssistantLanguage): string[] {
  if (lang === "urdu") {
    return [
      "کم قیمت بہترین کھانے دکھائیں",
      "حلال یا مسالیدار ڈشز تجویز کریں",
      "ڈیلیوری فیس اور آرڈر کی تفصیلات بتائیں"
    ];
  }
  if (lang === "roman_urdu") {
    return [
      "Under $15 sasti aur achi dishes dikhao",
      "Top rated restaurants compare karo",
      "Delivery fee aur payment options kya hain?"
    ];
  }
  return [
    "Suggest top-rated budget meals under $15",
    "Compare popular restaurants on BiteWay",
    "What are the delivery fee, tax, and payment options?"
  ];
}

function buildDeterministicReply(params: {
  lang: AssistantLanguage;
  userMessage: string;
  dishes: AssistantDishRecommendation[];
  restaurants: AssistantRestaurantRecommendation[];
  comparison: AssistantComparison | null;
  platformCfg: { deliveryFeeCents: number; platformFeePercent: number; orderingEnabled: boolean; maintenanceMessage: string };
  userOrdersSummary: Array<{ id: string; restaurantName: string; status: string; totalAmount: number; paymentMethod: string; paymentStatus: string }>;
  activeDeals: Array<{ title: string; restaurantName: string; discountPercent: number }>;
  actionBlocked: boolean;
  effectiveBudgetCents: number | null;
}): string {
  const {
    lang,
    userMessage,
    dishes,
    restaurants,
    comparison,
    platformCfg,
    userOrdersSummary,
    activeDeals,
    actionBlocked,
    effectiveBudgetCents
  } = params;

  const lines: string[] = [];

  if (actionBlocked) {
    if (lang === "urdu") {
      lines.push(
        "میں براہِ راست آرڈر نہیں کر سکتا، رقم واپس نہیں کر سکتا، یا ڈیلیوری اسٹیٹس تبدیل نہیں کر سکتا۔ براہِ کرم اپنا آرڈر مکمل کرنے کے لیے /cart اور /checkout استعمال کریں، یا آرڈر اور سپورٹ کے لیے /orders اور /support پر جائیں۔"
      );
    } else if (lang === "roman_urdu") {
      lines.push(
        "Main khud se order place, refund, ya delivery status change nahi kar sakta. Order complete karne ke liye /cart ya /checkout use karein, aur order status ya help ke liye /orders aur /support par jayein."
      );
    } else {
      lines.push(
        "I can help you explore BiteWay menus and answers, but I cannot place orders, issue refunds, or modify delivery status directly. Please use /cart & /checkout to order, /orders to track or cancel, or /support for assistance."
      );
    }
  }

  if (isFaqIntent(userMessage)) {
    const feeStr = formatMoney(platformCfg.deliveryFeeCents);
    const orderStateStr = platformCfg.orderingEnabled
      ? lang === "urdu"
        ? "آرڈرنگ فعال ہے"
        : lang === "roman_urdu"
          ? "Ordering abhi active hai"
          : "Ordering is currently enabled"
      : `${lang === "urdu" ? "آرڈرنگ عارضی طور پر بند ہے" : lang === "roman_urdu" ? "Ordering abhi paused hai" : "Ordering is currently paused"}${platformCfg.maintenanceMessage ? ` (${platformCfg.maintenanceMessage})` : ""}`;

    if (lang === "urdu") {
      lines.push(
        `بائٹ وے (BiteWay) پالیسی اور فیس: ڈیلیوری فیس ${feeStr} ہے اور پلیٹ فارم فیس ${platformCfg.platformFeePercent}% ہے۔ ${orderStateStr}۔ ادائیگی کے لیے کیش آن ڈیلیوری (COD) اور اسٹرائپ (Stripe کارڈ) دستیاب ہیں۔`
      );
    } else if (lang === "roman_urdu") {
      lines.push(
        `BiteWay marketplace details: Delivery fee ${feeStr} hai aur platform fee ${platformCfg.platformFeePercent}% hai. ${orderStateStr}. Payment ke liye Cash on Delivery (COD) aur Stripe card dono options mojood hain.`
      );
    } else {
      lines.push(
        `BiteWay Marketplace Details: Delivery fee is ${feeStr} and platform fee is ${platformCfg.platformFeePercent}%. ${orderStateStr}. Supported payment methods are Cash on Delivery (COD) and Stripe card checkout, and live delivery status updates are tracked on /orders.`
      );
    }

    if (userOrdersSummary.length > 0) {
      const latest = userOrdersSummary[0];
      if (lang === "urdu") {
        lines.push(
          `آپ کا تازہ ترین آرڈر (${latest.restaurantName}) اس وقت "${latest.status}" حالت میں ہے، کل رقم ${formatMoney(latest.totalAmount)} (${latest.paymentMethod} - ${latest.paymentStatus}) ہے۔`
        );
      } else if (lang === "roman_urdu") {
        lines.push(
          `Aap ka latest order (${latest.restaurantName}) abhi "${latest.status}" status par hai — total ${formatMoney(latest.totalAmount)} (${latest.paymentMethod}, ${latest.paymentStatus}).`
        );
      } else {
        lines.push(
          `Your latest order at ${latest.restaurantName} is currently "${latest.status}" (Total: ${formatMoney(latest.totalAmount)}, ${latest.paymentMethod} / ${latest.paymentStatus}).`
        );
      }
    }
  }

  if (comparison && comparison.items.length >= 2) {
    const names = comparison.items.map((i) => `${i.name}${i.priceCents !== null ? ` (${formatMoney(i.priceCents)})` : ""}`).join(" vs ");
    if (lang === "urdu") {
      lines.push(`موازنہ (${comparison.title}): ${names}۔ مکمل تفصیلات نیچے موازنہ کارڈ میں موجود ہیں۔`);
    } else if (lang === "roman_urdu") {
      lines.push(`Comparison (${comparison.title}): ${names}. Poori details neeche comparison table mein dekh sakte hain.`);
    } else {
      lines.push(`Here is a live comparison of ${names} based on real BiteWay menu and review records.`);
    }
  }

  if (dishes.length > 0) {
    const topList = dishes
      .slice(0, 3)
      .map((d) => `${d.name} (${d.restaurantName}, ${formatMoney(d.priceCents)}${d.isAvailable ? "" : " - Currently Unavailable"})`)
      .join("; ");
    if (lang === "urdu") {
      lines.push(`حقیقی بائٹ وے مینو سے بہترین تجاویز: ${topList}۔`);
    } else if (lang === "roman_urdu") {
      lines.push(
        `Real BiteWay menu se aap ke liye best options${effectiveBudgetCents !== null ? ` (${formatMoney(effectiveBudgetCents)} ke andar)` : ""}: ${topList}.`
      );
    } else {
      lines.push(
        `Top matching BiteWay dishes${effectiveBudgetCents !== null ? ` within ${formatMoney(effectiveBudgetCents)}` : ""}: ${topList}.`
      );
    }
  } else if (restaurants.length > 0) {
    const restList = restaurants
      .slice(0, 3)
      .map((r) => `${r.name} (${r.cuisineCategory ?? "Food"}${r.averageRating !== null ? `, ★ ${r.averageRating}` : ""})`)
      .join("; ");
    if (lang === "urdu") {
      lines.push(`دستیاب ریسٹورنٹس: ${restList}۔`);
    } else if (lang === "roman_urdu") {
      lines.push(`Approved BiteWay restaurants: ${restList}.`);
    } else {
      lines.push(`Here are approved BiteWay restaurants matching your request: ${restList}.`);
    }
  } else if (lines.length === 0) {
    if (lang === "urdu") {
      lines.push("معذرت، اس وقت آپ کے فلٹرز کے مطابق کوئی دستیاب ڈش نہیں ملی۔ براہِ کرم بجٹ یا کھانے کی قسم تبدیل کر کے دوبارہ کوشش کریں۔");
    } else if (lang === "roman_urdu") {
      lines.push("Abhi in filters ke mutabiq koi exact dish available nahi mili. Budget ya cuisine filter adjust kar ke dobara poochein.");
    } else {
      lines.push("I could not find an available BiteWay dish matching those exact filters right now. Try broadening your budget, cuisine, or dietary preference.");
    }
  }

  if (activeDeals.length > 0 && !isFaqIntent(userMessage)) {
    const isDealQuery = /\b(deal|deals|offer|offers|discount|promo|promotion|sasta)\b/i.test(userMessage);
    const dealsToShow = isDealQuery ? activeDeals.slice(0, 5) : activeDeals.slice(0, 1);
    const summary = dealsToShow
      .map((deal) =>
        deal.discountPercent > 0
          ? `${deal.title} at ${deal.restaurantName} (${deal.discountPercent}% off)`
          : `${deal.title} at ${deal.restaurantName}`
      )
      .join("; ");
    lines.push(isDealQuery ? `Active Deals: ${summary}.` : `Active Offer: ${summary}.`);
  }

  return lines.join(" ");
}

export async function chatWithFoodAssistant(
  rawInput: unknown,
  context: { viewerUserId?: string | null; clientIp?: string | null }
) {
  if (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  if (hasSuspiciousNoSqlOperators(rawInput)) {
    throw new RiderError(400, "VALIDATION_ERROR", "Request contains invalid fields.");
  }

  const flags = await getPlatformFeatureFlags();
  if (!flags.aiFoodAssistantEnabled) {
    throw new RiderError(503, "MAINTENANCE_MODE", "AI Food Assistant is currently disabled.");
  }

  const body = rawInput as Record<string, unknown>;
  const message = sanitizePlainText(typeof body.message === "string" ? body.message : "", 1000);
  if (message.length < 2) {
    throw new RiderError(400, "VALIDATION_ERROR", "Message must be at least 2 characters.", ["message"]);
  }

  const conversationIdRaw = typeof body.conversationId === "string" ? body.conversationId.trim() : "";
  const conversationId = conversationIdRaw ? assertValidObjectId(conversationIdRaw, "conversationId") : null;
  const prefs = parsePreferences(body.preferences);

  let existingConversation: any = null;
  if (conversationId) {
    if (!context.viewerUserId) {
      throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Sign in to resume saved assistant conversations.");
    }
    existingConversation = await AiAssistantConversation.findOne({
      _id: conversationId,
      userId: new mongoose.Types.ObjectId(context.viewerUserId)
    });
    if (!existingConversation) {
      throw new RiderError(404, "NOT_FOUND", "Assistant conversation was not found.");
    }
  }

  const detectedLang = detectAssistantLanguage(message);
  const parsedIntent = normalizeSearchQuery(message);
  const effectiveBudgetCents = prefs.maxBudgetCents ?? existingConversation?.preferences?.maxBudgetCents ?? parsedIntent.maxPriceCents ?? null;
  const effectiveCuisine = (prefs.cuisine || existingConversation?.preferences?.cuisine || "").toLowerCase();
  const effectiveDietary = (prefs.dietary || existingConversation?.preferences?.dietary || "").toLowerCase();
  const effectiveSpice = prefs.spiceLevel ?? existingConversation?.preferences?.spiceLevel ?? parsedIntent.spicePreference ?? null;

  // Load strict real BiteWay data from MongoDB
  const [platformCfg, restaurantsRaw, menuItemsRaw, reviewStats, dealsRaw, userOrdersRaw] = await Promise.all([
    getPlatformConfig(),
    Restaurant.find({ status: { $in: [...PUBLIC_RESTAURANT_STATUSES] } })
      .select("_id name description address cuisineCategory operatingHours isAvailable")
      .lean(),
    MenuItem.find({})
      .select("_id restaurantId name description category price isAvailable stockQuantity ingredients cuisineTags dietaryTags spiceLevel isDeal discountPercent")
      .lean(),
    Review.aggregate<{ _id: mongoose.Types.ObjectId; avgRating: number; reviewCount: number }>([
      { $match: { status: "VISIBLE" } },
      { $group: { _id: "$restaurantId", avgRating: { $avg: "$rating" }, reviewCount: { $sum: 1 } } }
    ]),
    PromotionalDeal.find({
      status: "ACTIVE",
      paymentStatus: "PAID",
      startsAt: { $lte: new Date() },
      $or: [{ endsAt: null }, { endsAt: { $gt: new Date() } }]
    }).sort({ discountPercent: -1 }).limit(6).select("restaurantId title discountPercent").lean(),
    context.viewerUserId && mongoose.Types.ObjectId.isValid(context.viewerUserId) && isFaqIntent(message)
      ? Order.find({ customerId: new mongoose.Types.ObjectId(context.viewerUserId) })
          .sort({ createdAt: -1 })
          .limit(3)
          .select("_id restaurantId status subtotal deliveryFee platformFeeCents taxCents discountCents paymentMethod paymentStatus createdAt")
          .lean()
      : Promise.resolve([])
  ]);

  const ratingMap = new Map<string, { averageRating: number; reviewCount: number }>();
  for (const r of reviewStats) {
    if (r._id) {
      ratingMap.set(r._id.toString(), {
        averageRating: Math.round(r.avgRating * 10) / 10,
        reviewCount: r.reviewCount
      });
    }
  }

  const restaurantMap = new Map<string, any>();
  const allRestaurantsDto: AssistantRestaurantRecommendation[] = [];
  for (const r of restaurantsRaw) {
    const id = r._id.toString();
    restaurantMap.set(id, r);
    const stats = ratingMap.get(id);
    allRestaurantsDto.push({
      id,
      name: r.name,
      cuisineCategory: r.cuisineCategory ?? null,
      address: r.address,
      operatingHours: r.operatingHours ?? null,
      isAvailable: r.isAvailable !== false,
      averageRating: stats ? stats.averageRating : null,
      reviewCount: stats ? stats.reviewCount : 0
    });
  }

  const keywords = [...new Set([...parsedIntent.normalizedTerms, ...parsedIntent.expandedKeywords])].filter((t) => t.length >= 2);

  // Score and filter real dishes strictly from MongoDB
  const scoredDishes = menuItemsRaw
    .filter((item) => restaurantMap.has(item.restaurantId.toString()))
    .map((item) => {
      const rest = restaurantMap.get(item.restaurantId.toString())!;
      const available =
        rest.isAvailable !== false &&
        item.isAvailable === true &&
        (item.stockQuantity === null || item.stockQuantity === undefined || item.stockQuantity > 0);
      const stats = ratingMap.get(rest._id.toString());

      const dto: AssistantDishRecommendation = {
        id: item._id.toString(),
        restaurantId: rest._id.toString(),
        restaurantName: rest.name,
        name: item.name,
        description: item.description ?? null,
        category: item.category ?? null,
        priceCents: item.price,
        isAvailable: available,
        spiceLevel: item.spiceLevel ?? null,
        dietaryTags: item.dietaryTags ?? [],
        averageRating: stats ? stats.averageRating : null,
        reviewCount: stats ? stats.reviewCount : 0
      };

      let score = available ? 5 : 0;
      if (effectiveBudgetCents !== null) {
        if (item.price <= effectiveBudgetCents) score += 8;
        else score -= 12;
      }
      if (effectiveCuisine) {
        const restC = String(rest.cuisineCategory ?? "").toLowerCase();
        const tags = (item.cuisineTags ?? []).map((t: string) => t.toLowerCase());
        if (restC.includes(effectiveCuisine) || tags.some((t: string) => t.includes(effectiveCuisine))) score += 7;
        else score -= 6;
      }
      if (effectiveDietary) {
        const dTags = (item.dietaryTags ?? []).map((t: string) => t.toLowerCase());
        if (dTags.some((t: string) => t.includes(effectiveDietary))) score += 7;
        else score -= 6;
      }
      if (effectiveSpice) {
        if (item.spiceLevel === effectiveSpice) score += 5;
      }

      const haystack = `${item.name} ${item.description ?? ""} ${item.category ?? ""} ${(item.ingredients ?? []).join(" ")} ${(item.cuisineTags ?? []).join(" ")} ${(item.dietaryTags ?? []).join(" ")} ${rest.name} ${rest.cuisineCategory ?? ""}`.toLowerCase();
      for (const kw of keywords) {
        if (haystack.includes(kw)) score += 6;
      }
      if (parsedIntent.wantsCheapest) {
        score += Math.max(0, 5 - item.price / 500);
      }
      if (stats) score += stats.averageRating;

      return { dto, score, available };
    })
    .filter((x) => {
      if (effectiveBudgetCents !== null && x.dto.priceCents > effectiveBudgetCents) return false;
      if (effectiveCuisine) {
        const rest = restaurantMap.get(x.dto.restaurantId);
        const matchesRest = String(rest?.cuisineCategory ?? "").toLowerCase().includes(effectiveCuisine);
        const matchesTag = (rest?.cuisineTags ?? []).some((t: string) => t.toLowerCase().includes(effectiveCuisine));
        if (!matchesRest && !matchesTag && x.score < 6) return false;
      }
      if (effectiveDietary) {
        const matchesDietary = x.dto.dietaryTags.some((t) => t.toLowerCase().includes(effectiveDietary));
        if (!matchesDietary) return false;
      }
      return true;
    })
    .sort((a, b) => Number(b.available) - Number(a.available) || b.score - a.score || a.dto.priceCents - b.dto.priceCents);

  const candidateDishes = scoredDishes.slice(0, 15).map((x) => x.dto);
  const dishById = new Map(candidateDishes.map((d) => [d.id, d]));

  const scoredRestaurants = allRestaurantsDto
    .map((r) => {
      let score = r.isAvailable ? 4 : 0;
      const hay = `${r.name} ${r.cuisineCategory ?? ""} ${r.address}`.toLowerCase();
      for (const kw of keywords) {
        if (hay.includes(kw)) score += 6;
      }
      if (effectiveCuisine && String(r.cuisineCategory ?? "").toLowerCase().includes(effectiveCuisine)) score += 6;
      if (r.averageRating) score += r.averageRating;
      return { r, score };
    })
    .sort((a, b) => b.score - a.score || (b.r.averageRating ?? 0) - (a.r.averageRating ?? 0));

  const candidateRestaurants = scoredRestaurants.slice(0, 8).map((x) => x.r);
  const restaurantDtoById = new Map(allRestaurantsDto.map((r) => [r.id, r]));

  const menuDeals = menuItemsRaw
    .filter((item) => {
      const rest = restaurantMap.get(item.restaurantId.toString());
      return Boolean(rest && rest.isAvailable !== false && item.isDeal === true && item.isAvailable === true);
    })
    .map((item) => ({
      title: `${item.name} ($${(Number(item.price ?? 0) / 100).toFixed(2)})`,
      restaurantName: restaurantMap.get(item.restaurantId.toString())!.name,
      discountPercent: item.discountPercent ?? 0
    }));

  const promoDeals = dealsRaw
    .filter((d) => restaurantMap.has(d.restaurantId.toString()))
    .map((d) => ({
      title: d.title,
      restaurantName: restaurantMap.get(d.restaurantId.toString())!.name,
      discountPercent: d.discountPercent ?? 0
    }));

  const activeDeals = [...menuDeals, ...promoDeals];

  const userOrdersSummary = userOrdersRaw.map((o) => {
    const totalAmount = Math.max(
      0,
      Number(o.subtotal ?? 0) + Number(o.deliveryFee ?? 0) + Number(o.platformFeeCents ?? 0) + Number(o.taxCents ?? 0) - Number(o.discountCents ?? 0)
    );
    return {
      id: o._id.toString(),
      restaurantName: restaurantMap.get(o.restaurantId.toString())?.name ?? "BiteWay Restaurant",
      status: o.status,
      totalAmount,
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus
    };
  });

  const actionBlocked = isMutatingActionRequest(message);

  // Build strict grounded prompt for Gemini
  const groundingContext = {
    marketplacePolicy: {
      deliveryFeeCents: platformCfg.deliveryFeeCents,
      platformFeePercent: platformCfg.platformFeePercent,
      orderingEnabled: platformCfg.orderingEnabled,
      maintenanceMessage: platformCfg.maintenanceMessage,
      paymentMethods: ["Cash on Delivery (COD)", "Stripe card checkout"],
      trackingPath: "/orders",
      supportPath: "/support"
    },
    ...(userOrdersSummary.length > 0 ? { userRecentOrdersSummary: userOrdersSummary } : {}),
    activePromotions: activeDeals,
    availableRestaurants: candidateRestaurants.map((r) => ({
      id: r.id,
      name: r.name,
      cuisineCategory: r.cuisineCategory,
      isAvailable: r.isAvailable,
      averageRating: r.averageRating,
      reviewCount: r.reviewCount,
      operatingHours: r.operatingHours
    })),
    availableDishes: candidateDishes.map((d) => ({
      id: d.id,
      name: d.name,
      restaurantId: d.restaurantId,
      restaurantName: d.restaurantName,
      category: d.category,
      priceCents: d.priceCents,
      priceUsd: formatMoney(d.priceCents),
      isAvailable: d.isAvailable,
      spiceLevel: d.spiceLevel,
      dietaryTags: d.dietaryTags
    }))
  };

  const aiPrompt = scrubSensitiveDataFromPrompt(
    `User language preference: ${detectedLang} (respond naturally in this same language: English, Roman Urdu, or Urdu script).\n` +
      `Active filters: maxBudgetCents=${effectiveBudgetCents ?? "none"}, cuisine=${effectiveCuisine || "any"}, dietary=${effectiveDietary || "any"}, spice=${effectiveSpice ?? "any"}.\n` +
      `Action safety flag: ${actionBlocked ? "User asked for an action (order/refund/delivery change) — refuse to execute and explain manual UI workflow." : "Advisory only."}\n\n` +
      `User message: "${message}"\n\n` +
      `Grounded BiteWay database records (ONLY reference IDs and values present here):\n${JSON.stringify(groundingContext)}`
  );

  const aiResponse = await generateValidatedAiJson<AiGeneratedAssistantPayload>({
    feature: "FOOD_ASSISTANT",
    systemInstruction:
      "You are the BiteWay AI Food Assistant. Answer strictly using the grounded BiteWay JSON data provided. NEVER invent restaurant names, dish names, prices, ratings, or availability. NEVER execute or claim to execute orders, payments, refunds, or delivery status changes. Respond in JSON with keys: reply (string), recommendedDishIds (string[] from availableDishes), recommendedRestaurantIds (string[] from availableRestaurants), comparisonIds (string[] when comparing), comparisonKind ('DISHES'|'RESTAURANTS'|null), comparisonTitle (string|null), followUps (string[] of 2-3 helpful next prompts).",
    prompt: aiPrompt,
    userId: context.viewerUserId,
    clientIp: context.clientIp,
    validator: validateAiAssistantJson
  });

  // Strict DB hydration (discard any hallucinated IDs)
  let recommendedDishes: AssistantDishRecommendation[] = [];
  let recommendedRestaurants: AssistantRestaurantRecommendation[] = [];
  let comparison: AssistantComparison | null = null;
  let followUps: string[] = [];
  let replyText = "";
  let fallbackUsed = false;

  if (aiResponse.ok && aiResponse.data) {
    const payload = aiResponse.data;
    recommendedDishes = payload.recommendedDishIds
      .map((id) => dishById.get(id))
      .filter((d): d is AssistantDishRecommendation => Boolean(d))
      .slice(0, 4);
    recommendedRestaurants = payload.recommendedRestaurantIds
      .map((id) => restaurantDtoById.get(id))
      .filter((r): r is AssistantRestaurantRecommendation => Boolean(r))
      .slice(0, 3);

    if (payload.comparisonIds.length >= 2) {
      if (payload.comparisonKind === "RESTAURANTS") {
        const compRests = payload.comparisonIds
          .map((id) => restaurantDtoById.get(id))
          .filter((r): r is AssistantRestaurantRecommendation => Boolean(r));
        if (compRests.length >= 2) {
          comparison = {
            kind: "RESTAURANTS",
            title: payload.comparisonTitle || "Restaurant Comparison",
            items: compRests.map((r) => ({
              id: r.id,
              name: r.name,
              subtitle: r.cuisineCategory ?? "Restaurant",
              priceCents: null,
              averageRating: r.averageRating,
              reviewCount: r.reviewCount,
              isAvailable: r.isAvailable,
              highlights: [r.operatingHours ?? "Hours listed on page", r.address],
              href: `/restaurants/${r.id}`
            }))
          };
        }
      } else {
        const compDishes = payload.comparisonIds
          .map((id) => dishById.get(id))
          .filter((d): d is AssistantDishRecommendation => Boolean(d));
        if (compDishes.length >= 2) {
          comparison = {
            kind: "DISHES",
            title: payload.comparisonTitle || "Dish Comparison",
            items: compDishes.map((d) => ({
              id: d.id,
              name: d.name,
              subtitle: d.restaurantName,
              priceCents: d.priceCents,
              averageRating: d.averageRating,
              reviewCount: d.reviewCount,
              isAvailable: d.isAvailable,
              highlights: [...d.dietaryTags, ...(d.spiceLevel ? [`Spice: ${d.spiceLevel}`] : [])],
              href: `/restaurants/${d.restaurantId}`
            }))
          };
        }
      }
    }

    replyText = actionBlocked
      ? `${payload.reply}\n\nNote: For your security, BiteWay AI cannot directly place or cancel orders, process refunds, or edit your cart. Please use your Orders, Cart, or Support pages to complete that action.`
      : payload.reply;
    followUps = payload.followUps.length > 0 ? payload.followUps : defaultFollowUps(detectedLang);
  } else {
    fallbackUsed = true;
    recommendedDishes = isFaqIntent(message) && keywords.length === 0 ? candidateDishes.slice(0, 2) : candidateDishes.slice(0, 3);
    recommendedRestaurants = candidateRestaurants.slice(0, 3);

    if (isComparisonIntent(message)) {
      if (recommendedDishes.length >= 2) {
        comparison = {
          kind: "DISHES",
          title: "BiteWay Dish Comparison",
          items: recommendedDishes.slice(0, 3).map((d) => ({
            id: d.id,
            name: d.name,
            subtitle: d.restaurantName,
            priceCents: d.priceCents,
            averageRating: d.averageRating,
            reviewCount: d.reviewCount,
            isAvailable: d.isAvailable,
            highlights: [...d.dietaryTags, ...(d.spiceLevel ? [`Spice: ${d.spiceLevel}`] : [])],
            href: `/restaurants/${d.restaurantId}`
          }))
        };
      } else if (recommendedRestaurants.length >= 2) {
        comparison = {
          kind: "RESTAURANTS",
          title: "BiteWay Restaurant Comparison",
          items: recommendedRestaurants.slice(0, 3).map((r) => ({
            id: r.id,
            name: r.name,
            subtitle: r.cuisineCategory ?? "Restaurant",
            priceCents: null,
            averageRating: r.averageRating,
            reviewCount: r.reviewCount,
            isAvailable: r.isAvailable,
            highlights: [r.operatingHours ?? "See menu for hours", r.address],
            href: `/restaurants/${r.id}`
          }))
        };
      }
    }

    replyText = buildDeterministicReply({
      lang: detectedLang,
      userMessage: message,
      dishes: recommendedDishes,
      restaurants: recommendedRestaurants,
      comparison,
      platformCfg,
      userOrdersSummary,
      activeDeals,
      actionBlocked,
      effectiveBudgetCents
    });
    followUps = defaultFollowUps(detectedLang);
  }

  // Persist conversation for authenticated users
  let savedConversationId: string | null = existingConversation ? existingConversation._id.toString() : null;
  if (context.viewerUserId && mongoose.Types.ObjectId.isValid(context.viewerUserId)) {
    const nextPrefs = {
      maxBudgetCents: effectiveBudgetCents,
      cuisine: effectiveCuisine,
      dietary: effectiveDietary,
      spiceLevel: effectiveSpice
    };

    const userMsgDoc = {
      role: "user" as const,
      text: message,
      language: detectedLang,
      createdAt: new Date()
    };
    const assistantMsgDoc = {
      role: "assistant" as const,
      text: replyText,
      language: detectedLang,
      recommendedDishes,
      recommendedRestaurants,
      followUps,
      fallbackUsed,
      createdAt: new Date()
    };

    if (existingConversation) {
      existingConversation.language = detectedLang;
      existingConversation.preferences = nextPrefs;
      existingConversation.messages.push(userMsgDoc, assistantMsgDoc);
      if (existingConversation.messages.length > 40) {
        existingConversation.messages = existingConversation.messages.slice(-40);
      }
      await existingConversation.save();
    } else {
      const created = await AiAssistantConversation.create({
        userId: new mongoose.Types.ObjectId(context.viewerUserId),
        title: message.slice(0, 80),
        language: detectedLang,
        preferences: nextPrefs,
        messages: [userMsgDoc, assistantMsgDoc]
      });
      savedConversationId = created._id.toString();
    }
  }

  return {
    conversationId: savedConversationId,
    language: detectedLang,
    reply: replyText,
    recommendedDishes,
    recommendedRestaurants,
    comparison,
    followUps,
    fallbackUsed,
    actionNotice: actionBlocked
      ? "Read-only assistant: orders, refunds, and delivery updates require your direct action on BiteWay pages."
      : null,
    model: aiResponse.model
  };
}

export async function listUserAssistantConversations(userId: string) {
  assertValidObjectId(userId, "userId");
  const docs = await AiAssistantConversation.find({ userId: new mongoose.Types.ObjectId(userId) })
    .sort({ updatedAt: -1 })
    .limit(20)
    .select("_id title language updatedAt createdAt messages")
    .lean();

  return docs.map((d) => ({
    id: d._id.toString(),
    title: d.title,
    language: d.language,
    messageCount: d.messages?.length ?? 0,
    lastMessagePreview: d.messages?.length ? d.messages[d.messages.length - 1].text.slice(0, 100) : "",
    updatedAt: d.updatedAt
  }));
}

export async function getUserAssistantConversation(userId: string, conversationId: string) {
  assertValidObjectId(userId, "userId");
  assertValidObjectId(conversationId, "conversationId");
  const doc = await AiAssistantConversation.findOne({
    _id: new mongoose.Types.ObjectId(conversationId),
    userId: new mongoose.Types.ObjectId(userId)
  }).lean();
  if (!doc) throw new RiderError(404, "NOT_FOUND", "Assistant conversation was not found.");

  return {
    id: doc._id.toString(),
    title: doc.title,
    language: doc.language,
    preferences: doc.preferences ?? {},
    messages: (doc.messages ?? []).map((m: any) => ({
      id: m._id?.toString(),
      role: m.role,
      text: m.text,
      language: m.language,
      recommendedDishes: m.recommendedDishes ?? [],
      recommendedRestaurants: m.recommendedRestaurants ?? [],
      followUps: m.followUps ?? [],
      fallbackUsed: Boolean(m.fallbackUsed),
      createdAt: m.createdAt
    })),
    updatedAt: doc.updatedAt
  };
}

export async function deleteUserAssistantConversation(userId: string, conversationId: string) {
  assertValidObjectId(userId, "userId");
  assertValidObjectId(conversationId, "conversationId");
  const result = await AiAssistantConversation.deleteOne({
    _id: new mongoose.Types.ObjectId(conversationId),
    userId: new mongoose.Types.ObjectId(userId)
  });
  if (result.deletedCount === 0) {
    throw new RiderError(404, "NOT_FOUND", "Assistant conversation was not found.");
  }
}

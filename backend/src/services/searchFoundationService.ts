import { sanitizePlainText } from "../utils/inputSanitizer";

export interface NormalizedSearchIntent {
  rawQuery: string;
  normalizedTerms: string[];
  expandedKeywords: string[];
  maxPriceCents: number | null;
  minPriceCents: number | null;
  spicePreference: "MILD" | "MEDIUM" | "HOT" | null;
  wantsNearby: boolean;
  wantsCheapest: boolean;
  detectedLanguage: "english" | "roman_urdu" | "urdu";
}

const MULTILINGUAL_SYNONYMS: Record<string, string[]> = {
  // Roman Urdu & Urdu -> English / common menu terms
  biryani: ["biryani", "rice", "pulao", "chicken biryani", "sindhi biryani"],
  بریانی: ["biryani", "rice"],
  pulao: ["pulao", "rice", "biryani"],
  پلاؤ: ["pulao", "rice"],
  murgh: ["chicken", "murgh", "poultry"],
  chicken: ["chicken", "murgh", "zinger", "wings", "tikka"],
  چکن: ["chicken"],
  gosht: ["mutton", "beef", "lamb", "meat", "karahi"],
  گوشت: ["mutton", "beef", "meat"],
  mutton: ["mutton", "gosht", "karahi", "nihari"],
  beef: ["beef", "steak", "burger", "nihari"],
  burger: ["burger", "zinger", "patty", "smash", "truffle"],
  برگر: ["burger", "zinger"],
  pizza: ["pizza", "margherita", "pepperoni", "cheese"],
  پیزا: ["pizza"],
  karahi: ["karahi", "curry", "mutton", "chicken"],
  کڑاہی: ["karahi", "curry"],
  kebab: ["kebab", "kabab", "seekh", "bbq", "tikka"],
  کباب: ["kebab", "bbq"],
  tikka: ["tikka", "bbq", "spicy", "chicken"],
  chai: ["tea", "chai", "coffee", "beverage"],
  چائے: ["tea", "chai"],
  meetha: ["dessert", "sweet", "cake", "ice cream", "gulab", "halwa"],
  میٹھا: ["dessert", "sweet", "cake"],
  sweet: ["dessert", "cake", "sweet"],
  spicy: ["spicy", "hot", "masala", "achari", "tikka", "chili"],
  masaledar: ["spicy", "masala", "hot"],
  tikha: ["spicy", "hot", "chili"],
  تیز: ["spicy", "hot"],
  halal: ["halal", "zabiha"],
  حلال: ["halal"],
  vegan: ["vegan", "plant-based", "vegetarian"],
  vegetarian: ["vegetarian", "veg", "vegan"],
  khana: ["food", "meal", "dish", "curry"],
  کھانا: ["food", "meal"],
  nashta: ["breakfast", "halwa", "paratha", "chai"],
  ناشتہ: ["breakfast", "paratha"],
  sasti: ["cheap", "budget", "affordable"],
  sasta: ["cheap", "budget", "affordable"],
  qareeb: ["nearby", "near", "close"],
  قریب: ["nearby", "near"],
  behtareen: ["best", "top", "popular"],
  بہترین: ["best", "top", "popular"]
};

const TYPO_CORRECTIONS: Record<string, string> = {
  biriyani: "biryani",
  bryani: "biryani",
  beriyani: "biryani",
  piza: "pizza",
  pizzza: "pizza",
  burgr: "burger",
  buger: "burger",
  chiken: "chicken",
  chickn: "chicken",
  zingr: "zinger",
  shawrma: "shawarma",
  shwarma: "shawarma",
  karai: "karahi",
  karahii: "karahi",
  kabab: "kebab",
  desi: "desi",
  coffe: "coffee",
  cofee: "coffee",
  trufle: "truffle",
  veagn: "vegan",
  vegitarian: "vegetarian",
  desrt: "dessert"
};

const STOP_WORDS = new Set([
  "i", "want", "find", "me", "the", "a", "an", "under", "below", "less", "than",
  "rs", "rupees", "pkr", "usd", "dollars", "mere", "paas", "mein", "ko", "kuch",
  "acha", "suggest", "karo", "chahiye", "hai", "hain", "ke", "ka", "ki", "in",
  "best", "good", "food", "khana", "کھانا", "کم", "قیمت", "مجھے"
]);

export function detectQueryLanguage(query: string): "english" | "roman_urdu" | "urdu" {
  if (/[\u0600-\u06FF]/.test(query)) return "urdu";
  const romanUrduTokens = ["sasti", "sasta", "qareeb", "mere", "paas", "khana", "karo", "chahiye", "behtareen", "murgh", "gosht", "meetha", "tikha", "masaledar", "rupees"];
  const lower = query.toLowerCase();
  if (romanUrduTokens.some((tok) => new RegExp(`\\b${tok}\\b`, "i").test(lower))) {
    return "roman_urdu";
  }
  return "english";
}

export function normalizeSearchQuery(raw: string): NormalizedSearchIntent {
  const rawQuery = sanitizePlainText(raw, 160);
  const lower = rawQuery.toLowerCase();

  // Extract budget hints like "under 500", "under $15", "below rs 700", "کم قیمت"
  let maxPriceCents: number | null = null;
  const priceMatch = /(?:under|below|less\s+than|max|upto|up\s+to|<=?)\s*(?:rs\.?|pkr|\$)?\s*(\d{1,5}(?:\.\d{1,2})?)/i.exec(lower)
    ?? /(?:rs\.?|pkr|\$)\s*(\d{1,5}(?:\.\d{1,2})?)/i.exec(lower);
  if (priceMatch) {
    const num = Number(priceMatch[1]);
    if (Number.isFinite(num) && num > 0) {
      // Treat small USD-like values (<= 50) directly as dollars -> cents unless PKR/Rs explicitly stated
      const explicitlyPkr = /\b(?:rs\.?|pkr|rupees?)\b/i.test(lower);
      maxPriceCents = explicitlyPkr ? Math.round(num * 100) : Math.round(num * 100);
    }
  }

  const wantsCheapest = /\b(sasti|sasta|cheap|budget|affordable)\b/i.test(lower) || /کم\s*قیمت/.test(rawQuery);
  const wantsNearby = /\b(qareeb|near|nearby|closest)\b/i.test(lower) || /قریب/.test(rawQuery);

  let spicePreference: "MILD" | "MEDIUM" | "HOT" | null = null;
  if (/\b(very\s+spicy|hot|tikha|teekha|mirch)\b/i.test(lower) || /تیز/.test(rawQuery)) {
    spicePreference = "HOT";
  } else if (/\b(spicy|masala|masaledar|achari)\b/i.test(lower)) {
    spicePreference = "MEDIUM";
  } else if (/\b(mild|non-spicy|no\s+spice)\b/i.test(lower)) {
    spicePreference = "MILD";
  }

  const tokens = lower
    .replace(/[^\p{L}\p{N}\s_-]+/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t));

  const normalizedTerms: string[] = [];
  const expanded = new Set<string>();

  for (const token of tokens) {
    const corrected = TYPO_CORRECTIONS[token] ?? token;
    if (!STOP_WORDS.has(corrected)) {
      normalizedTerms.push(corrected);
      expanded.add(corrected);
      const syns = MULTILINGUAL_SYNONYMS[corrected];
      if (syns) {
        for (const s of syns) expanded.add(s);
      }
    }
  }

  return {
    rawQuery,
    normalizedTerms: [...new Set(normalizedTerms)],
    expandedKeywords: [...expanded],
    maxPriceCents,
    minPriceCents: null,
    spicePreference,
    wantsNearby,
    wantsCheapest,
    detectedLanguage: detectQueryLanguage(rawQuery)
  };
}

function damerauLevenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 99;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

export function findFuzzyVocabularyMatches(terms: string[], vocabulary: string[], maxDistance = 2): string[] {
  const matches = new Set<string>();
  const cleanVocab = [...new Set(vocabulary.map((v) => v.trim().toLowerCase()).filter((v) => v.length >= 3))];
  for (const term of terms) {
    if (term.length < 3 || cleanVocab.includes(term)) continue;
    for (const candidate of cleanVocab) {
      const words = candidate.split(/\s+/);
      for (const word of words) {
        if (word.length < 3) continue;
        const allowedDist = word.length <= 4 ? 1 : maxDistance;
        if (damerauLevenshteinDistance(term, word) <= allowedDist) {
          matches.add(word);
          break;
        }
      }
      if (matches.size >= 8) break;
    }
  }
  return [...matches];
}

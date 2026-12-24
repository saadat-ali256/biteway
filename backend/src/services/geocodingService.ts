import { haversineKm, isValidLatLng, roundDistanceKm, validateLatLng } from "../utils/geospatial";

export interface GeocodedLocationResult {
  displayName: string;
  streetAddress: string;
  area: string;
  city: string;
  country: string;
  postalCode: string;
  latitude: number;
  longitude: number;
  source: "nominatim" | "photon" | "fallback";
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const NOMINATIM_BASE_URL = process.env.NOMINATIM_BASE_URL?.trim() || "https://nominatim.openstreetmap.org";
const PHOTON_BASE_URL = process.env.PHOTON_BASE_URL?.trim() || "https://photon.komoot.io";
const NOMINATIM_USER_AGENT = "BiteWay-Delivery-Platform/1.0 (+https://biteway.local)";

const searchCache = new Map<string, CacheEntry<GeocodedLocationResult[]>>();
const reverseCache = new Map<string, CacheEntry<GeocodedLocationResult>>();

const COMMON_SPELLING_FIXES: Array<[RegExp, string]> = [
  [/\bhostal\b/gi, "hostel"],
  [/\bhosptial\b/gi, "hospital"],
  [/\bhospitl\b/gi, "hospital"],
  [/\brood\b/gi, "road"],
  [/\bmarkit\b/gi, "market"],
  [/\bsqure\b/gi, "square"],
  [/\bphse\b/gi, "phase"],
  [/\bblck\b/gi, "block"],
  [/\bstrt\b/gi, "street"],
  [/\bstreat\b/gi, "street"],
  [/\bmasjd\b/gi, "masjid"],
  [/\buniversty\b/gi, "university"],
  [/\bcolloge\b/gi, "college"],
  [/\btwn\b/gi, "town"]
];

function normalizeSearchVariants(rawQuery: string): string[] {
  const clean = rawQuery.trim().replace(/\s+/g, " ");
  let normalized = clean;
  for (const [pattern, replacement] of COMMON_SPELLING_FIXES) {
    normalized = normalized.replace(pattern, replacement);
  }
  const variants = new Set<string>([clean]);
  if (normalized.toLowerCase() !== clean.toLowerCase()) {
    variants.add(normalized);
  }
  const words = normalized.split(/\s+/).filter((w) => w.length >= 2);
  if (words.length >= 3) {
    // Try last N words (often city/area) and first N words (often landmark/hostel)
    variants.add(words.slice(0, -1).join(" "));
    variants.add(words.slice(1).join(" "));
    variants.add(words.slice(0, 2).join(" "));
    variants.add(words.slice(-2).join(" "));
  } else if (words.length === 2) {
    variants.add(words[0]);
    variants.add(words[1]);
  }
  return Array.from(variants).filter((q) => q.length >= 2);
}

function extractAddressParts(address: Record<string, unknown> | undefined, displayName: string) {
  const houseNumber = typeof address?.house_number === "string" ? address.house_number.trim() : "";
  const road =
    (typeof address?.road === "string" && address.road.trim()) ||
    (typeof address?.pedestrian === "string" && address.pedestrian.trim()) ||
    (typeof address?.neighbourhood === "string" && address.neighbourhood.trim()) ||
    "";
  const area =
    (typeof address?.suburb === "string" && address.suburb.trim()) ||
    (typeof address?.neighbourhood === "string" && address.neighbourhood.trim()) ||
    (typeof address?.quarter === "string" && address.quarter.trim()) ||
    (typeof address?.city_district === "string" && address.city_district.trim()) ||
    "";
  const city =
    (typeof address?.city === "string" && address.city.trim()) ||
    (typeof address?.town === "string" && address.town.trim()) ||
    (typeof address?.village === "string" && address.village.trim()) ||
    (typeof address?.county === "string" && address.county.trim()) ||
    (typeof address?.state === "string" && address.state.trim()) ||
    "";
  const country = typeof address?.country === "string" ? address.country.trim() : "";
  const postalCode = typeof address?.postcode === "string" ? address.postcode.trim() : "";
  const combinedStreet = [houseNumber, road].filter(Boolean).join(" ").trim() || area || displayName.split(",")[0]?.trim() || "";
  return {
    streetAddress: combinedStreet,
    area,
    city,
    country,
    postalCode
  };
}

function pruneCache<T>(map: Map<string, CacheEntry<T>>) {
  if (map.size < 250) return;
  const now = Date.now();
  for (const [key, entry] of map.entries()) {
    if (entry.expiresAt <= now) map.delete(key);
  }
}

async function queryNominatim(
  q: string,
  limit: number,
  bias?: { latitude: number; longitude: number } | null
): Promise<{ ok: boolean; items: GeocodedLocationResult[] }> {
  try {
    const url = new URL(`${NOMINATIM_BASE_URL}/search`);
    url.searchParams.set("q", q);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("namedetails", "1");
    url.searchParams.set("accept-language", "en");
    url.searchParams.set("dedupe", "1");
    url.searchParams.set("limit", String(limit));
    if (bias) {
      const delta = 0.35;
      url.searchParams.set(
        "viewbox",
        `${bias.longitude - delta},${bias.latitude + delta},${bias.longitude + delta},${bias.latitude - delta}`
      );
    }
    const response = await fetch(url.toString(), {
      headers: {
        "User-Agent": NOMINATIM_USER_AGENT,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(4500)
    });
    if (!response.ok) return { ok: false, items: [] };
    const payload = (await response.json()) as Array<{
      display_name?: string;
      lat?: string;
      lon?: string;
      address?: Record<string, unknown>;
    }>;
    if (!Array.isArray(payload)) return { ok: false, items: [] };
    const items: GeocodedLocationResult[] = [];
    for (const item of payload) {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!isValidLatLng(lat, lng)) continue;
      const displayName =
        typeof item.display_name === "string" && item.display_name.trim()
          ? item.display_name.trim()
          : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      const parts = extractAddressParts(item.address, displayName);
      items.push({
        displayName,
        ...parts,
        latitude: lat,
        longitude: lng,
        source: "nominatim"
      });
    }
    return { ok: true, items };
  } catch {
    return { ok: false, items: [] };
  }
}

async function queryPhoton(
  q: string,
  limit: number,
  bias?: { latitude: number; longitude: number } | null
): Promise<{ ok: boolean; items: GeocodedLocationResult[] }> {
  try {
    const url = new URL(`${PHOTON_BASE_URL}/api/`);
    url.searchParams.set("q", q);
    url.searchParams.set("lang", "en");
    url.searchParams.set("limit", String(limit));
    if (bias) {
      url.searchParams.set("lat", String(bias.latitude));
      url.searchParams.set("lon", String(bias.longitude));
    }
    const response = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4500)
    });
    if (!response.ok) return { ok: false, items: [] };
    const payload = (await response.json()) as {
      features?: Array<{
        geometry?: { coordinates?: [number, number] };
        properties?: Record<string, unknown>;
      }>;
    };
    const features = Array.isArray(payload?.features) ? payload.features : [];
    const items: GeocodedLocationResult[] = [];
    for (const feat of features) {
      const coords = feat.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length !== 2) continue;
      const lng = Number(coords[0]);
      const lat = Number(coords[1]);
      if (!isValidLatLng(lat, lng)) continue;
      const p = feat.properties ?? {};
      const name = typeof p.name === "string" ? p.name.trim() : "";
      const street = typeof p.street === "string" ? p.street.trim() : "";
      const house = typeof p.housenumber === "string" ? p.housenumber.trim() : "";
      const district = typeof p.district === "string" ? p.district.trim() : typeof p.locality === "string" ? p.locality.trim() : "";
      const city = typeof p.city === "string" ? p.city.trim() : typeof p.state === "string" ? p.state.trim() : "";
      const country = typeof p.country === "string" ? p.country.trim() : "";
      const postcode = typeof p.postcode === "string" ? p.postcode.trim() : "";
      const streetCombined = [house, street].filter(Boolean).join(" ").trim() || name || district;
      const displayParts = [name, streetCombined !== name ? streetCombined : "", district, city, country].filter(Boolean);
      const displayName = displayParts.join(", ") || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      items.push({
        displayName,
        streetAddress: streetCombined || displayName.split(",")[0]?.trim() || "",
        area: district,
        city,
        country,
        postalCode: postcode,
        latitude: lat,
        longitude: lng,
        source: "photon"
      });
    }
    return { ok: true, items };
  } catch {
    return { ok: false, items: [] };
  }
}

function mergeUniqueResults(candidates: GeocodedLocationResult[], limit: number): GeocodedLocationResult[] {
  const unique: GeocodedLocationResult[] = [];
  for (const cand of candidates) {
    const duplicate = unique.some(
      (existing) =>
        haversineKm(existing, cand) < 0.06 &&
        existing.displayName.toLowerCase() === cand.displayName.toLowerCase()
    );
    if (!duplicate) unique.push(cand);
    if (unique.length >= limit) break;
  }
  return unique;
}

export async function searchAddresses(
  query: string,
  limit = 6,
  bias?: { latitude: number; longitude: number } | null
): Promise<{ results: GeocodedLocationResult[]; unavailable: boolean }> {
  const normalizedRaw = query.trim();
  if (normalizedRaw.length < 2) {
    return { results: [], unavailable: false };
  }
  const safeLimit = Math.min(10, Math.max(1, limit));
  const biasKey = bias ? `${bias.latitude.toFixed(2)},${bias.longitude.toFixed(2)}` : "none";
  const cacheKey = `${normalizedRaw.toLowerCase()}::${safeLimit}::${biasKey}`;
  const cached = searchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { results: cached.value, unavailable: false };
  }

  const variants = normalizeSearchVariants(normalizedRaw);
  const primaryQuery = variants[1] ?? variants[0];

  // Query both OSM Nominatim and OSM Photon simultaneously for fast fuzzy + exact POI/hostel/road matching
  const [nomRes, photRes] = await Promise.all([
    queryNominatim(primaryQuery, safeLimit, bias),
    queryPhoton(primaryQuery, safeLimit, bias)
  ]);

  let anyProviderHealthy = nomRes.ok || photRes.ok;
  let combined = mergeUniqueResults([...photRes.items, ...nomRes.items], safeLimit);

  // Also try original spelling if spelling rewrite differed and yielded nothing
  if (combined.length === 0 && primaryQuery !== variants[0]) {
    const [origNom, origPhot] = await Promise.all([
      queryNominatim(variants[0], safeLimit, bias),
      queryPhoton(variants[0], safeLimit, bias)
    ]);
    anyProviderHealthy = anyProviderHealthy || origNom.ok || origPhot.ok;
    combined = mergeUniqueResults([...origPhot.items, ...origNom.items], safeLimit);
  }

  // Progressive fallback across sub-phrases so misspelled landmarks still resolve to the nearest neighborhood/street
  if (combined.length === 0) {
    for (const fallbackVariant of variants.slice(1)) {
      if (fallbackVariant === primaryQuery) continue;
      const [subPhot, subNom] = await Promise.all([
        queryPhoton(fallbackVariant, Math.min(4, safeLimit), bias),
        queryNominatim(fallbackVariant, Math.min(4, safeLimit), bias)
      ]);
      anyProviderHealthy = anyProviderHealthy || subPhot.ok || subNom.ok;
      combined = mergeUniqueResults([...subPhot.items, ...subNom.items], safeLimit);
      if (combined.length > 0) break;
    }
  }

  if (!anyProviderHealthy) {
    return { results: [], unavailable: true };
  }

  if (combined.length > 0) {
    pruneCache(searchCache);
    searchCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: combined });
  }
  return { results: combined, unavailable: false };
}

export async function reverseGeocodeCoordinates(
  rawLat: unknown,
  rawLng: unknown
): Promise<{ location: GeocodedLocationResult; unavailable: boolean }> {
  const { latitude, longitude } = validateLatLng(rawLat, rawLng);
  const roundedKey = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
  const cached = reverseCache.get(roundedKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { location: cached.value, unavailable: false };
  }

  try {
    const url = new URL(`${NOMINATIM_BASE_URL}/reverse`);
    url.searchParams.set("lat", String(latitude));
    url.searchParams.set("lon", String(longitude));
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("accept-language", "en");
    const response = await fetch(url.toString(), {
      headers: {
        "User-Agent": NOMINATIM_USER_AGENT,
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(5000)
    });
    if (response.ok) {
      const payload = (await response.json()) as {
        display_name?: string;
        address?: Record<string, unknown>;
      };
      const displayName =
        typeof payload.display_name === "string" && payload.display_name.trim()
          ? payload.display_name.trim()
          : `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
      const parts = extractAddressParts(payload.address, displayName);
      const result: GeocodedLocationResult = {
        displayName,
        ...parts,
        latitude,
        longitude,
        source: "nominatim"
      };
      pruneCache(reverseCache);
      reverseCache.set(roundedKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: result });
      return { location: result, unavailable: false };
    }
  } catch {
    // Fall through to Photon reverse fallback
  }

  try {
    const pUrl = new URL(`${PHOTON_BASE_URL}/reverse`);
    pUrl.searchParams.set("lat", String(latitude));
    pUrl.searchParams.set("lon", String(longitude));
    pUrl.searchParams.set("lang", "en");
    const pResp = await fetch(pUrl.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4500)
    });
    if (pResp.ok) {
      const payload = (await pResp.json()) as {
        features?: Array<{ properties?: Record<string, unknown> }>;
      };
      const p = payload?.features?.[0]?.properties ?? {};
      const name = typeof p.name === "string" ? p.name.trim() : "";
      const street = typeof p.street === "string" ? p.street.trim() : "";
      const district = typeof p.district === "string" ? p.district.trim() : typeof p.locality === "string" ? p.locality.trim() : "";
      const city = typeof p.city === "string" ? p.city.trim() : typeof p.state === "string" ? p.state.trim() : "";
      const country = typeof p.country === "string" ? p.country.trim() : "";
      const displayName = [name, street !== name ? street : "", district, city, country].filter(Boolean).join(", ");
      if (displayName) {
        const result: GeocodedLocationResult = {
          displayName,
          streetAddress: street || name || district,
          area: district,
          city,
          country,
          postalCode: typeof p.postcode === "string" ? p.postcode.trim() : "",
          latitude,
          longitude,
          source: "photon"
        };
        pruneCache(reverseCache);
        reverseCache.set(roundedKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: result });
        return { location: result, unavailable: false };
      }
    }
  } catch {
    // Fall through to explicit coordinate fallback
  }

  return {
    location: {
      displayName: `Pinned location (${roundDistanceKm(latitude).toFixed(4)}, ${roundDistanceKm(longitude).toFixed(4)})`,
      streetAddress: "",
      area: "",
      city: "",
      country: "",
      postalCode: "",
      latitude,
      longitude,
      source: "fallback"
    },
    unavailable: true
  };
}

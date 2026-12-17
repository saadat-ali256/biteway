export interface RouteCoordinate {
  latitude: number;
  longitude: number;
}

export interface RouteEstimate {
  distanceMeters: number;
  durationSeconds: number;
  geometry: RouteCoordinate[];
  provider: string;
  isDemoProvider: boolean;
}

export interface RoutingProviderConfig {
  provider: "osrm";
  baseUrl: string;
  isDemoProvider: boolean;
  notice: string | null;
}

const PUBLIC_OSRM_DEMO_HOST = "router.project-osrm.org";

export function getRoutingConfig(): RoutingProviderConfig {
  const rawProvider = (process.env.NEXT_PUBLIC_ROUTING_PROVIDER ?? "osrm").trim().toLowerCase();
  const provider: "osrm" = rawProvider === "osrm" ? "osrm" : "osrm";
  const baseUrl = (process.env.NEXT_PUBLIC_OSRM_ROUTING_URL ?? `https://${PUBLIC_OSRM_DEMO_HOST}`).trim();
  let isDemoProvider = false;
  try {
    isDemoProvider = new URL(baseUrl).hostname.toLowerCase() === PUBLIC_OSRM_DEMO_HOST;
  } catch {
    isDemoProvider = false;
  }
  return {
    provider,
    baseUrl,
    isDemoProvider,
    notice: isDemoProvider
      ? "Development routing uses the public OSRM demo server (no production SLA). Configure a self-hosted OSRM/Valhalla/GraphHopper or approved provider before production."
      : null
  };
}

export async function calculateRoute(
  origin: RouteCoordinate,
  destination: RouteCoordinate,
  signal?: AbortSignal
): Promise<RouteEstimate> {
  const config = getRoutingConfig();
  if (!config.baseUrl) throw new Error("Road routing is not configured.");
  let url: URL;
  try {
    url = new URL(
      `/route/v1/driving/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`,
      config.baseUrl
    );
  } catch {
    throw new Error("Routing provider URL is invalid.");
  }
  url.searchParams.set("overview", "full");
  url.searchParams.set("geometries", "geojson");
  url.searchParams.set("alternatives", "false");

  const timeoutSignal = AbortSignal.timeout(12000);
  const combinedSignal = signal && typeof AbortSignal.any === "function"
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  const response = await fetch(url, { signal: combinedSignal });
  if (!response.ok) {
    throw new Error("The routing service is temporarily unavailable.");
  }
  const data = await response.json() as {
    code?: string;
    routes?: Array<{ distance: number; duration: number; geometry?: { coordinates?: number[][] } }>;
  };
  const route = data.code === "Ok" ? data.routes?.[0] : undefined;
  const geometry = route?.geometry?.coordinates;
  if (!route || !Number.isFinite(route.distance) || !Number.isFinite(route.duration) ||
    !Array.isArray(geometry) || geometry.length < 2 ||
    geometry.some((point) => !Array.isArray(point) || point.length < 2 || !Number.isFinite(point[0]) || !Number.isFinite(point[1]))) {
    throw new Error("No road route is available for these locations.");
  }
  return {
    distanceMeters: route.distance,
    durationSeconds: route.duration,
    geometry: geometry.map(([longitude, latitude]) => ({ latitude, longitude })),
    provider: config.provider,
    isDemoProvider: config.isDemoProvider
  };
}

export interface RoutingValidationResult {
  valid: boolean;
  isDemoProvider: boolean;
  errors: string[];
  warnings: string[];
}

export function validateProductionRoutingConfig(env: NodeJS.ProcessEnv = process.env): RoutingValidationResult {
  const rawUrl = (env.NEXT_PUBLIC_OSRM_ROUTING_URL ?? "").trim();
  const errors: string[] = [];
  const warnings: string[] = [];
  let isDemoProvider = false;

  if (!rawUrl) {
    errors.push("NEXT_PUBLIC_OSRM_ROUTING_URL must be configured for production routing.");
    return { valid: false, isDemoProvider: false, errors, warnings };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    errors.push("NEXT_PUBLIC_OSRM_ROUTING_URL must be a valid absolute URL.");
    return { valid: false, isDemoProvider: false, errors, warnings };
  }

  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    errors.push("Production routing URL must use HTTPS without embedded credentials.");
  }

  isDemoProvider = parsed.hostname.toLowerCase() === PUBLIC_OSRM_DEMO_HOST;
  if (isDemoProvider) {
    errors.push("Public OSRM demo (router.project-osrm.org) is development-only and not permitted as a production routing provider.");
  }

  return {
    valid: errors.length === 0,
    isDemoProvider,
    errors,
    warnings
  };
}

export function buildOpenStreetMapEmbedUrl(points: RouteCoordinate[]): string | null {
  const valid = points.filter(
    (p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
  );
  if (valid.length === 0) return null;
  const padding = 0.006;
  const minLat = Math.min(...valid.map((p) => p.latitude)) - padding;
  const maxLat = Math.max(...valid.map((p) => p.latitude)) + padding;
  const minLng = Math.min(...valid.map((p) => p.longitude)) - padding;
  const maxLng = Math.max(...valid.map((p) => p.longitude)) + padding;
  const primary = valid[0];
  const query = new URLSearchParams({
    bbox: `${minLng},${minLat},${maxLng},${maxLat}`,
    layer: "mapnik",
    marker: `${primary.latitude},${primary.longitude}`
  });
  return `https://www.openstreetmap.org/export/embed.html?${query}`;
}

export function buildOpenStreetMapDirectionsUrl(
  origin: RouteCoordinate,
  destination: RouteCoordinate
): string {
  return `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${origin.latitude},${origin.longitude};${destination.latitude},${destination.longitude}`;
}

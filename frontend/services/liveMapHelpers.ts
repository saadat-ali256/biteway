import type L from "leaflet";
import { calculateRoute, type RouteCoordinate } from "@/services/routingService";

export interface LatLngCoord {
  latitude: number;
  longitude: number;
}

export interface RouteSummary {
  points: RouteCoordinate[];
  distanceMeters: number;
  durationSeconds: number;
  isRoadRoute: boolean;
}

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDegrees(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Computes geodesic distance between two coordinates in meters. */
export function haversineDistanceMeters(a: LatLngCoord, b: LatLngCoord): number {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLng = toRadians(b.longitude - a.longitude);
  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Computes clockwise compass bearing (0-360 deg, 0 = North) from one coordinate to another.
 * Returns null if movement distance is smaller than `minDistanceMeters` to avoid GPS jitter.
 */
export function calculateBearingDegrees(
  from: LatLngCoord,
  to: LatLngCoord,
  minDistanceMeters = 3
): number | null {
  if (haversineDistanceMeters(from, to) < minDistanceMeters) {
    return null;
  }
  const lat1 = toRadians(from.latitude);
  const lat2 = toRadians(to.latitude);
  const dLng = toRadians(to.longitude - from.longitude);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDegrees(Math.atan2(y, x)) + 360) % 360;
}

/** Shortest-path angular interpolation between two bearings in degrees. */
export function interpolateBearing(fromDeg: number, toDeg: number, t: number): number {
  const delta = ((toDeg - fromDeg + 540) % 360) - 180;
  return (fromDeg + delta * t + 360) % 360;
}

export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

export function formatDistanceLabel(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return "--";
  if (meters < 950) {
    return `${Math.max(50, Math.round(meters / 10) * 10)} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatEtaLabel(durationSeconds: number): string {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) return "--";
  const mins = Math.max(1, Math.round(durationSeconds / 60));
  if (mins <= 1) return "Arriving (<1 min)";
  return `${mins} min`;
}

/**
 * Fetches an OSRM road route across waypoints with a graceful straight-line fallback
 * so distance & ETA always render even when external routing is unavailable.
 */
export async function resolveRoutePath(points: LatLngCoord[], signal?: AbortSignal): Promise<RouteSummary | null> {
  if (points.length < 2) return null;
  try {
    const legResults = await Promise.all(
      points.slice(0, -1).map((origin, idx) => calculateRoute(origin, points[idx + 1], signal))
    );
    const mergedGeometry: RouteCoordinate[] = [];
    let totalDistance = 0;
    let totalDuration = 0;
    for (const leg of legResults) {
      totalDistance += leg.distanceMeters;
      totalDuration += leg.durationSeconds;
      for (const coord of leg.geometry) {
        const last = mergedGeometry[mergedGeometry.length - 1];
        if (!last || last.latitude !== coord.latitude || last.longitude !== coord.longitude) {
          mergedGeometry.push(coord);
        }
      }
    }
    if (mergedGeometry.length >= 2) {
      return {
        points: mergedGeometry,
        distanceMeters: totalDistance,
        durationSeconds: totalDuration,
        isRoadRoute: true
      };
    }
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return null;
    }
    // Fall back gracefully when OSRM cannot compute a road route.
  }

  let distanceMeters = 0;
  for (let i = 1; i < points.length; i++) {
    distanceMeters += haversineDistanceMeters(points[i - 1], points[i]);
  }
  // Assume ~24 km/h (~6.67 m/s) urban courier speed as fallback when OSRM cannot respond.
  const durationSeconds = Math.max(60, Math.round(distanceMeters / 6.67));
  return {
    points: points.map((p) => ({ latitude: p.latitude, longitude: p.longitude })),
    distanceMeters,
    durationSeconds,
    isRoadRoute: false
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Creates an animated Uber/inDrive-style motorbike DivIcon rotated cleanly to the rider's heading. */
export function createAnimatedBikeIcon(
  leaflet: typeof L,
  options: {
    headingDeg?: number;
    label?: string;
    isMoving?: boolean;
    live?: boolean;
  } = {}
): L.DivIcon {
  const heading = Number.isFinite(options.headingDeg) ? (options.headingDeg as number) : 0;
  const label = options.label ? escapeHtml(options.label) : "Rider";
  const pulseClass = options.live !== false ? " bw-bike-live" : "";
  const movingClass = options.isMoving ? " bw-bike-moving" : "";
  const html = `
    <div class="bw-bike-marker-wrap${pulseClass}${movingClass}">
      <span class="bw-bike-pulse" aria-hidden="true"></span>
      <div class="bw-bike-rotor" style="transform: rotate(${heading.toFixed(1)}deg);">
        <svg class="bw-bike-svg" viewBox="0 0 64 64" width="46" height="46" aria-hidden="true">
          <ellipse cx="32" cy="34" rx="14" ry="22" fill="rgba(15, 23, 42, 0.22)"/>
          <rect x="29" y="6" width="6" height="12" rx="3" fill="#0f172a"/>
          <rect x="29" y="45" width="6" height="13" rx="3" fill="#0f172a"/>
          <path d="M18 19 C22 15, 42 15, 46 19" stroke="#1e293b" stroke-width="3.6" stroke-linecap="round" fill="none"/>
          <circle cx="17" cy="19" r="2.2" fill="#0f766e"/>
          <circle cx="47" cy="19" r="2.2" fill="#0f766e"/>
          <path d="M27 11 Q32 7 37 11 L35 16 H29 Z" fill="#fef08a" opacity="0.9"/>
          <rect x="25" y="16" width="14" height="22" rx="7" fill="#0f766e" stroke="#ffffff" stroke-width="2"/>
          <rect x="23" y="34" width="18" height="14" rx="4" fill="#ea580c" stroke="#ffffff" stroke-width="1.8"/>
          <rect x="27" y="37" width="10" height="4" rx="1.5" fill="#fed7aa"/>
          <circle cx="32" cy="24" r="6.8" fill="#0f172a" stroke="#ffffff" stroke-width="2"/>
          <path d="M28 21 Q32 18 36 21" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" fill="none"/>
        </svg>
      </div>
      <div class="bw-bike-tag">
        <span class="bw-bike-tag-dot"></span>
        <span>${label}</span>
      </div>
    </div>
  `;
  return leaflet.divIcon({
    className: "bw-leaflet-bike-icon",
    html,
    iconSize: [56, 56],
    iconAnchor: [28, 28]
  });
}

/** Creates a crisp custom pin marker for restaurant pickup or customer drop-off. */
export function createLocationPinIcon(
  leaflet: typeof L,
  kind: "restaurant" | "customer",
  label: string
): L.DivIcon {
  const safeLabel = escapeHtml(label);
  const isRestaurant = kind === "restaurant";
  const badgeColor = isRestaurant ? "#0f766e" : "#e11d48";
  const glyph = isRestaurant
    ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10h18"/><path d="M5 10v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9"/><path d="M4 10l1.5-5h13L20 10"/></svg>`
    : `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>`;
  const html = `
    <div class="bw-pin-marker bw-pin-${kind}">
      <div class="bw-pin-head" style="background:${badgeColor};">
        ${glyph}
      </div>
      <div class="bw-pin-stem" style="border-top-color:${badgeColor};"></div>
      <span class="bw-pin-label">${safeLabel}</span>
    </div>
  `;
  return leaflet.divIcon({
    className: "bw-leaflet-pin-icon",
    html,
    iconSize: [36, 44],
    iconAnchor: [18, 40]
  });
}

/** Animates a Leaflet marker smoothly between coordinates and rotates its inner `.bw-bike-rotor` if present. */
export function animateBikeMarker(
  marker: L.Marker,
  target: LatLngCoord,
  state: {
    currentPos: LatLngCoord;
    currentHeading: number;
    frameId: number | null;
  },
  durationMs = 1100
): void {
  if (state.frameId !== null) {
    window.cancelAnimationFrame(state.frameId);
    state.frameId = null;
  }
  const startPos = { ...state.currentPos };
  const startHeading = state.currentHeading;
  const dist = haversineDistanceMeters(startPos, target);
  if (dist < 0.8) {
    marker.setLatLng([target.latitude, target.longitude]);
    state.currentPos = { ...target };
    return;
  }
  const nextHeading = calculateBearingDegrees(startPos, target, 2) ?? startHeading;
  const startTime = performance.now();

  const wrapEl = marker.getElement()?.querySelector<HTMLElement>(".bw-bike-marker-wrap");
  wrapEl?.classList.add("bw-bike-moving");

  const step = (now: number) => {
    const rawProgress = Math.min(1, (now - startTime) / durationMs);
    const eased = easeOutCubic(rawProgress);
    const lat = startPos.latitude + (target.latitude - startPos.latitude) * eased;
    const lng = startPos.longitude + (target.longitude - startPos.longitude) * eased;
    const heading = interpolateBearing(startHeading, nextHeading, eased);

    marker.setLatLng([lat, lng]);
    const rotor = marker.getElement()?.querySelector<HTMLElement>(".bw-bike-rotor");
    if (rotor) {
      rotor.style.transform = `rotate(${heading.toFixed(1)}deg)`;
    }
    state.currentPos = { latitude: lat, longitude: lng };
    state.currentHeading = heading;

    if (rawProgress < 1) {
      state.frameId = window.requestAnimationFrame(step);
    } else {
      state.frameId = null;
      marker.getElement()?.querySelector<HTMLElement>(".bw-bike-marker-wrap")?.classList.remove("bw-bike-moving");
    }
  };

  state.frameId = window.requestAnimationFrame(step);
}

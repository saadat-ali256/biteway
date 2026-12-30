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
 * Fetches an OSRM road route across waypoints. Returns null if routing fails or no
 * road route is available — never substitutes a straight line or fabricated ETA.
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
    return null;
  }
  return null;
}

export type GpsFreshnessTone = "live" | "stale" | "offline";

export function formatGpsFreshness(
  updatedAt: string | null | undefined,
  nowMs: number = Date.now(),
  staleThresholdMs = 60_000
): { label: string; ageSeconds: number | null; tone: GpsFreshnessTone } {
  if (!updatedAt) {
    return { label: "Waiting for GPS", ageSeconds: null, tone: "offline" };
  }
  const parsed = Date.parse(updatedAt);
  if (Number.isNaN(parsed)) {
    return { label: "Timestamp unavailable", ageSeconds: null, tone: "offline" };
  }
  const ageMs = Math.max(0, nowMs - parsed);
  const ageSeconds = Math.floor(ageMs / 1000);
  if (ageSeconds < 8) {
    return { label: "Live · just now", ageSeconds, tone: "live" };
  }
  if (ageMs <= staleThresholdMs) {
    return { label: `Live · ${ageSeconds}s ago`, ageSeconds, tone: "live" };
  }
  const mins = Math.floor(ageSeconds / 60);
  return {
    label: mins < 60 ? `Signal paused · ${mins}m ago` : "Signal paused",
    ageSeconds,
    tone: "stale"
  };
}

function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>
): SVGElementTagNameMap[K] {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

/** Builds a strict-CSP-compliant DOM marker element for the moving rider motorcycle on MapLibre. */
export function createMapLibreBikeElement(options: {
  headingDeg?: number;
  label?: string;
  live?: boolean;
} = {}): { root: HTMLDivElement; rotor: HTMLDivElement; tagText: HTMLSpanElement; pulse: HTMLSpanElement } {
  const heading = Number.isFinite(options.headingDeg) ? (options.headingDeg as number) : 0;
  const root = document.createElement("div");
  root.className = `bw-bike-marker-wrap${options.live !== false ? " bw-bike-live" : " bw-bike-stale"}`;

  const pulse = document.createElement("span");
  pulse.className = "bw-bike-pulse";
  pulse.setAttribute("aria-hidden", "true");
  root.appendChild(pulse);

  const rotor = document.createElement("div");
  rotor.className = "bw-bike-rotor";
  rotor.style.transform = `rotate(${heading.toFixed(1)}deg)`;

  const svg = createSvgElement("svg", {
    class: "bw-bike-svg",
    viewBox: "0 0 64 64",
    width: "52",
    height: "52",
    "aria-hidden": "true"
  });

  svg.appendChild(createSvgElement("ellipse", { cx: "32", cy: "33", rx: "16", ry: "24", fill: "rgba(15, 23, 42, 0.22)" }));
  svg.appendChild(createSvgElement("rect", { x: "29", y: "4", width: "6", height: "11", rx: "3", fill: "#0f172a" }));
  svg.appendChild(createSvgElement("rect", { x: "29", y: "48", width: "6", height: "11", rx: "3", fill: "#0f172a" }));
  svg.appendChild(createSvgElement("path", { d: "M17 16 C22 11, 42 11, 47 16", stroke: "#1e293b", "stroke-width": "3.8", "stroke-linecap": "round", fill: "none" }));
  svg.appendChild(createSvgElement("circle", { cx: "16.5", cy: "16", r: "2.3", fill: "#10b981" }));
  svg.appendChild(createSvgElement("circle", { cx: "47.5", cy: "16", r: "2.3", fill: "#10b981" }));
  svg.appendChild(createSvgElement("path", { d: "M27 8 Q32 4 37 8 L35 13 H29 Z", fill: "#fef08a", opacity: "0.95" }));
  svg.appendChild(createSvgElement("rect", { x: "25", y: "13", width: "14", height: "19", rx: "7", fill: "#0f766e", stroke: "#ffffff", "stroke-width": "2.2" }));
  svg.appendChild(createSvgElement("rect", { x: "16", y: "31", width: "32", height: "23", rx: "6", fill: "#ffffff", stroke: "#0f766e", "stroke-width": "2" }));
  svg.appendChild(createSvgElement("circle", { cx: "32", cy: "21", r: "6.5", fill: "#0f172a", stroke: "#ffffff", "stroke-width": "2" }));
  svg.appendChild(createSvgElement("path", { d: "M28 18 Q32 15 36 18", stroke: "#38bdf8", "stroke-width": "2.2", "stroke-linecap": "round", fill: "none" }));

  rotor.appendChild(svg);

  const backLogo = document.createElement("img");
  backLogo.src = "/images/biteway-logo.webp";
  backLogo.alt = "";
  backLogo.className = "bw-bike-back-logo";
  backLogo.setAttribute("aria-hidden", "true");
  rotor.appendChild(backLogo);

  root.appendChild(rotor);

  const tag = document.createElement("div");
  tag.className = "bw-bike-tag";
  const dot = document.createElement("span");
  dot.className = "bw-bike-tag-dot";
  const tagText = document.createElement("span");
  tagText.textContent = options.label || "Rider";
  tag.appendChild(dot);
  tag.appendChild(tagText);
  root.appendChild(tag);

  return { root, rotor, tagText, pulse };
}

/** Builds a strict-CSP-compliant DOM marker element for restaurant or customer pins on MapLibre. */
export function createMapLibrePinElement(kind: "restaurant" | "customer", label: string): HTMLDivElement {
  const root = document.createElement("div");
  root.className = `bw-pin-marker bw-pin-${kind}`;

  const head = document.createElement("div");
  head.className = "bw-pin-head";

  const svg = createSvgElement("svg", {
    viewBox: "0 0 24 24",
    width: "16",
    height: "16",
    fill: "none",
    stroke: "#ffffff",
    "stroke-width": "2.2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true"
  });

  if (kind === "restaurant") {
    svg.appendChild(createSvgElement("path", { d: "M3 10h18" }));
    svg.appendChild(createSvgElement("path", { d: "M5 10v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9" }));
    svg.appendChild(createSvgElement("path", { d: "M4 10l1.5-5h13L20 10" }));
  } else {
    svg.appendChild(createSvgElement("path", { d: "M3 11l9-8 9 8" }));
    svg.appendChild(createSvgElement("path", { d: "M5 10v10h14V10" }));
  }
  head.appendChild(svg);

  const stem = document.createElement("div");
  stem.className = "bw-pin-stem";

  const labelEl = document.createElement("span");
  labelEl.className = "bw-pin-label";
  labelEl.textContent = label;

  root.appendChild(head);
  root.appendChild(stem);
  root.appendChild(labelEl);
  return root;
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
      <div class="bw-bike-rotor" style="transform: rotate(${heading.toFixed(1)}deg)">
        <svg class="bw-bike-svg" viewBox="0 0 64 64" width="52" height="52" aria-hidden="true">
          <ellipse cx="32" cy="33" rx="16" ry="24" fill="rgba(15, 23, 42, 0.22)"/>
          <rect x="29" y="4" width="6" height="11" rx="3" fill="#0f172a"/>
          <rect x="29" y="48" width="6" height="11" rx="3" fill="#0f172a"/>
          <path d="M17 16 C22 11, 42 11, 47 16" stroke="#1e293b" stroke-width="3.8" stroke-linecap="round" fill="none"/>
          <circle cx="16.5" cy="16" r="2.3" fill="#0f766e"/>
          <circle cx="47.5" cy="16" r="2.3" fill="#0f766e"/>
          <path d="M27 8 Q32 4 37 8 L35 13 H29 Z" fill="#fef08a" opacity="0.9"/>
          <rect x="25" y="13" width="14" height="19" rx="7" fill="#0f766e" stroke="#ffffff" stroke-width="2.2"/>
          <rect x="16" y="31" width="32" height="23" rx="6" fill="#ffffff" stroke="#0f766e" stroke-width="2"/>
          <circle cx="32" cy="21" r="6.5" fill="#0f172a" stroke="#ffffff" stroke-width="2"/>
          <path d="M28 18 Q32 15 36 18" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" fill="none"/>
        </svg>
        <img src="/images/biteway-logo.webp" alt="" class="bw-bike-back-logo" aria-hidden="true" />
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
    iconSize: [58, 58],
    iconAnchor: [29, 29]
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
  const glyph = isRestaurant
    ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10h18"/><path d="M5 10v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9"/><path d="M4 10l1.5-5h13L20 10"/></svg>`
    : `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>`;
  const html = `
    <div class="bw-pin-marker bw-pin-${kind}">
      <div class="bw-pin-head">
        ${glyph}
      </div>
      <div class="bw-pin-stem"></div>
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
    if (rotor && Number.isFinite(heading)) {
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

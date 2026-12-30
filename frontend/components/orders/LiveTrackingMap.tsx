"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import { Compass, LocateFixed, Minus, Navigation, Plus, Route } from "lucide-react";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  calculateBearingDegrees,
  createMapLibreBikeElement,
  createMapLibrePinElement,
  easeOutCubic,
  formatDistanceLabel,
  formatEtaLabel,
  formatGpsFreshness,
  haversineDistanceMeters,
  interpolateBearing,
  resolveRoutePath,
  type LatLngCoord,
  type RouteSummary
} from "@/services/liveMapHelpers";

export interface LiveTrackingMapProps {
  riderLocation: { latitude: number; longitude: number } | null;
  deliveryLocation: { latitude: number; longitude: number } | null;
  restaurantLocation: { latitude: number; longitude: number } | null;
  restaurantName: string;
  riderName: string | null;
  deliveryStatus: string | null;
  orderStatus?: string | null;
  vehicleLabel?: string | null;
  estimatedPrepMinutes?: number | null;
  lastLocationUpdatedAt?: string | null;
  socketStatus?: "live" | "reconnecting";
  isTerminal?: boolean;
}

const OSM_RASTER_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "&copy; OpenStreetMap contributors"
    }
  },
  layers: [
    {
      id: "osm-tiles",
      type: "raster",
      source: "osm"
    }
  ]
};

const ROUTE_SOURCE_ID = "bw-route";
const TRAIL_SOURCE_ID = "bw-trail";

function emptyLineFeatureCollection(): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  return {
    type: "FeatureCollection",
    features: []
  };
}

function lineFeatureCollection(coords: Array<[number, number]>): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  if (coords.length < 2) return emptyLineFeatureCollection();
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: coords
        }
      }
    ]
  };
}

function stageBadgeText(orderStatus: string | null | undefined, deliveryStatus: string | null): string {
  if (orderStatus === "CANCELLED") return "Order cancelled";
  if (deliveryStatus === "DELIVERED" || orderStatus === "DELIVERED") return "Delivered";
  if (deliveryStatus === "OUT_FOR_DELIVERY") return "Rider is on the way";
  if (deliveryStatus === "PICKED_UP") return "Order picked up — heading out";
  if (deliveryStatus === "ASSIGNED" || deliveryStatus === "ACCEPTED") return "Rider heading to restaurant";
  if (deliveryStatus === "OFFERED" || deliveryStatus === "PENDING_ASSIGNMENT") return "Matching a nearby rider";
  if (orderStatus === "READY") return "Order ready for pickup";
  if (orderStatus === "PREPARING") return "Preparing your order";
  if (orderStatus === "ACCEPTED") return "Order confirmed";
  if (orderStatus === "PLACED") return "Order placed";
  return "Live delivery map";
}

export function LiveTrackingMap({
  riderLocation,
  deliveryLocation,
  restaurantLocation,
  restaurantName,
  riderName,
  deliveryStatus,
  orderStatus,
  vehicleLabel,
  estimatedPrepMinutes,
  lastLocationUpdatedAt,
  socketStatus = "live",
  isTerminal = false
}: LiveTrackingMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const restaurantMarkerRef = useRef<maplibregl.Marker | null>(null);
  const customerMarkerRef = useRef<maplibregl.Marker | null>(null);
  const bikeMarkerRef = useRef<maplibregl.Marker | null>(null);
  const bikeElementsRef = useRef<{
    root: HTMLDivElement;
    rotor: HTMLDivElement;
    tagText: HTMLSpanElement;
  } | null>(null);
  const pendingRouteCoordsRef = useRef<Array<[number, number]>>([]);
  const trailCoordsRef = useRef<Array<[number, number]>>([]);
  const lastKnownRiderPosRef = useRef<LatLngCoord | null>(null);
  const hasFittedInitialRef = useRef(false);
  const hasFittedRiderRef = useRef(false);
  const lastRoutedKeyRef = useRef<string>("");
  const lastRoutedOriginRef = useRef<LatLngCoord | null>(null);
  const bikeAnimRef = useRef<{
    currentPos: LatLngCoord;
    currentHeading: number;
    frameId: number | null;
  }>({
    currentPos: { latitude: 0, longitude: 0 },
    currentHeading: 0,
    frameId: null
  });

  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState("");
  const [followRider, setFollowRider] = useState(true);
  const followRiderRef = useRef(followRider);
  followRiderRef.current = followRider;
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeState, setRouteState] = useState<"idle" | "loading" | "ready" | "unavailable">("idle");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (isTerminal) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [isTerminal]);

  const gpsFreshness = useMemo(
    () => formatGpsFreshness(lastLocationUpdatedAt, nowMs),
    [lastLocationUpdatedAt, nowMs]
  );

  const routeTargetWaypoints = useMemo<LatLngCoord[]>(() => {
    if (isTerminal) return [];
    const pickedUp = deliveryStatus === "PICKED_UP" || deliveryStatus === "OUT_FOR_DELIVERY";
    if (pickedUp) {
      if (riderLocation && deliveryLocation) return [riderLocation, deliveryLocation];
      if (restaurantLocation && deliveryLocation) return [restaurantLocation, deliveryLocation];
      return [];
    }
    // Stage A: strictly Rider -> Restaurant before pickup confirmation
    if (riderLocation && restaurantLocation) {
      return [riderLocation, restaurantLocation];
    }
    if (restaurantLocation && deliveryLocation && deliveryStatus !== "ACCEPTED" && deliveryStatus !== "ASSIGNED") {
      return [restaurantLocation, deliveryLocation];
    }
    return [];
  }, [isTerminal, riderLocation, restaurantLocation, deliveryLocation, deliveryStatus]);

  const setGeoJsonLine = useCallback((sourceId: string, coords: Array<[number, number]>) => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    const source = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
    source?.setData(lineFeatureCollection(coords));
  }, []);

  const fitAllMarkers = useCallback((animate = true) => {
    const map = mapRef.current;
    if (!map) return;
    const lngLats: Array<[number, number]> = [];
    if (restaurantLocation) lngLats.push([restaurantLocation.longitude, restaurantLocation.latitude]);
    if (!isTerminal && riderLocation) lngLats.push([riderLocation.longitude, riderLocation.latitude]);
    if (deliveryLocation) lngLats.push([deliveryLocation.longitude, deliveryLocation.latitude]);
    for (const pt of pendingRouteCoordsRef.current) {
      lngLats.push(pt);
    }
    if (lngLats.length === 0) return;
    if (lngLats.length === 1) {
      map.easeTo({ center: lngLats[0], zoom: 15, duration: animate ? 500 : 0 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds(lngLats[0], lngLats[0]);
    for (const coord of lngLats.slice(1)) {
      bounds.extend(coord);
    }
    map.fitBounds(bounds, {
      padding: { top: 82, right: 64, bottom: 110, left: 48 },
      maxZoom: 16,
      duration: animate ? 650 : 0
    });
  }, [deliveryLocation, isTerminal, restaurantLocation, riderLocation]);

  const fitAllMarkersRef = useRef(fitAllMarkers);
  fitAllMarkersRef.current = fitAllMarkers;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    let observer: ResizeObserver | null = null;

    const initialCenter: [number, number] = riderLocation
      ? [riderLocation.longitude, riderLocation.latitude]
      : deliveryLocation
        ? [deliveryLocation.longitude, deliveryLocation.latitude]
        : restaurantLocation
          ? [restaurantLocation.longitude, restaurantLocation.latitude]
          : [74.3587, 31.5204];

    let map: maplibregl.Map;
    try {
      if (typeof maplibregl.setWorkerUrl === "function") {
        maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");
      }
      map = new maplibregl.Map({
        container: containerRef.current,
        style: OSM_RASTER_STYLE,
        center: initialCenter,
        zoom: 14,
        attributionControl: { compact: true }
      });
    } catch (initError) {
      setMapError(initError instanceof Error ? initError.message : "Interactive WebGL map could not initialize on this device.");
      return;
    }

    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();

    map.on("dragstart", () => setFollowRider(false));

    map.on("load", () => {
      styleReadyRef.current = true;
      if (!map.getSource(TRAIL_SOURCE_ID)) {
        map.addSource(TRAIL_SOURCE_ID, {
          type: "geojson",
          data: lineFeatureCollection(trailCoordsRef.current)
        });
        map.addLayer({
          id: "bw-trail-line",
          type: "line",
          source: TRAIL_SOURCE_ID,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": "#0d9488",
            "line-width": 3,
            "line-opacity": 0.5,
            "line-dasharray": [2, 2]
          }
        });
      }
      if (!map.getSource(ROUTE_SOURCE_ID)) {
        map.addSource(ROUTE_SOURCE_ID, {
          type: "geojson",
          data: lineFeatureCollection(pendingRouteCoordsRef.current)
        });
        map.addLayer({
          id: "bw-route-casing",
          type: "line",
          source: ROUTE_SOURCE_ID,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": "#ffffff",
            "line-width": 10,
            "line-opacity": 0.96
          }
        });
        map.addLayer({
          id: "bw-route-line",
          type: "line",
          source: ROUTE_SOURCE_ID,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": "#16a34a",
            "line-width": 6,
            "line-opacity": 0.98
          }
        });
      }
      setMapReady(true);
    });

    map.on("error", () => {
      // Avoid crashing on temporary OSM tile hiccups; route status stays honest.
    });

    mapRef.current = map;

    if (typeof ResizeObserver !== "undefined" && containerRef.current) {
      observer = new ResizeObserver(() => {
        mapRef.current?.resize();
      });
      observer.observe(containerRef.current);
    }

    return () => {
      observer?.disconnect();
      if (bikeAnimRef.current.frameId !== null) {
        window.cancelAnimationFrame(bikeAnimRef.current.frameId);
        bikeAnimRef.current.frameId = null;
      }
      restaurantMarkerRef.current?.remove();
      restaurantMarkerRef.current = null;
      customerMarkerRef.current?.remove();
      customerMarkerRef.current = null;
      bikeMarkerRef.current?.remove();
      bikeMarkerRef.current = null;
      bikeElementsRef.current = null;
      styleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
      hasFittedInitialRef.current = false;
      setMapReady(false);
    };
    // MapLibre instance mounts once cleanly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update stationary pins and smoothly interpolate the motorcycle marker between real GPS updates
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (restaurantLocation) {
      if (!restaurantMarkerRef.current) {
        const el = createMapLibrePinElement("restaurant", restaurantName || "Restaurant");
        restaurantMarkerRef.current = new maplibregl.Marker({ element: el, anchor: "bottom" })
          .setLngLat([restaurantLocation.longitude, restaurantLocation.latitude])
          .addTo(map);
      } else {
        restaurantMarkerRef.current.setLngLat([restaurantLocation.longitude, restaurantLocation.latitude]);
      }
    } else if (restaurantMarkerRef.current) {
      restaurantMarkerRef.current.remove();
      restaurantMarkerRef.current = null;
    }

    if (deliveryLocation) {
      if (!customerMarkerRef.current) {
        const el = createMapLibrePinElement("customer", "Your home");
        customerMarkerRef.current = new maplibregl.Marker({ element: el, anchor: "bottom" })
          .setLngLat([deliveryLocation.longitude, deliveryLocation.latitude])
          .addTo(map);
      } else {
        customerMarkerRef.current.setLngLat([deliveryLocation.longitude, deliveryLocation.latitude]);
      }
    } else if (customerMarkerRef.current) {
      customerMarkerRef.current.remove();
      customerMarkerRef.current = null;
    }

    const hasAcceptedRider =
      Boolean(riderName) ||
      ["ACCEPTED", "PICKED_UP", "OUT_FOR_DELIVERY"].includes(deliveryStatus ?? "");
    if (riderLocation && !isTerminal) {
      lastKnownRiderPosRef.current = { latitude: riderLocation.latitude, longitude: riderLocation.longitude };
    } else if (isTerminal || !hasAcceptedRider) {
      lastKnownRiderPosRef.current = null;
    }

    const effectiveRiderPos: LatLngCoord | null =
      !isTerminal && hasAcceptedRider
        ? riderLocation ?? lastKnownRiderPosRef.current ?? restaurantLocation ?? deliveryLocation
        : !isTerminal && riderLocation
          ? riderLocation
          : null;

    if (effectiveRiderPos && !isTerminal) {
      const target: LatLngCoord = { latitude: effectiveRiderPos.latitude, longitude: effectiveRiderPos.longitude };
      const riderLabel = riderName || "Rider";
      const hasLiveGps = Boolean(riderLocation);
      const isLive = hasLiveGps && gpsFreshness.tone !== "stale";

      if (!bikeMarkerRef.current) {
        const elements = createMapLibreBikeElement({
          headingDeg: bikeAnimRef.current.currentHeading,
          label: riderLabel,
          live: isLive
        });
        bikeElementsRef.current = elements;
        bikeAnimRef.current.currentPos = { ...target };
        bikeMarkerRef.current = new maplibregl.Marker({ element: elements.root, anchor: "center" })
          .setLngLat([target.longitude, target.latitude])
          .addTo(map);
        trailCoordsRef.current = hasLiveGps ? [[target.longitude, target.latitude]] : [];
      } else {
        const els = bikeElementsRef.current;
        if (els) {
          els.tagText.textContent = riderLabel;
          els.root.classList.toggle("bw-bike-live", isLive);
          els.root.classList.toggle("bw-bike-stale", !isLive);
        }

        if (hasLiveGps) {
          const prevTrail = trailCoordsRef.current[trailCoordsRef.current.length - 1];
          if (
            !prevTrail ||
            haversineDistanceMeters({ latitude: prevTrail[1], longitude: prevTrail[0] }, target) >= 5
          ) {
            trailCoordsRef.current = [...trailCoordsRef.current.slice(-45), [target.longitude, target.latitude]];
            setGeoJsonLine(TRAIL_SOURCE_ID, trailCoordsRef.current);
          }
        }

        if (bikeAnimRef.current.frameId !== null) {
          window.cancelAnimationFrame(bikeAnimRef.current.frameId);
          bikeAnimRef.current.frameId = null;
        }
        const startPos = { ...bikeAnimRef.current.currentPos };
        const startHeading = bikeAnimRef.current.currentHeading;
        const dist = haversineDistanceMeters(startPos, target);
        if (dist < 0.8) {
          bikeMarkerRef.current.setLngLat([target.longitude, target.latitude]);
          bikeAnimRef.current.currentPos = { ...target };
        } else {
          const nextHeading = calculateBearingDegrees(startPos, target, 2) ?? startHeading;
          const startTime = performance.now();
          const durationMs = 1050;
          bikeElementsRef.current?.root.classList.add("bw-bike-moving");

          const step = (now: number) => {
            const rawProgress = Math.min(1, (now - startTime) / durationMs);
            const eased = easeOutCubic(rawProgress);
            const lat = startPos.latitude + (target.latitude - startPos.latitude) * eased;
            const lng = startPos.longitude + (target.longitude - startPos.longitude) * eased;
            const heading = interpolateBearing(startHeading, nextHeading, eased);

            bikeMarkerRef.current?.setLngLat([lng, lat]);
            if (bikeElementsRef.current?.rotor && Number.isFinite(heading)) {
              bikeElementsRef.current.rotor.style.transform = `rotate(${heading.toFixed(1)}deg)`;
            }
            bikeAnimRef.current.currentPos = { latitude: lat, longitude: lng };
            bikeAnimRef.current.currentHeading = heading;

            if (rawProgress < 1) {
              bikeAnimRef.current.frameId = window.requestAnimationFrame(step);
            } else {
              bikeAnimRef.current.frameId = null;
              bikeElementsRef.current?.root.classList.remove("bw-bike-moving");
            }
          };
          bikeAnimRef.current.frameId = window.requestAnimationFrame(step);
        }
      }

      if (hasLiveGps) {
        if (!hasFittedRiderRef.current && hasFittedInitialRef.current) {
          hasFittedRiderRef.current = true;
          fitAllMarkers(true);
        } else if (followRiderRef.current && hasFittedInitialRef.current) {
          map.easeTo({ center: [target.longitude, target.latitude], duration: 700 });
        }
      }
    } else {
      hasFittedRiderRef.current = false;
      if (bikeAnimRef.current.frameId !== null) {
        window.cancelAnimationFrame(bikeAnimRef.current.frameId);
        bikeAnimRef.current.frameId = null;
      }
      if (bikeMarkerRef.current) {
        bikeMarkerRef.current.remove();
        bikeMarkerRef.current = null;
        bikeElementsRef.current = null;
      }
      trailCoordsRef.current = [];
      setGeoJsonLine(TRAIL_SOURCE_ID, []);
    }

    if (!hasFittedInitialRef.current && (restaurantLocation || (!isTerminal && riderLocation) || deliveryLocation)) {
      fitAllMarkers(false);
      hasFittedInitialRef.current = true;
      if (riderLocation && !isTerminal) {
        hasFittedRiderRef.current = true;
      }
    }
  }, [
    deliveryLocation,
    deliveryStatus,
    fitAllMarkers,
    gpsFreshness.tone,
    isTerminal,
    restaurantLocation,
    restaurantName,
    riderLocation,
    riderName,
    setGeoJsonLine
  ]);

  // Road routing via configurable OSRM provider — never falls back to a straight line or fake ETA
  useEffect(() => {
    if (!mapReady) return;
    if (routeTargetWaypoints.length < 2) {
      pendingRouteCoordsRef.current = [];
      setGeoJsonLine(ROUTE_SOURCE_ID, []);
      setRouteSummary(null);
      setRouteState("idle");
      lastRoutedKeyRef.current = "";
      lastRoutedOriginRef.current = null;
      return;
    }

    const origin = routeTargetWaypoints[0];
    const dest = routeTargetWaypoints[routeTargetWaypoints.length - 1];
    const stageKey = `${deliveryStatus ?? "NONE"}:${routeTargetWaypoints.length}:${dest.latitude.toFixed(4)},${dest.longitude.toFixed(4)}`;
    const movedEnough =
      !lastRoutedOriginRef.current ||
      haversineDistanceMeters(lastRoutedOriginRef.current, origin) >= 20;

    if (lastRoutedKeyRef.current === stageKey && !movedEnough) {
      return;
    }

    const controller = new AbortController();
    setRouteState("loading");
    void resolveRoutePath(routeTargetWaypoints, controller.signal).then((summary) => {
      if (controller.signal.aborted) return;
      if (!summary) {
        pendingRouteCoordsRef.current = [];
        setGeoJsonLine(ROUTE_SOURCE_ID, []);
        setRouteSummary(null);
        setRouteState("unavailable");
        return;
      }
      const routeCoords: Array<[number, number]> = summary.points.map((p) => [p.longitude, p.latitude]);
      const isNewStageRoute = lastRoutedKeyRef.current !== stageKey;
      lastRoutedKeyRef.current = stageKey;
      lastRoutedOriginRef.current = { ...origin };
      pendingRouteCoordsRef.current = routeCoords;
      setGeoJsonLine(ROUTE_SOURCE_ID, routeCoords);
      setRouteSummary(summary);
      setRouteState("ready");
      if (isNewStageRoute && followRiderRef.current) {
        fitAllMarkersRef.current(true);
      }
    });

    return () => controller.abort();
  }, [deliveryStatus, mapReady, routeTargetWaypoints, setGeoJsonLine]);

  const hasAnyPoint = Boolean(restaurantLocation || deliveryLocation || (!isTerminal && riderLocation));

  const etaDisplay = useMemo(() => {
    if (deliveryStatus === "DELIVERED" || orderStatus === "DELIVERED") return "Delivered";
    if (orderStatus === "CANCELLED" || deliveryStatus === "FAILED") return "Stopped";
    if (routeState === "unavailable") return "Unavailable";
    if (routeSummary) return formatEtaLabel(routeSummary.durationSeconds);
    if (routeState === "loading") return "Calculating…";
    if (estimatedPrepMinutes && ["PLACED", "ACCEPTED", "PREPARING"].includes(orderStatus ?? "")) {
      return `~${estimatedPrepMinutes} min prep`;
    }
    return "Waiting";
  }, [deliveryStatus, estimatedPrepMinutes, orderStatus, routeState, routeSummary]);

  const straightLineDistanceMeters = useMemo(() => {
    if (isTerminal || routeTargetWaypoints.length < 2) return null;
    return haversineDistanceMeters(
      routeTargetWaypoints[0],
      routeTargetWaypoints[routeTargetWaypoints.length - 1]
    );
  }, [isTerminal, routeTargetWaypoints]);

  const distanceDisplay = useMemo(() => {
    if (isTerminal) return "--";
    if (routeSummary && routeSummary.isRoadRoute) {
      return `${formatDistanceLabel(routeSummary.distanceMeters)} road`;
    }
    if (routeState === "unavailable" && straightLineDistanceMeters !== null) {
      return `${formatDistanceLabel(straightLineDistanceMeters)} direct`;
    }
    if (routeSummary) return formatDistanceLabel(routeSummary.distanceMeters);
    if (straightLineDistanceMeters !== null) return `${formatDistanceLabel(straightLineDistanceMeters)} direct`;
    return "--";
  }, [isTerminal, routeState, routeSummary, straightLineDistanceMeters]);

  return (
    <div className="bw-live-map-shell bw-maplibre-shell">
      <div className="bw-map-hud-top">
        <div className="bw-map-status-pill">
          <span
            className={`bw-live-dot ${
              isTerminal
                ? ""
                : socketStatus === "reconnecting" || gpsFreshness.tone === "stale"
                  ? "stale"
                  : riderLocation
                    ? "active"
                    : ""
            }`}
          />
          <strong>{stageBadgeText(orderStatus, deliveryStatus)}</strong>
          {vehicleLabel && <span className="bw-hud-subchip">{vehicleLabel}</span>}
          {socketStatus === "reconnecting" && !isTerminal && (
            <span className="bw-hud-warnchip">Reconnecting…</span>
          )}
        </div>

        <div className="bw-map-controls">
          {!isTerminal && riderLocation && (
            <button
              type="button"
              className={`bw-map-ctrl-btn${followRider ? " is-active" : ""}`}
              onClick={() => {
                setFollowRider(true);
                mapRef.current?.easeTo({
                  center: [riderLocation.longitude, riderLocation.latitude],
                  zoom: Math.max(mapRef.current.getZoom(), 15),
                  duration: 600
                });
              }}
              aria-label="Recenter map on rider"
              title="Recenter on rider"
            >
              <Navigation size={14} aria-hidden="true" />
              <span>Recenter</span>
            </button>
          )}
          {hasAnyPoint && (
            <button
              type="button"
              className="bw-map-ctrl-btn"
              onClick={() => {
                setFollowRider(false);
                fitAllMarkers(true);
              }}
              aria-label="Fit entire route"
              title="Fit route"
            >
              <LocateFixed size={14} aria-hidden="true" />
              <span>Fit route</span>
            </button>
          )}
          <div className="bw-map-zoom-group" role="group" aria-label="Map zoom controls">
            <button
              type="button"
              className="bw-map-zoom-btn"
              aria-label="Zoom in"
              onClick={() => mapRef.current?.zoomIn({ duration: 220 })}
            >
              <Plus size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="bw-map-zoom-btn"
              aria-label="Zoom out"
              onClick={() => mapRef.current?.zoomOut({ duration: 220 })}
            >
              <Minus size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={containerRef}
        className="bw-live-map-canvas"
        aria-label="Interactive live delivery map"
      />

      {mapError ? (
        <div className="bw-map-empty-overlay" role="alert">
          <Compass size={22} aria-hidden="true" />
          <p>{mapError}</p>
        </div>
      ) : !hasAnyPoint ? (
        <div className="bw-map-empty-overlay">
          <Compass size={22} aria-hidden="true" />
          <p>Live map coordinates will appear once restaurant or delivery locations are available.</p>
        </div>
      ) : (
        <div className="bw-map-hud-bottom">
          <div className="bw-hud-metric">
            <span>{deliveryStatus === "ACCEPTED" || deliveryStatus === "ASSIGNED" ? "Est. pickup ETA" : "Est. delivery"}</span>
            <strong>{etaDisplay}</strong>
          </div>
          <div className="bw-hud-metric">
            <span>Remaining</span>
            <strong>{distanceDisplay}</strong>
          </div>
          <div className="bw-hud-metric">
            <span>Rider GPS</span>
            <strong>
              {isTerminal
                ? deliveryStatus === "DELIVERED"
                  ? "Tracking closed"
                  : "Inactive"
                : riderLocation
                  ? gpsFreshness.label
                  : deliveryStatus === "ACCEPTED" || deliveryStatus === "ASSIGNED" || deliveryStatus === "PICKED_UP" || deliveryStatus === "OUT_FOR_DELIVERY"
                    ? "Waiting for rider GPS"
                    : "Awaiting dispatch"}
            </strong>
          </div>
          <div className="bw-hud-legend">
            <span>
              <Route size={13} aria-hidden="true" />
              {routeState === "ready" && routeSummary?.isRoadRoute
                ? `Road route${straightLineDistanceMeters !== null ? ` (${formatDistanceLabel(straightLineDistanceMeters)} straight-line)` : ""}`
                : routeState === "unavailable"
                  ? "Routing unavailable · straight-line shown"
                  : routeState === "loading"
                    ? "Calculating route"
                    : !riderLocation && ["ACCEPTED", "ASSIGNED", "PICKED_UP", "OUT_FOR_DELIVERY"].includes(deliveryStatus ?? "")
                      ? "Waiting for rider location"
                      : "Route standby"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type L from "leaflet";
import { Compass, LocateFixed, Navigation, Route } from "lucide-react";
import "leaflet/dist/leaflet.css";
import {
  animateBikeMarker,
  createAnimatedBikeIcon,
  createLocationPinIcon,
  formatDistanceLabel,
  formatEtaLabel,
  haversineDistanceMeters,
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
}

function stageBadgeText(orderStatus: string | null | undefined, deliveryStatus: string | null): string {
  if (deliveryStatus === "OUT_FOR_DELIVERY") return "Rider on the way to you";
  if (deliveryStatus === "PICKED_UP") return "Order picked up — heading out";
  if (deliveryStatus === "ASSIGNED") return "Rider heading to restaurant";
  if (deliveryStatus === "DELIVERED") return "Delivered";
  if (orderStatus === "READY") return "Order ready for pickup";
  if (orderStatus === "PREPARING") return "Kitchen preparing your order";
  if (orderStatus === "ACCEPTED") return "Restaurant confirmed order";
  if (orderStatus === "PLACED") return "Order received";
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
  lastLocationUpdatedAt
}: LiveTrackingMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const leafletRef = useRef<typeof L | null>(null);
  const restaurantMarkerRef = useRef<L.Marker | null>(null);
  const customerMarkerRef = useRef<L.Marker | null>(null);
  const bikeMarkerRef = useRef<L.Marker | null>(null);
  const routeCasingRef = useRef<L.Polyline | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const trailLineRef = useRef<L.Polyline | null>(null);
  const trailPointsRef = useRef<Array<[number, number]>>([]);
  const hasFittedInitialRef = useRef(false);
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
  const [followRider, setFollowRider] = useState(true);
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);

  const routeTargetWaypoints = useMemo<LatLngCoord[]>(() => {
    const pickedUp = deliveryStatus === "PICKED_UP" || deliveryStatus === "OUT_FOR_DELIVERY";
    if (riderLocation && pickedUp && deliveryLocation) {
      return [riderLocation, deliveryLocation];
    }
    if (riderLocation && !pickedUp && restaurantLocation && deliveryLocation) {
      return [riderLocation, restaurantLocation, deliveryLocation];
    }
    if (riderLocation && restaurantLocation) {
      return [riderLocation, restaurantLocation];
    }
    if (riderLocation && deliveryLocation) {
      return [riderLocation, deliveryLocation];
    }
    if (restaurantLocation && deliveryLocation) {
      return [restaurantLocation, deliveryLocation];
    }
    return [];
  }, [riderLocation, restaurantLocation, deliveryLocation, deliveryStatus]);

  const fitAllMarkers = useCallback((animate = true) => {
    const map = mapRef.current;
    if (!map) return;
    const pts: Array<[number, number]> = [];
    if (restaurantLocation) pts.push([restaurantLocation.latitude, restaurantLocation.longitude]);
    if (riderLocation) pts.push([riderLocation.latitude, riderLocation.longitude]);
    if (deliveryLocation) pts.push([deliveryLocation.latitude, deliveryLocation.longitude]);
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.setView(pts[0], 15, { animate });
    } else {
      map.fitBounds(pts, { padding: [56, 56], maxZoom: 16, animate });
    }
  }, [restaurantLocation, riderLocation, deliveryLocation]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    let active = true;
    let observer: ResizeObserver | null = null;

    void import("leaflet").then((mod) => {
      if (!active || !containerRef.current || mapRef.current) return;
      const leaflet = mod.default ?? mod;
      leafletRef.current = leaflet;

      const initialCenter: [number, number] = riderLocation
        ? [riderLocation.latitude, riderLocation.longitude]
        : restaurantLocation
          ? [restaurantLocation.latitude, restaurantLocation.longitude]
          : deliveryLocation
            ? [deliveryLocation.latitude, deliveryLocation.longitude]
            : [31.5204, 74.3587];

      const map = leaflet.map(containerRef.current, {
        center: initialCenter,
        zoom: 14,
        zoomControl: false,
        attributionControl: true
      });
      leaflet.control.zoom({ position: "bottomright" }).addTo(map);
      leaflet.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap"
      }).addTo(map);

      map.on("dragstart", () => setFollowRider(false));

      mapRef.current = map;
      setMapReady(true);
      window.requestAnimationFrame(() => map.invalidateSize());

      if (typeof ResizeObserver !== "undefined" && containerRef.current) {
        observer = new ResizeObserver(() => {
          mapRef.current?.invalidateSize();
        });
        observer.observe(containerRef.current);
      }
    });

    return () => {
      active = false;
      observer?.disconnect();
      if (bikeAnimRef.current.frameId !== null) {
        window.cancelAnimationFrame(bikeAnimRef.current.frameId);
        bikeAnimRef.current.frameId = null;
      }
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      restaurantMarkerRef.current = null;
      customerMarkerRef.current = null;
      bikeMarkerRef.current = null;
      routeCasingRef.current = null;
      routeLineRef.current = null;
      trailLineRef.current = null;
      leafletRef.current = null;
      hasFittedInitialRef.current = false;
    };
    // Initialize map container once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update stationary pins (restaurant & customer) and smooth moving bike marker
  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    if (!mapReady || !map || !leaflet) return;

    if (restaurantLocation) {
      const icon = createLocationPinIcon(leaflet, "restaurant", restaurantName || "Restaurant");
      if (!restaurantMarkerRef.current) {
        restaurantMarkerRef.current = leaflet
          .marker([restaurantLocation.latitude, restaurantLocation.longitude], { icon, zIndexOffset: 200 })
          .addTo(map);
      } else {
        restaurantMarkerRef.current.setLatLng([restaurantLocation.latitude, restaurantLocation.longitude]);
        restaurantMarkerRef.current.setIcon(icon);
      }
    } else if (restaurantMarkerRef.current) {
      restaurantMarkerRef.current.remove();
      restaurantMarkerRef.current = null;
    }

    if (deliveryLocation) {
      const icon = createLocationPinIcon(leaflet, "customer", "Your drop-off");
      if (!customerMarkerRef.current) {
        customerMarkerRef.current = leaflet
          .marker([deliveryLocation.latitude, deliveryLocation.longitude], { icon, zIndexOffset: 300 })
          .addTo(map);
      } else {
        customerMarkerRef.current.setLatLng([deliveryLocation.latitude, deliveryLocation.longitude]);
        customerMarkerRef.current.setIcon(icon);
      }
    } else if (customerMarkerRef.current) {
      customerMarkerRef.current.remove();
      customerMarkerRef.current = null;
    }

    if (riderLocation) {
      const target = { latitude: riderLocation.latitude, longitude: riderLocation.longitude };
      const riderLabel = riderName || "Your rider";
      if (!bikeMarkerRef.current) {
        bikeAnimRef.current.currentPos = { ...target };
        bikeMarkerRef.current = leaflet
          .marker([target.latitude, target.longitude], {
            icon: createAnimatedBikeIcon(leaflet, {
              headingDeg: bikeAnimRef.current.currentHeading,
              label: riderLabel,
              live: true
            }),
            zIndexOffset: 900
          })
          .addTo(map);
        trailPointsRef.current = [[target.latitude, target.longitude]];
      } else {
        const prev = trailPointsRef.current[trailPointsRef.current.length - 1];
        if (
          !prev ||
          haversineDistanceMeters({ latitude: prev[0], longitude: prev[1] }, target) >= 5
        ) {
          trailPointsRef.current = [...trailPointsRef.current.slice(-45), [target.latitude, target.longitude]];
        }
        animateBikeMarker(bikeMarkerRef.current, target, bikeAnimRef.current, 1100);
      }

      if (trailPointsRef.current.length >= 2) {
        if (!trailLineRef.current) {
          trailLineRef.current = leaflet
            .polyline(trailPointsRef.current, {
              color: "#14b8a6",
              weight: 3,
              opacity: 0.55,
              dashArray: "4 7"
            })
            .addTo(map);
        } else {
          trailLineRef.current.setLatLngs(trailPointsRef.current);
        }
      }

      if (followRider && hasFittedInitialRef.current) {
        map.panTo([target.latitude, target.longitude], { animate: true, duration: 0.7 });
      }
    } else {
      if (bikeMarkerRef.current) {
        bikeMarkerRef.current.remove();
        bikeMarkerRef.current = null;
      }
      if (trailLineRef.current) {
        trailLineRef.current.remove();
        trailLineRef.current = null;
      }
      trailPointsRef.current = [];
    }

    if (!hasFittedInitialRef.current && (restaurantLocation || riderLocation || deliveryLocation)) {
      fitAllMarkers(false);
      hasFittedInitialRef.current = true;
    }
  }, [mapReady, restaurantLocation, deliveryLocation, riderLocation, restaurantName, riderName, followRider, fitAllMarkers]);

  // Smart OSRM road route drawing & ETA calculation
  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    if (!mapReady || !map || !leaflet) return;

    if (routeTargetWaypoints.length < 2) {
      if (routeCasingRef.current) { routeCasingRef.current.remove(); routeCasingRef.current = null; }
      if (routeLineRef.current) { routeLineRef.current.remove(); routeLineRef.current = null; }
      setRouteSummary(null);
      return;
    }

    const origin = routeTargetWaypoints[0];
    const dest = routeTargetWaypoints[routeTargetWaypoints.length - 1];
    const stageKey = `${deliveryStatus ?? "NONE"}:${routeTargetWaypoints.length}:${dest.latitude.toFixed(4)},${dest.longitude.toFixed(4)}`;
    const movedEnough =
      !lastRoutedOriginRef.current ||
      haversineDistanceMeters(lastRoutedOriginRef.current, origin) >= 55;

    if (lastRoutedKeyRef.current === stageKey && !movedEnough) {
      return;
    }

    lastRoutedKeyRef.current = stageKey;
    lastRoutedOriginRef.current = { ...origin };

    const controller = new AbortController();
    void resolveRoutePath(routeTargetWaypoints, controller.signal).then((summary) => {
      if (controller.signal.aborted || !mapRef.current || !leafletRef.current || !summary) return;
      setRouteSummary(summary);
      const latLngs: Array<[number, number]> = summary.points.map((p) => [p.latitude, p.longitude]);

      if (routeCasingRef.current) { routeCasingRef.current.remove(); }
      if (routeLineRef.current) { routeLineRef.current.remove(); }

      routeCasingRef.current = leafletRef.current
        .polyline(latLngs, {
          color: "#ffffff",
          weight: summary.isRoadRoute ? 9 : 6,
          opacity: 0.92,
          lineCap: "round",
          lineJoin: "round"
        })
        .addTo(mapRef.current);

      routeLineRef.current = leafletRef.current
        .polyline(latLngs, {
          color: summary.isRoadRoute ? "#0f766e" : "#0284c7",
          weight: summary.isRoadRoute ? 5 : 3.5,
          opacity: 0.95,
          lineCap: "round",
          lineJoin: "round",
          ...(summary.isRoadRoute ? {} : { dashArray: "8 8" })
        })
        .addTo(mapRef.current);
    });

    return () => controller.abort();
  }, [mapReady, routeTargetWaypoints, deliveryStatus]);

  const hasAnyPoint = Boolean(riderLocation || deliveryLocation || restaurantLocation);
  const etaText = useMemo(() => {
    if (deliveryStatus === "DELIVERED") return "Delivered";
    if (routeSummary) return formatEtaLabel(routeSummary.durationSeconds);
    if (estimatedPrepMinutes && ["PLACED", "ACCEPTED", "PREPARING"].includes(orderStatus ?? "")) {
      return `~${estimatedPrepMinutes} min prep`;
    }
    return "Waiting route";
  }, [deliveryStatus, routeSummary, estimatedPrepMinutes, orderStatus]);

  return (
    <div className="bw-live-map-shell">
      <div className="bw-map-hud-top">
        <div className="bw-map-status-pill">
          <span className={`bw-live-dot ${riderLocation ? "active" : ""}`} />
          <strong>{stageBadgeText(orderStatus, deliveryStatus)}</strong>
          {vehicleLabel && <span className="bw-hud-subchip">{vehicleLabel}</span>}
        </div>
        <div className="bw-map-controls">
          {riderLocation && (
            <button
              type="button"
              className={`bw-map-ctrl-btn${followRider ? " is-active" : ""}`}
              onClick={() => {
                setFollowRider((prev) => !prev);
                if (!followRider && mapRef.current && riderLocation) {
                  mapRef.current.panTo([riderLocation.latitude, riderLocation.longitude], { animate: true });
                }
              }}
              title="Follow rider bike automatically"
            >
              <Navigation size={14} />
              <span>{followRider ? "Following" : "Follow bike"}</span>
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
              title="Show entire route"
            >
              <LocateFixed size={14} />
              <span>Fit route</span>
            </button>
          )}
        </div>
      </div>

      <div
        ref={containerRef}
        className="bw-live-map-canvas"
        aria-label="Live Uber-style rider delivery tracking map"
      />

      {!hasAnyPoint ? (
        <div className="bw-map-empty-overlay">
          <Compass size={22} />
          <p>Live map coordinates will appear once location pins are available.</p>
        </div>
      ) : (
        <div className="bw-map-hud-bottom">
          <div className="bw-hud-metric">
            <span>Estimated ETA</span>
            <strong>{etaText}</strong>
          </div>
          <div className="bw-hud-metric">
            <span>Route distance</span>
            <strong>{routeSummary ? formatDistanceLabel(routeSummary.distanceMeters) : "--"}</strong>
          </div>
          <div className="bw-hud-metric">
            <span>Live GPS</span>
            <strong>
              {riderLocation
                ? lastLocationUpdatedAt
                  ? `Bike active · ${new Date(lastLocationUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
                  : "Bike live on map"
                : deliveryStatus === "ASSIGNED"
                  ? "Waiting rider GPS"
                  : "Prep stage"}
            </strong>
          </div>
          <div className="bw-hud-legend">
            <span><Route size={13} /> {routeSummary?.isRoadRoute ? "OSRM road route" : "Preview path"}</span>
          </div>
        </div>
      )}
    </div>
  );
}

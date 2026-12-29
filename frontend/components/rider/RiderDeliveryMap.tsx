"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type L from "leaflet";
import { LocateFixed, Navigation, Radio } from "lucide-react";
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

export type RiderMapPoint = {
  latitude: number;
  longitude: number;
  label?: string;
};

export function RiderDeliveryMap({
  restaurant,
  customer,
  rider,
  routeOrigin,
  routeDestination,
  lastLocationAt,
  gpsState = "unavailable",
  fitTrigger = 0
}: {
  restaurant?: RiderMapPoint | null;
  customer?: RiderMapPoint | null;
  rider?: RiderMapPoint | null;
  routeOrigin?: RiderMapPoint | null;
  routeDestination?: RiderMapPoint | null;
  lastLocationAt?: string | null;
  gpsState?: "live" | "permission-denied" | "insecure" | "unavailable" | "stale" | "off";
  fitTrigger?: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const leafletRef = useRef<typeof L | null>(null);
  const restaurantMarkerRef = useRef<L.Marker | null>(null);
  const customerMarkerRef = useRef<L.Marker | null>(null);
  const bikeMarkerRef = useRef<L.Marker | null>(null);
  const routeCasingRef = useRef<L.Polyline | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const hasFittedRef = useRef(false);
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
  const [followBike, setFollowBike] = useState(true);
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);

  const fitAllPoints = useCallback((animate = true) => {
    const map = mapRef.current;
    if (!map) return;
    const pts = [restaurant, customer, rider]
      .filter((p): p is RiderMapPoint => Boolean(p))
      .map((p) => [p.latitude, p.longitude] as [number, number]);
    if (pts.length === 0) return;
    if (pts.length === 1) {
      map.setView(pts[0], 15, { animate });
    } else {
      map.fitBounds(pts, { padding: [48, 48], maxZoom: 16, animate });
    }
  }, [restaurant, customer, rider]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;
    let active = true;
    let observer: ResizeObserver | null = null;

    void import("leaflet").then((mod) => {
      if (!active || !containerRef.current || mapRef.current) return;
      const leaflet = mod.default ?? mod;
      leafletRef.current = leaflet;

      const initial = rider ?? restaurant ?? customer ?? { latitude: 31.5204, longitude: 74.3587 };
      const map = leaflet.map(containerRef.current, {
        center: [initial.latitude, initial.longitude],
        zoom: 14,
        zoomControl: false
      });
      leaflet.control.zoom({ position: "bottomright" }).addTo(map);
      leaflet.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap",
        maxZoom: 19
      }).addTo(map);

      map.on("dragstart", () => setFollowBike(false));
      mapRef.current = map;
      setMapReady(true);
      window.requestAnimationFrame(() => map.invalidateSize());

      if (typeof ResizeObserver !== "undefined" && containerRef.current) {
        observer = new ResizeObserver(() => {
          mapRef.current?.invalidateSize();
        });
        observer.observe(containerRef.current);
      }
    }).catch(() => {
      if (active) setMapError("Interactive map tiles failed to load. GPS coordinates still remain active.");
    });

    return () => {
      active = false;
      observer?.disconnect();
      if (bikeAnimRef.current.frameId !== null) {
        window.cancelAnimationFrame(bikeAnimRef.current.frameId);
        bikeAnimRef.current.frameId = null;
      }
      mapRef.current?.remove();
      mapRef.current = null;
      restaurantMarkerRef.current = null;
      customerMarkerRef.current = null;
      bikeMarkerRef.current = null;
      routeCasingRef.current = null;
      routeLineRef.current = null;
      leafletRef.current = null;
      hasFittedRef.current = false;
    };
    // Initialize map container once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    if (!mapReady || !map || !leaflet) return;

    if (restaurant) {
      const icon = createLocationPinIcon(leaflet, "restaurant", restaurant.label ?? "Pickup");
      if (!restaurantMarkerRef.current) {
        restaurantMarkerRef.current = leaflet
          .marker([restaurant.latitude, restaurant.longitude], { icon, zIndexOffset: 200 })
          .addTo(map);
      } else {
        restaurantMarkerRef.current.setLatLng([restaurant.latitude, restaurant.longitude]);
        restaurantMarkerRef.current.setIcon(icon);
      }
    } else if (restaurantMarkerRef.current) {
      restaurantMarkerRef.current.remove();
      restaurantMarkerRef.current = null;
    }

    if (customer) {
      const icon = createLocationPinIcon(leaflet, "customer", customer.label ?? "Customer");
      if (!customerMarkerRef.current) {
        customerMarkerRef.current = leaflet
          .marker([customer.latitude, customer.longitude], { icon, zIndexOffset: 300 })
          .addTo(map);
      } else {
        customerMarkerRef.current.setLatLng([customer.latitude, customer.longitude]);
        customerMarkerRef.current.setIcon(icon);
      }
    } else if (customerMarkerRef.current) {
      customerMarkerRef.current.remove();
      customerMarkerRef.current = null;
    }

    if (rider) {
      const target = { latitude: rider.latitude, longitude: rider.longitude };
      if (!bikeMarkerRef.current) {
        bikeAnimRef.current.currentPos = { ...target };
        bikeMarkerRef.current = leaflet
          .marker([target.latitude, target.longitude], {
            icon: createAnimatedBikeIcon(leaflet, {
              headingDeg: bikeAnimRef.current.currentHeading,
              label: "You",
              live: gpsState === "live"
            }),
            zIndexOffset: 900
          })
          .addTo(map);
      } else {
        animateBikeMarker(bikeMarkerRef.current, target, bikeAnimRef.current, 1000);
      }
      if (!hasFittedRiderRef.current && hasFittedRef.current) {
        hasFittedRiderRef.current = true;
        fitAllPoints(true);
      } else if (followBike && hasFittedRef.current) {
        map.panTo([target.latitude, target.longitude], { animate: true, duration: 0.7 });
      }
    } else if (bikeMarkerRef.current) {
      hasFittedRiderRef.current = false;
      bikeMarkerRef.current.remove();
      bikeMarkerRef.current = null;
    }

    if (!hasFittedRef.current && (restaurant || customer || rider)) {
      fitAllPoints(false);
      hasFittedRef.current = true;
      if (rider) hasFittedRiderRef.current = true;
    }
  }, [mapReady, restaurant, customer, rider, gpsState, followBike, fitAllPoints]);

  useEffect(() => {
    if (!mapReady || !mapRef.current || fitTrigger <= 0) return;
    const map = mapRef.current;
    const timer = window.setTimeout(() => {
      map.invalidateSize();
      fitAllPoints(true);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [mapReady, fitTrigger, fitAllPoints]);

  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    if (!mapReady || !map || !leaflet) return;

    if (!routeOrigin || !routeDestination) {
      if (routeCasingRef.current) { routeCasingRef.current.remove(); routeCasingRef.current = null; }
      if (routeLineRef.current) { routeLineRef.current.remove(); routeLineRef.current = null; }
      setRouteSummary(null);
      return;
    }

    const key = `${routeDestination.latitude.toFixed(4)},${routeDestination.longitude.toFixed(4)}`;
    const movedEnough =
      !lastRoutedOriginRef.current ||
      haversineDistanceMeters(lastRoutedOriginRef.current, routeOrigin) >= 20;
    if (lastRoutedKeyRef.current === key && !movedEnough) return;

    const controller = new AbortController();
    void resolveRoutePath([routeOrigin, routeDestination], controller.signal).then((summary) => {
      if (controller.signal.aborted || !mapRef.current || !leafletRef.current) return;
      if (!summary) {
        setRouteSummary(null);
        if (routeCasingRef.current) { routeCasingRef.current.remove(); routeCasingRef.current = null; }
        if (routeLineRef.current) { routeLineRef.current.remove(); routeLineRef.current = null; }
        return;
      }
      lastRoutedKeyRef.current = key;
      lastRoutedOriginRef.current = { latitude: routeOrigin.latitude, longitude: routeOrigin.longitude };
      setRouteSummary(summary);
      const latLngs: Array<[number, number]> = summary.points.map((p) => [p.latitude, p.longitude]);

      if (routeCasingRef.current) { routeCasingRef.current.remove(); }
      if (routeLineRef.current) { routeLineRef.current.remove(); }

      routeCasingRef.current = leafletRef.current
        .polyline(latLngs, {
          color: "#ffffff",
          weight: 8,
          opacity: 0.92,
          lineCap: "round"
        })
        .addTo(mapRef.current);

      routeLineRef.current = leafletRef.current
        .polyline(latLngs, {
          color: "#16a34a",
          weight: 4.5,
          opacity: 0.95
        })
        .addTo(mapRef.current);
    });

    return () => controller.abort();
  }, [mapReady, routeOrigin, routeDestination]);

  const statusLabel = useMemo(() => {
    if (gpsState === "live") return lastLocationAt ? `GPS Live · ${new Date(lastLocationAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : "GPS Live";
    if (gpsState === "permission-denied") return "GPS permission blocked";
    if (gpsState === "insecure") return "GPS needs HTTPS or localhost";
    if (gpsState === "stale") return "GPS steady · holding last pin";
    if (gpsState === "off") return "Live GPS paused";
    return "GPS signal pending";
  }, [gpsState, lastLocationAt]);

  return (
    <div className="rider-live-map-shell">
      <div className="bw-map-hud-top">
        <div className="bw-map-status-pill">
          <Radio size={14} className={gpsState === "live" ? "bw-radio-live" : ""} />
          <strong>{statusLabel}</strong>
        </div>
        <div className="bw-map-controls">
          {rider && (
            <button
              type="button"
              className={`bw-map-ctrl-btn${followBike ? " is-active" : ""}`}
              onClick={() => {
                setFollowBike((prev) => !prev);
                if (!followBike && mapRef.current) {
                  mapRef.current.panTo([rider.latitude, rider.longitude], { animate: true });
                }
              }}
            >
              <Navigation size={14} />
              <span>{followBike ? "Following" : "Center bike"}</span>
            </button>
          )}
          <button
            type="button"
            className="bw-map-ctrl-btn"
            onClick={() => {
              setFollowBike(false);
              fitAllPoints(true);
            }}
          >
            <LocateFixed size={14} />
            <span>Fit trip</span>
          </button>
        </div>
      </div>

      {mapError ? <p className="rider-availability-feedback error" role="alert">{mapError}</p> : <div ref={containerRef} className="rider-live-map-canvas" />}

      <div className="rider-live-map-meta">
        <span><i className="dot restaurant" /> Pickup</span>
        <span><i className="dot rider" /> Your bike</span>
        <span><i className="dot customer" /> Drop-off</span>
        {routeSummary ? (
          <span className="bw-rider-route-pill">
            {formatDistanceLabel(routeSummary.distanceMeters)} road · {formatEtaLabel(routeSummary.durationSeconds)}
          </span>
        ) : routeOrigin && routeDestination ? (
          <span className="bw-rider-route-pill">
            {formatDistanceLabel(haversineDistanceMeters(routeOrigin, routeDestination))} direct (road route unavailable)
          </span>
        ) : null}
      </div>
    </div>
  );
}

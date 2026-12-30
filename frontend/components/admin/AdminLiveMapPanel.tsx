"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type L from "leaflet";
import { Bike, LocateFixed, RefreshCw } from "lucide-react";
import "leaflet/dist/leaflet.css";
import {
  getAdminLiveMap,
  type AdminLiveMapData,
  type AdminLiveMapDelivery
} from "@/services/adminDeliveryService";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";
import {
  animateBikeMarker,
  createAnimatedBikeIcon,
  createLocationPinIcon,
  formatDistanceLabel,
  formatEtaLabel,
  resolveRoutePath,
  type LatLngCoord,
  type RouteSummary
} from "@/services/liveMapHelpers";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import "../restaurant/owner-live-map.css";

interface BikeAnimEntry {
  marker: L.Marker;
  currentPos: LatLngCoord;
  currentHeading: number;
  frameId: number | null;
}

export function AdminLiveMapPanel() {
  const [data, setData] = useState<AdminLiveMapData | null>(null);
  const [selectedDeliveryId, setSelectedDeliveryId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapContainerEl, setMapContainerEl] = useState<HTMLDivElement | null>(null);

  const mapRef = useRef<L.Map | null>(null);
  const leafletRef = useRef<typeof L | null>(null);
  const restMarkerRef = useRef<L.Marker | null>(null);
  const customerMarkerRef = useRef<L.Marker | null>(null);
  const bikeMarkersRef = useRef<Map<string, BikeAnimEntry>>(new Map());
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const hasFittedRef = useRef(false);

  const loadLiveMap = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await getAdminLiveMap(signal);
      setData((current) => {
        if (!current) return next;
        const prevByDeliveryId = new Map(current.activeDeliveries.map((d) => [d.deliveryId, d]));
        return {
          ...next,
          activeDeliveries: next.activeDeliveries.map((d) => {
            if (d.assignmentStatus !== "ACCEPTED") return d;
            const prev = prevByDeliveryId.get(d.deliveryId);
            if (!prev?.riderLocation) return d;
            if (!d.riderLocation) return { ...d, riderLocation: prev.riderLocation };
            const prevMs = Date.parse(prev.riderLocation.updatedAt);
            const nextMs = Date.parse(d.riderLocation.updatedAt);
            if (!Number.isNaN(prevMs) && (Number.isNaN(nextMs) || prevMs > nextMs)) {
              return { ...d, riderLocation: prev.riderLocation };
            }
            return d;
          })
        };
      });
      setError("");
      setSelectedDeliveryId((current) => {
        if (current && next.activeDeliveries.some((d) => d.deliveryId === current)) return current;
        return (
          next.activeDeliveries.find((d) => Boolean(d.riderLocation))?.deliveryId ??
          next.activeDeliveries[0]?.deliveryId ??
          null
        );
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Unable to load operational live map.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadLiveMap(controller.signal);
    const interval = window.setInterval(() => void loadLiveMap(), 12_000);

    const socket = acquireSharedSocket();
    const onLocation = (payload: {
      deliveryId: string;
      orderId: string;
      riderId: string;
      latitude: number;
      longitude: number;
      updatedAt: string;
    }) => {
      setData((current) => {
        if (!current) return current;
        return {
          ...current,
          activeDeliveries: current.activeDeliveries.map((d) =>
            d.deliveryId === payload.deliveryId
              ? {
                  ...d,
                  riderLocation: {
                    latitude: payload.latitude,
                    longitude: payload.longitude,
                    updatedAt: payload.updatedAt
                  }
                }
              : d
          )
        };
      });
    };

    const onCleared = (payload: { deliveryId: string }) => {
      setData((current) => {
        if (!current) return current;
        return {
          ...current,
          activeDeliveries: current.activeDeliveries.map((d) =>
            d.deliveryId === payload.deliveryId ? { ...d, riderLocation: null } : d
          )
        };
      });
    };

    const onRefresh = () => {
      void loadLiveMap();
    };

    socket.on("admin:delivery-location", onLocation);
    socket.on("admin:delivery-location-cleared", onCleared);
    socket.on("admin:order-updated", onRefresh);
    socket.on("order:status", onRefresh);

    return () => {
      controller.abort();
      window.clearInterval(interval);
      socket.off("admin:delivery-location", onLocation);
      socket.off("admin:delivery-location-cleared", onCleared);
      socket.off("admin:order-updated", onRefresh);
      socket.off("order:status", onRefresh);
      releaseSharedSocket();
    };
  }, [loadLiveMap]);

  const selectedDelivery: AdminLiveMapDelivery | null = useMemo(() => {
    if (!data?.activeDeliveries.length) return null;
    return (
      data.activeDeliveries.find((d) => d.deliveryId === selectedDeliveryId) ??
      data.activeDeliveries[0]
    );
  }, [data, selectedDeliveryId]);

  const initialCenter = useMemo<LatLngCoord>(() => {
    return (
      selectedDelivery?.riderLocation ??
      selectedDelivery?.restaurant?.location ??
      data?.activeRiders.find((r) => Boolean(r.location))?.location ?? {
        latitude: 31.5204,
        longitude: 74.3587
      }
    );
  }, [selectedDelivery, data]);

  useEffect(() => {
    if (!mapContainerEl || mapRef.current) return;
    let active = true;
    let observer: ResizeObserver | null = null;

    void import("leaflet").then((mod) => {
      if (!active || !mapContainerEl || mapRef.current) return;
      const leaflet = mod.default ?? mod;
      leafletRef.current = leaflet;

      const map = leaflet.map(mapContainerEl, {
        center: [initialCenter.latitude, initialCenter.longitude],
        zoom: 12,
        zoomControl: false
      });
      leaflet.control.zoom({ position: "bottomright" }).addTo(map);
      leaflet.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap"
      }).addTo(map);

      mapRef.current = map;
      setMapReady(true);
      window.requestAnimationFrame(() => map.invalidateSize());

      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => {
          mapRef.current?.invalidateSize();
        });
        observer.observe(mapContainerEl);
      }
    });

    const markersMap = bikeMarkersRef.current;
    return () => {
      active = false;
      observer?.disconnect();
      for (const entry of markersMap.values()) {
        if (entry.frameId !== null) window.cancelAnimationFrame(entry.frameId);
      }
      markersMap.clear();
      mapRef.current?.remove();
      mapRef.current = null;
      restMarkerRef.current = null;
      customerMarkerRef.current = null;
      routeLayerRef.current = null;
      leafletRef.current = null;
      hasFittedRef.current = false;
      setMapReady(false);
    };
    // Initialize map whenever the canvas DOM node mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapContainerEl]);

  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    if (!mapReady || !map || !leaflet || !data) return;

    const restLoc = selectedDelivery?.restaurant?.location ?? null;
    if (restLoc) {
      const icon = createLocationPinIcon(
        leaflet,
        "restaurant",
        selectedDelivery?.restaurant?.name ?? "Restaurant"
      );
      if (!restMarkerRef.current) {
        restMarkerRef.current = leaflet
          .marker([restLoc.latitude, restLoc.longitude], { icon, zIndexOffset: 200 })
          .addTo(map);
      } else {
        restMarkerRef.current.setLatLng([restLoc.latitude, restLoc.longitude]);
        restMarkerRef.current.setIcon(icon);
      }
    } else if (restMarkerRef.current) {
      restMarkerRef.current.remove();
      restMarkerRef.current = null;
    }

    if (selectedDelivery?.deliveryLocation) {
      const icon = createLocationPinIcon(
        leaflet,
        "customer",
        `#${selectedDelivery.orderReference} Customer`
      );
      if (!customerMarkerRef.current) {
        customerMarkerRef.current = leaflet
          .marker(
            [selectedDelivery.deliveryLocation.latitude, selectedDelivery.deliveryLocation.longitude],
            { icon, zIndexOffset: 300 }
          )
          .addTo(map);
      } else {
        customerMarkerRef.current.setLatLng([
          selectedDelivery.deliveryLocation.latitude,
          selectedDelivery.deliveryLocation.longitude
        ]);
        customerMarkerRef.current.setIcon(icon);
      }
    } else if (customerMarkerRef.current) {
      customerMarkerRef.current.remove();
      customerMarkerRef.current = null;
    }

    const activeKeys = new Set<string>();
    const boundsPts: Array<[number, number]> = [];
    if (restLoc) boundsPts.push([restLoc.latitude, restLoc.longitude]);
    if (selectedDelivery?.deliveryLocation) {
      boundsPts.push([selectedDelivery.deliveryLocation.latitude, selectedDelivery.deliveryLocation.longitude]);
    }

    for (const del of data.activeDeliveries) {
      const fallbackPos =
        del.assignmentStatus === "ACCEPTED" || Boolean(del.rider)
          ? del.restaurant?.location ?? del.deliveryLocation ?? null
          : null;
      const bikePos = del.riderLocation ?? fallbackPos;
      if (!bikePos) continue;
      const key = `del:${del.deliveryId}`;
      activeKeys.add(key);
      boundsPts.push([bikePos.latitude, bikePos.longitude]);
      const target = { latitude: bikePos.latitude, longitude: bikePos.longitude };
      const label = `${del.rider?.name ?? "Rider"} · #${del.orderReference}`;
      const isLive = Boolean(del.riderLocation);
      const existing = bikeMarkersRef.current.get(key);
      if (!existing) {
        const marker = leaflet
          .marker([target.latitude, target.longitude], {
            icon: createAnimatedBikeIcon(leaflet, { headingDeg: 0, label, live: isLive }),
            zIndexOffset: del.deliveryId === selectedDelivery?.deliveryId ? 950 : 750
          })
          .addTo(map);
        marker.on("click", () => setSelectedDeliveryId(del.deliveryId));
        bikeMarkersRef.current.set(key, {
          marker,
          currentPos: { ...target },
          currentHeading: 0,
          frameId: null
        });
      } else {
        const wrapEl = existing.marker.getElement()?.querySelector<HTMLElement>(".bw-bike-marker-wrap");
        wrapEl?.classList.toggle("bw-bike-live", isLive);
        wrapEl?.classList.toggle("bw-bike-stale", !isLive);
        animateBikeMarker(existing.marker, target, existing, 1000);
        existing.marker.setZIndexOffset(del.deliveryId === selectedDelivery?.deliveryId ? 950 : 750);
      }
    }

    for (const rider of data.activeRiders) {
      if (!rider.location || rider.availabilityStatus !== "ONLINE") continue;
      const key = `idle:${rider.id}`;
      activeKeys.add(key);
      boundsPts.push([rider.location.latitude, rider.location.longitude]);
      const target = { latitude: rider.location.latitude, longitude: rider.location.longitude };
      const existing = bikeMarkersRef.current.get(key);
      if (!existing) {
        const marker = leaflet
          .marker([target.latitude, target.longitude], {
            icon: createAnimatedBikeIcon(leaflet, {
              headingDeg: 0,
              label: `${rider.name} (Online)`,
              live: false
            }),
            zIndexOffset: 500
          })
          .addTo(map);
        bikeMarkersRef.current.set(key, {
          marker,
          currentPos: { ...target },
          currentHeading: 0,
          frameId: null
        });
      } else {
        animateBikeMarker(existing.marker, target, existing, 1000);
      }
    }

    for (const [key, entry] of bikeMarkersRef.current.entries()) {
      if (!activeKeys.has(key)) {
        if (entry.frameId !== null) window.cancelAnimationFrame(entry.frameId);
        entry.marker.remove();
        bikeMarkersRef.current.delete(key);
      }
    }

    if (!hasFittedRef.current && boundsPts.length > 0) {
      if (boundsPts.length === 1) {
        map.setView(boundsPts[0], 13);
      } else {
        map.fitBounds(boundsPts, { padding: [46, 46], maxZoom: 15 });
      }
      hasFittedRef.current = true;
    }
  }, [mapReady, data, selectedDelivery]);

  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    if (!mapReady || !map || !leaflet || !selectedDelivery) {
      if (routeLayerRef.current) { routeLayerRef.current.remove(); routeLayerRef.current = null; }
      setRouteSummary(null);
      return;
    }
    const restLoc = selectedDelivery.restaurant?.location ?? null;
    const waypoints: LatLngCoord[] = [];
    if (selectedDelivery.riderLocation) {
      const pickedUp =
        selectedDelivery.deliveryStatus === "PICKED_UP" ||
        selectedDelivery.deliveryStatus === "OUT_FOR_DELIVERY";
      waypoints.push(selectedDelivery.riderLocation);
      if (pickedUp && selectedDelivery.deliveryLocation) {
        waypoints.push(selectedDelivery.deliveryLocation);
      } else if (!pickedUp && restLoc) {
        waypoints.push(restLoc);
      }
    } else if (restLoc && selectedDelivery.deliveryLocation) {
      waypoints.push(restLoc, selectedDelivery.deliveryLocation);
    }

    if (waypoints.length < 2) {
      if (routeLayerRef.current) { routeLayerRef.current.remove(); routeLayerRef.current = null; }
      setRouteSummary(null);
      return;
    }

    const controller = new AbortController();
    void resolveRoutePath(waypoints, controller.signal).then((summary) => {
      if (controller.signal.aborted || !mapRef.current || !leafletRef.current || !summary) return;
      setRouteSummary(summary);
      const latLngs: Array<[number, number]> = summary.points.map((p) => [p.latitude, p.longitude]);
      if (routeLayerRef.current) routeLayerRef.current.remove();
      routeLayerRef.current = leafletRef.current
        .polyline(latLngs, {
          color: summary.isRoadRoute ? "#0f766e" : "#0284c7",
          weight: 4.5,
          opacity: 0.9,
          ...(summary.isRoadRoute ? {} : { dashArray: "8 7" })
        })
        .addTo(mapRef.current);
    });
    return () => controller.abort();
  }, [mapReady, selectedDelivery]);

  const liveRiderCount = data?.activeRiders.filter((r) => Boolean(r.location)).length ?? 0;

  return (
    <section className="owner-resubmit owner-live-map" id="admin-live-map">
      <div className="owner-live-map-head">
        <div>
          <h2>Platform live operations map</h2>
          <p>
            Active deliveries, moving courier bikes, and online fleet GPS ({liveRiderCount} rider ping(s) live).
          </p>
        </div>
        <button type="button" className="restaurant-action-secondary" onClick={() => void loadLiveMap()}>
          <RefreshCw size={14} className="csp-inline-40ec5c5dbf45" />
          Refresh map
        </button>
      </div>

      {loading && <BiteWayLoading variant="inline" message="Loading platform live map..." />}
      {error && <p className="owner-error" role="alert">{error}</p>}

      {!loading && data && (
        <div className="owner-live-map-grid">
          <div className="bw-fleet-map-shell">
            <div className="bw-map-hud-top">
              <div className="bw-map-status-pill">
                <span className={`bw-live-dot ${data.activeDeliveries.some((d) => Boolean(d.riderLocation)) ? "active" : ""}`} />
                <strong>{data.activeDeliveries.length} active trip(s) · {liveRiderCount} online ping(s)</strong>
              </div>
              {selectedDelivery?.riderLocation && (
                <button
                  type="button"
                  className="bw-map-ctrl-btn"
                  onClick={() => {
                    if (mapRef.current && selectedDelivery.riderLocation) {
                      mapRef.current.setView(
                        [selectedDelivery.riderLocation.latitude, selectedDelivery.riderLocation.longitude],
                        15,
                        { animate: true }
                      );
                    }
                  }}
                >
                  <LocateFixed size={14} />
                  <span>Focus bike</span>
                </button>
              )}
            </div>

            <div ref={setMapContainerEl} className="bw-fleet-map-canvas" />

            <div className="bw-map-hud-bottom">
              <div className="bw-hud-metric">
                <span>Selected order</span>
                <strong>{selectedDelivery ? `#${selectedDelivery.orderReference}` : "None"}</strong>
              </div>
              <div className="bw-hud-metric">
                <span>ETA / Distance</span>
                <strong>
                  {routeSummary
                    ? `${formatEtaLabel(routeSummary.durationSeconds)} · ${formatDistanceLabel(routeSummary.distanceMeters)}`
                    : "Awaiting GPS"}
                </strong>
              </div>
              <div className="bw-hud-metric">
                <span>Courier</span>
                <strong>{selectedDelivery?.rider?.name ?? "Unassigned"}</strong>
              </div>
            </div>
          </div>

          <div className="owner-live-orders-list">
            {data.activeDeliveries.length === 0 ? (
              <p className="owner-live-empty">No active delivery operations at this moment.</p>
            ) : (
              data.activeDeliveries.map((del) => (
                <article
                  key={del.deliveryId}
                  className={selectedDelivery?.deliveryId === del.deliveryId ? "is-selected" : ""}
                >
                  <div>
                    <strong>
                      <Bike size={14} className="csp-inline-7a18d59b6f12" />
                      Order #{del.orderReference}
                    </strong>
                    <span>{del.deliveryStatus.replaceAll("_", " ")} · {del.assignmentStatus}</span>
                    <small>{del.restaurant?.name ?? "Restaurant"} · Rider: {del.rider?.name ?? "Unassigned"}</small>
                    <small>
                      {del.riderLocation
                        ? `GPS live · ${new Date(del.riderLocation.updatedAt).toLocaleTimeString()}`
                        : "Waiting for rider GPS"}
                    </small>
                  </div>
                  <button type="button" onClick={() => setSelectedDeliveryId(del.deliveryId)}>
                    {selectedDelivery?.deliveryId === del.deliveryId ? "Selected" : "Inspect"}
                  </button>
                </article>
              ))
            )}
          </div>
        </div>
      )}
    </section>
  );
}

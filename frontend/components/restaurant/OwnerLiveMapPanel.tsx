"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type L from "leaflet";
import { Bike, LocateFixed, RefreshCw } from "lucide-react";
import "leaflet/dist/leaflet.css";
import {
  getOwnedRestaurantLiveMap,
  type RestaurantLiveMapData,
  type RestaurantLiveMapOrder
} from "@/services/restaurantOwnerService";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";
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
import { buildOpenStreetMapDirectionsUrl } from "@/services/routingService";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import "./owner-live-map.css";

interface BikeAnimEntry {
  marker: L.Marker;
  currentPos: LatLngCoord;
  currentHeading: number;
  frameId: number | null;
}

export function OwnerLiveMapPanel({ enabled = true }: { enabled?: boolean }) {
  const [data, setData] = useState<RestaurantLiveMapData | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapContainerEl, setMapContainerEl] = useState<HTMLDivElement | null>(null);

  const mapRef = useRef<L.Map | null>(null);
  const leafletRef = useRef<typeof L | null>(null);
  const restaurantMarkerRef = useRef<L.Marker | null>(null);
  const customerMarkerRef = useRef<L.Marker | null>(null);
  const bikeMarkersRef = useRef<Map<string, BikeAnimEntry>>(new Map());
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const lastRoutedKeyRef = useRef<string>("");
  const lastRoutedOriginRef = useRef<LatLngCoord | null>(null);
  const hasFittedRef = useRef(false);

  const loadLiveMap = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await getOwnedRestaurantLiveMap(signal);
      setData((current) => {
        if (!current) return next;
        const prevByOrderId = new Map(current.activeOrders.map((o) => [o.orderId, o]));
        return {
          ...next,
          activeOrders: next.activeOrders.map((order) => {
            if (order.assignmentStatus !== "ACCEPTED") return order;
            const prev = prevByOrderId.get(order.orderId);
            if (!prev?.riderLocation) return order;
            if (!order.riderLocation) return { ...order, riderLocation: prev.riderLocation };
            const prevMs = Date.parse(prev.riderLocation.updatedAt);
            const nextMs = Date.parse(order.riderLocation.updatedAt);
            if (!Number.isNaN(prevMs) && (Number.isNaN(nextMs) || prevMs > nextMs)) {
              return { ...order, riderLocation: prev.riderLocation };
            }
            return order;
          })
        };
      });
      setError("");
      setSelectedOrderId((current) => {
        if (current && next.activeOrders.some((o) => o.orderId === current)) return current;
        return (
          next.activeOrders.find((o) => Boolean(o.riderLocation))?.orderId ??
          next.activeOrders[0]?.orderId ??
          null
        );
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Unable to load live map.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadLiveMap(controller.signal);
    const interval = window.setInterval(() => void loadLiveMap(), 12_000);

    const socket = acquireSharedSocket();
    const onLocation = (payload: {
      orderId: string;
      deliveryId: string;
      latitude: number;
      longitude: number;
      updatedAt: string;
    }) => {
      setData((current) => {
        if (!current) return current;
        const found = current.activeOrders.some((order) => order.orderId === payload.orderId);
        if (!found) {
          void loadLiveMap();
          return current;
        }
        return {
          ...current,
          activeOrders: current.activeOrders.map((order) =>
            order.orderId === payload.orderId
              ? {
                  ...order,
                  riderLocation: {
                    latitude: payload.latitude,
                    longitude: payload.longitude,
                    updatedAt: payload.updatedAt
                  }
                }
              : order
          )
        };
      });
    };

    const onCleared = (payload: { orderId: string }) => {
      setData((current) => {
        if (!current) return current;
        return {
          ...current,
          activeOrders: current.activeOrders.map((order) =>
            order.orderId === payload.orderId ? { ...order, riderLocation: null } : order
          )
        };
      });
    };

    const onOrderChanged = () => {
      void loadLiveMap();
    };

    socket.on("owner:delivery-location", onLocation);
    socket.on("owner:delivery-location-cleared", onCleared);
    socket.on("restaurant:order-updated", onOrderChanged);
    socket.on("order:status", onOrderChanged);

    return () => {
      controller.abort();
      window.clearInterval(interval);
      socket.off("owner:delivery-location", onLocation);
      socket.off("owner:delivery-location-cleared", onCleared);
      socket.off("restaurant:order-updated", onOrderChanged);
      socket.off("order:status", onOrderChanged);
      releaseSharedSocket();
    };
  }, [enabled, loadLiveMap]);

  const selectedOrder: RestaurantLiveMapOrder | null = useMemo(() => {
    if (!data?.activeOrders.length) return null;
    return (
      data.activeOrders.find((order) => order.orderId === selectedOrderId) ??
      data.activeOrders[0]
    );
  }, [data, selectedOrderId]);

  const centerCoords = useMemo<LatLngCoord>(() => {
    return (
      selectedOrder?.riderLocation ??
      selectedOrder?.branchLocation ??
      data?.restaurant.location ??
      selectedOrder?.deliveryLocation ?? { latitude: 31.5204, longitude: 74.3587 }
    );
  }, [selectedOrder, data]);

  // Mount interactive Leaflet map
  useEffect(() => {
    if (!enabled || !mapContainerEl || mapRef.current) return;
    let active = true;
    let observer: ResizeObserver | null = null;

    void import("leaflet").then((mod) => {
      if (!active || !mapContainerEl || mapRef.current) return;
      const leaflet = mod.default ?? mod;
      leafletRef.current = leaflet;

      const map = leaflet.map(mapContainerEl, {
        center: [centerCoords.latitude, centerCoords.longitude],
        zoom: 13,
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
      restaurantMarkerRef.current = null;
      customerMarkerRef.current = null;
      routeLayerRef.current = null;
      leafletRef.current = null;
      hasFittedRef.current = false;
      setMapReady(false);
    };
    // Initialize map whenever enabled and canvas DOM node mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, mapContainerEl]);

  // Render restaurant pin, animated rider bike markers, selected customer pin & OSRM route
  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    if (!mapReady || !map || !leaflet || !data) return;

    const restLoc = selectedOrder?.branchLocation ?? data.restaurant.location;
    if (restLoc) {
      const icon = createLocationPinIcon(leaflet, "restaurant", data.restaurant.name);
      if (!restaurantMarkerRef.current) {
        restaurantMarkerRef.current = leaflet
          .marker([restLoc.latitude, restLoc.longitude], { icon, zIndexOffset: 200 })
          .addTo(map);
      } else {
        restaurantMarkerRef.current.setLatLng([restLoc.latitude, restLoc.longitude]);
        restaurantMarkerRef.current.setIcon(icon);
      }
    }

    if (selectedOrder?.deliveryLocation) {
      const icon = createLocationPinIcon(leaflet, "customer", `#${selectedOrder.orderReference} Drop-off`);
      if (!customerMarkerRef.current) {
        customerMarkerRef.current = leaflet
          .marker([selectedOrder.deliveryLocation.latitude, selectedOrder.deliveryLocation.longitude], {
            icon,
            zIndexOffset: 300
          })
          .addTo(map);
      } else {
        customerMarkerRef.current.setLatLng([
          selectedOrder.deliveryLocation.latitude,
          selectedOrder.deliveryLocation.longitude
        ]);
        customerMarkerRef.current.setIcon(icon);
      }
    } else if (customerMarkerRef.current) {
      customerMarkerRef.current.remove();
      customerMarkerRef.current = null;
    }

    const activeBikeOrderIds = new Set<string>();
    const boundsPts: Array<[number, number]> = [];
    if (restLoc) boundsPts.push([restLoc.latitude, restLoc.longitude]);
    if (selectedOrder?.deliveryLocation) {
      boundsPts.push([selectedOrder.deliveryLocation.latitude, selectedOrder.deliveryLocation.longitude]);
    }

    for (const order of data.activeOrders) {
      const fallbackPos =
        order.assignmentStatus === "ACCEPTED" || Boolean(order.rider)
          ? order.branchLocation ?? data.restaurant.location ?? order.deliveryLocation ?? null
          : null;
      const bikePos = order.riderLocation ?? fallbackPos;
      if (!bikePos) continue;
      activeBikeOrderIds.add(order.orderId);
      boundsPts.push([bikePos.latitude, bikePos.longitude]);
      const target = { latitude: bikePos.latitude, longitude: bikePos.longitude };
      const label = `${order.rider?.name ?? "Rider"} · #${order.orderReference}`;
      const isLive = Boolean(order.riderLocation);
      const existing = bikeMarkersRef.current.get(order.orderId);

      if (!existing) {
        const marker = leaflet
          .marker([target.latitude, target.longitude], {
            icon: createAnimatedBikeIcon(leaflet, { headingDeg: 0, label, live: isLive }),
            zIndexOffset: order.orderId === selectedOrder?.orderId ? 950 : 750
          })
          .addTo(map);
        marker.on("click", () => setSelectedOrderId(order.orderId));
        bikeMarkersRef.current.set(order.orderId, {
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
        existing.marker.setZIndexOffset(order.orderId === selectedOrder?.orderId ? 950 : 750);
      }
    }

    for (const [id, entry] of bikeMarkersRef.current.entries()) {
      if (!activeBikeOrderIds.has(id)) {
        if (entry.frameId !== null) window.cancelAnimationFrame(entry.frameId);
        entry.marker.remove();
        bikeMarkersRef.current.delete(id);
      }
    }

    if (!hasFittedRef.current && boundsPts.length > 0) {
      if (boundsPts.length === 1) {
        map.setView(boundsPts[0], 14);
      } else {
        map.fitBounds(boundsPts, { padding: [48, 48], maxZoom: 15 });
      }
      hasFittedRef.current = true;
    }
  }, [mapReady, data, selectedOrder]);

  // Draw live OSRM road route for selected order
  useEffect(() => {
    const map = mapRef.current;
    const leaflet = leafletRef.current;
    if (!mapReady || !map || !leaflet || !selectedOrder) {
      if (routeLayerRef.current) { routeLayerRef.current.remove(); routeLayerRef.current = null; }
      setRouteSummary(null);
      return;
    }
    const restLoc = selectedOrder.branchLocation ?? data?.restaurant.location ?? null;
    const waypoints: LatLngCoord[] = [];
    if (selectedOrder.riderLocation) {
      const pickedUp = selectedOrder.deliveryStatus === "PICKED_UP" || selectedOrder.deliveryStatus === "OUT_FOR_DELIVERY";
      waypoints.push(selectedOrder.riderLocation);
      if (pickedUp && selectedOrder.deliveryLocation) {
        waypoints.push(selectedOrder.deliveryLocation);
      } else if (!pickedUp && restLoc) {
        waypoints.push(restLoc);
      }
    } else if (restLoc && selectedOrder.deliveryLocation) {
      waypoints.push(restLoc, selectedOrder.deliveryLocation);
    }

    if (waypoints.length < 2) {
      if (routeLayerRef.current) { routeLayerRef.current.remove(); routeLayerRef.current = null; }
      lastRoutedKeyRef.current = "";
      lastRoutedOriginRef.current = null;
      setRouteSummary(null);
      return;
    }

    const origin = waypoints[0];
    const dest = waypoints[waypoints.length - 1];
    const routeKey = `${selectedOrder.orderId}:${selectedOrder.deliveryStatus ?? "NONE"}:${dest.latitude.toFixed(4)},${dest.longitude.toFixed(4)}`;
    const movedEnough =
      !lastRoutedOriginRef.current ||
      haversineDistanceMeters(lastRoutedOriginRef.current, origin) >= 20;
    if (lastRoutedKeyRef.current === routeKey && !movedEnough) {
      return;
    }

    const controller = new AbortController();
    void resolveRoutePath(waypoints, controller.signal).then((summary) => {
      if (controller.signal.aborted || !mapRef.current || !leafletRef.current || !summary) return;
      lastRoutedKeyRef.current = routeKey;
      lastRoutedOriginRef.current = { ...origin };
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
  }, [mapReady, selectedOrder, data?.restaurant.location]);

  if (!enabled) return null;

  const restLoc = selectedOrder?.branchLocation ?? data?.restaurant.location ?? null;
  const directionsUrl =
    selectedOrder?.riderLocation && restLoc
      ? buildOpenStreetMapDirectionsUrl(selectedOrder.riderLocation, restLoc)
      : null;

  return (
    <section className="owner-resubmit owner-live-map" id="owner-live-map">
      <div className="owner-live-map-head">
        <div>
          <h2>Live rider fleet map</h2>
          <p>Real-time motorbike tracking and active delivery routes for your kitchen orders.</p>
        </div>
        <button type="button" className="restaurant-action-secondary" onClick={() => void loadLiveMap()}>
          <RefreshCw size={14} className="csp-inline-40ec5c5dbf45" />
          Refresh map
        </button>
      </div>

      {loading && <BiteWayLoading variant="inline" message="Loading live rider map..." />}
      {error && <p className="owner-error" role="alert">{error}</p>}

      {!loading && data && (
        <div className="owner-live-map-grid">
          <div className="bw-fleet-map-shell">
            <div className="bw-map-hud-top">
              <div className="bw-map-status-pill">
                <span className={`bw-live-dot ${data.activeOrders.some((o) => Boolean(o.riderLocation)) ? "active" : ""}`} />
                <strong>
                  {data.activeOrders.filter((o) => Boolean(o.riderLocation)).length} live bike(s) active
                </strong>
              </div>
              {selectedOrder?.riderLocation && (
                <button
                  type="button"
                  className="bw-map-ctrl-btn"
                  onClick={() => {
                    if (mapRef.current && selectedOrder.riderLocation) {
                      mapRef.current.setView(
                        [selectedOrder.riderLocation.latitude, selectedOrder.riderLocation.longitude],
                        15,
                        { animate: true }
                      );
                    }
                  }}
                >
                  <LocateFixed size={14} />
                  <span>Focus selected bike</span>
                </button>
              )}
            </div>

            <div ref={setMapContainerEl} className="bw-fleet-map-canvas" />

            <div className="bw-map-hud-bottom">
              <div className="bw-hud-metric">
                <span>Selected order</span>
                <strong>{selectedOrder ? `#${selectedOrder.orderReference}` : "None"}</strong>
              </div>
              <div className="bw-hud-metric">
                <span>ETA / Distance</span>
                <strong>
                  {!selectedOrder
                    ? "No active order"
                    : routeSummary
                    ? `${formatEtaLabel(routeSummary.durationSeconds)} · ${formatDistanceLabel(routeSummary.distanceMeters)}`
                    : "Awaiting GPS"}
                </strong>
              </div>
              <div className="bw-hud-metric">
                <span>Assigned rider</span>
                <strong>{selectedOrder ? selectedOrder.rider?.name ?? "Searching" : "—"}</strong>
              </div>
              {directionsUrl && (
                <a className="owner-action-pill" href={directionsUrl} target="_blank" rel="noreferrer">
                  Open OSM Route
                </a>
              )}
            </div>
          </div>

          <div className="owner-live-orders-list">
            {data.activeOrders.length === 0 ? (
              <p className="owner-live-empty">No active delivery orders are currently in progress.</p>
            ) : (
              data.activeOrders.map((order) => (
                <article
                  key={order.orderId}
                  className={selectedOrder?.orderId === order.orderId ? "is-selected" : ""}
                >
                  <div>
                    <strong>
                      <Bike size={14} className="csp-inline-7a18d59b6f12" />
                      Order #{order.orderReference}
                    </strong>
                    <span>
                      {order.orderStatus}
                      {order.deliveryStatus ? ` · ${order.deliveryStatus.replaceAll("_", " ")}` : ""}
                    </span>
                    <small>
                      {order.rider
                        ? `Rider: ${order.rider.name}${order.rider.vehicleMakeModel ? ` (${order.rider.vehicleMakeModel})` : ""}`
                        : `Assignment: ${order.assignmentStatus ?? "Pending"}`}
                    </small>
                    <small>
                      {order.riderLocation
                        ? `GPS live · ${new Date(order.riderLocation.updatedAt).toLocaleTimeString()}`
                        : "Rider GPS not shared yet"}
                    </small>
                  </div>
                  <button type="button" onClick={() => setSelectedOrderId(order.orderId)}>
                    {selectedOrder?.orderId === order.orderId ? "Tracking" : "Focus"}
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

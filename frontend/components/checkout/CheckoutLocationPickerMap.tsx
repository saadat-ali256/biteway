"use client";

import { useEffect, useRef, useState } from "react";
import type L from "leaflet";
import { Crosshair, MapPin } from "lucide-react";
import "leaflet/dist/leaflet.css";
import { createLocationPinIcon } from "@/services/liveMapHelpers";

export interface CheckoutLocationPickerMapProps {
  value: { latitude: number; longitude: number };
  onChange: (next: { latitude: number; longitude: number }) => void;
  onUseCurrentLocation?: () => void;
  gpsBusy?: boolean;
}

export function CheckoutLocationPickerMap({
  value,
  onChange,
  onUseCurrentLocation,
  gpsBusy = false
}: CheckoutLocationPickerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const leafletRef = useRef<typeof L | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    let active = true;
    let observer: ResizeObserver | null = null;

    void import("leaflet").then((mod) => {
      if (!active || !containerRef.current || mapRef.current) return;
      const leaflet = mod.default ?? mod;
      leafletRef.current = leaflet;

      const map = leaflet.map(containerRef.current, {
        center: [value.latitude, value.longitude],
        zoom: 15,
        zoomControl: false
      });
      leaflet.control.zoom({ position: "bottomright" }).addTo(map);
      leaflet.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap"
      }).addTo(map);

      const marker = leaflet
        .marker([value.latitude, value.longitude], {
          draggable: true,
          icon: createLocationPinIcon(leaflet, "customer", "Drop-off pin")
        })
        .addTo(map);

      marker.on("dragend", () => {
        const pos = marker.getLatLng();
        onChangeRef.current({
          latitude: Number(pos.lat.toFixed(6)),
          longitude: Number(pos.lng.toFixed(6))
        });
      });

      map.on("click", (event: L.LeafletMouseEvent) => {
        const nextLat = Number(event.latlng.lat.toFixed(6));
        const nextLng = Number(event.latlng.lng.toFixed(6));
        marker.setLatLng([nextLat, nextLng]);
        onChangeRef.current({ latitude: nextLat, longitude: nextLng });
      });

      mapRef.current = map;
      markerRef.current = marker;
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
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
      leafletRef.current = null;
    };
    // Initialize map once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mapReady || !mapRef.current || !markerRef.current) return;
    const current = markerRef.current.getLatLng();
    if (
      Math.abs(current.lat - value.latitude) > 0.00001 ||
      Math.abs(current.lng - value.longitude) > 0.00001
    ) {
      markerRef.current.setLatLng([value.latitude, value.longitude]);
      mapRef.current.panTo([value.latitude, value.longitude], { animate: true });
    }
  }, [mapReady, value.latitude, value.longitude]);

  return (
    <div className="bw-checkout-map-picker">
      <div className="bw-checkout-map-toolbar">
        <span><MapPin size={14} /> Drag the pin or tap anywhere on the map to mark your exact doorstep</span>
        {onUseCurrentLocation && (
          <button
            type="button"
            className="bw-map-ctrl-btn"
            disabled={gpsBusy}
            onClick={onUseCurrentLocation}
          >
            <Crosshair size={14} />
            <span>{gpsBusy ? "Locating..." : "Use my GPS"}</span>
          </button>
        )}
      </div>
      <div ref={containerRef} className="bw-checkout-map-canvas" />
    </div>
  );
}

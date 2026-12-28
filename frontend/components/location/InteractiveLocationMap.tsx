"use client";

import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { LocateFixed, MapPin, Search } from "lucide-react";
import {
  reverseGeocodeLocation,
  searchAddressSuggestions,
  type GeocodedAddressResult
} from "@/services/locationService";
import {
  formatGpsAccuracyWarning,
  getRecommendedZoomForAccuracy,
  normalizeGpsAccuracy,
  shouldAcceptGpsReading,
  type GpsReadingSample
} from "@/components/location/gpsPositionRefiner";

export interface SelectedMapPoint {
  latitude: number;
  longitude: number;
  geocoded?: GeocodedAddressResult | null;
  source: "gps" | "search" | "map_pin";
}

interface InteractiveLocationMapProps {
  value: { latitude: number; longitude: number } | null;
  onChange: (point: SelectedMapPoint) => void;
  radiusKm?: number | null;
  compact?: boolean;
  defaultCenter?: { latitude: number; longitude: number };
  gpsButtonLabel?: string;
  searchPlaceholder?: string;
  pinHint?: string;
}

const DEFAULT_CENTER = { latitude: 31.5204, longitude: 74.3587 };

export function InteractiveLocationMap({
  value,
  onChange,
  radiusKm = null,
  compact = false,
  defaultCenter = DEFAULT_CENTER,
  gpsButtonLabel = "Use GPS",
  searchPlaceholder = "Search street, neighborhood, or landmark",
  pinHint = "Drag the teal pin or tap anywhere on the map to set the exact position."
}: InteractiveLocationMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const circleRef = useRef<any>(null);
  const gpsAccuracyCircleRef = useRef<any>(null);
  const leafletRef = useRef<any>(null);
  const reverseAbortRef = useRef<AbortController | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const gpsWatchIdRef = useRef<number | null>(null);
  const gpsStopTimerRef = useRef<number | null>(null);
  const gpsBestReadingRef = useRef<GpsReadingSample | null>(null);
  const userTypedQueryRef = useRef(false);
  const biasRef = useRef<{ latitude: number; longitude: number }>(value ?? defaultCenter);
  biasRef.current = value ?? defaultCenter;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [suggestions, setSuggestions] = useState<GeocodedAddressResult[]>([]);
  const [detectingGps, setDetectingGps] = useState(false);
  const [refiningGps, setRefiningGps] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [lastLabel, setLastLabel] = useState("");
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [gpsWarning, setGpsWarning] = useState("");
  const [warning, setWarning] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const clean = searchQuery.trim();
    if (!userTypedQueryRef.current || clean.length < 3) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      userTypedQueryRef.current = false;
      const bias = biasRef.current;
      setSearching(true);
      void searchAddressSuggestions(clean, controller.signal, 6, bias)
        .then((res) => {
          if (controller.signal.aborted) return;
          setSuggestions(res.results);
          if (res.unavailable) {
            setWarning("Address search service is temporarily busy. You can still move the pin directly on the map.");
          } else {
            setWarning("");
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const stopGpsWatch = useCallback(() => {
    if (gpsStopTimerRef.current !== null) {
      window.clearTimeout(gpsStopTimerRef.current);
      gpsStopTimerRef.current = null;
    }
    if (gpsWatchIdRef.current !== null && typeof navigator !== "undefined" && "geolocation" in navigator) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      gpsWatchIdRef.current = null;
    }
    setDetectingGps(false);
    setRefiningGps(false);
  }, []);

  const clearGpsAccuracyCircle = useCallback(() => {
    if (gpsAccuracyCircleRef.current) {
      gpsAccuracyCircleRef.current.remove();
      gpsAccuracyCircleRef.current = null;
    }
  }, []);

  const syncGpsAccuracyHalo = useCallback(
    (latitude: number, longitude: number, accuracyMeters: number | null) => {
      const map = mapRef.current;
      const L = leafletRef.current;
      if (!map || !L) return;
      if (accuracyMeters === null || accuracyMeters <= 60) {
        clearGpsAccuracyCircle();
        return;
      }
      const visualRadius = Math.min(accuracyMeters, 8000);
      if (!gpsAccuracyCircleRef.current) {
        gpsAccuracyCircleRef.current = L.circle([latitude, longitude], {
          radius: visualRadius,
          color: "#d97706",
          fillColor: "#f59e0b",
          fillOpacity: 0.08,
          weight: 1.5,
          dashArray: "4 4",
          interactive: false
        }).addTo(map);
      } else {
        gpsAccuracyCircleRef.current.setLatLng([latitude, longitude]);
        gpsAccuracyCircleRef.current.setRadius(visualRadius);
      }
    },
    [clearGpsAccuracyCircle]
  );

  const applyCoordinates = useCallback(
    async (
      latitude: number,
      longitude: number,
      source: "gps" | "search" | "map_pin",
      knownGeocode?: GeocodedAddressResult | null
    ) => {
      setError("");
      setWarning("");
      if (source !== "gps") {
        clearGpsAccuracyCircle();
        setGpsWarning("");
        setGpsAccuracyMeters(null);
      }

      if (knownGeocode) {
        setLastLabel(knownGeocode.displayName);
        onChangeRef.current({ latitude, longitude, geocoded: knownGeocode, source });
        return;
      }

      onChangeRef.current({ latitude, longitude, geocoded: null, source });
      reverseAbortRef.current?.abort();
      const controller = new AbortController();
      reverseAbortRef.current = controller;
      setReversing(true);
      try {
        const res = await reverseGeocodeLocation(latitude, longitude, controller.signal);
        if (controller.signal.aborted) return;
        setLastLabel(res.location.displayName);
        if (res.unavailable) {
          setWarning("Map address lookup was busy; you can still refine the street details manually.");
        }
        onChangeRef.current({ latitude, longitude, geocoded: res.location, source });
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        setWarning("Unable to look up the street name automatically; coordinates are still saved accurately.");
      } finally {
        if (!controller.signal.aborted) {
          setReversing(false);
        }
      }
    },
    [clearGpsAccuracyCircle]
  );

  const syncPinVisual = useCallback(
    (latitude: number, longitude: number, recenter = false, targetZoom?: number) => {
      const map = mapRef.current;
      const L = leafletRef.current;
      if (!map || !L) return;

      if (!markerRef.current) {
        const icon = L.divIcon({
          className: "bw-pin-marker-wrap",
          html: '<div class="bw-draggable-pin"><div class="bw-draggable-pin-dot"></div></div>',
          iconSize: [34, 34],
          iconAnchor: [17, 34]
        });
        const marker = L.marker([latitude, longitude], {
          draggable: true,
          autoPan: true,
          icon
        }).addTo(map);
        marker.on("dragstart", () => {
          stopGpsWatch();
          clearGpsAccuracyCircle();
          userTypedQueryRef.current = false;
          searchAbortRef.current?.abort();
          setSuggestions([]);
        });
        marker.on("dragend", () => {
          const pos = marker.getLatLng();
          void applyCoordinates(pos.lat, pos.lng, "map_pin");
        });
        markerRef.current = marker;
      } else {
        markerRef.current.setLatLng([latitude, longitude]);
      }

      if (radiusKm && radiusKm > 0) {
        const radiusMeters = radiusKm * 1000;
        if (!circleRef.current) {
          circleRef.current = L.circle([latitude, longitude], {
            radius: radiusMeters,
            color: "#0f766e",
            fillColor: "#0d9488",
            fillOpacity: 0.12,
            weight: 2
          }).addTo(map);
        } else {
          circleRef.current.setLatLng([latitude, longitude]);
          circleRef.current.setRadius(radiusMeters);
        }
      } else if (circleRef.current) {
        circleRef.current.remove();
        circleRef.current = null;
      }

      if (recenter) {
        const nextZoom = typeof targetZoom === "number" ? targetZoom : Math.max(map.getZoom() || 15, 15);
        map.setView([latitude, longitude], nextZoom, { animate: false });
      }
    },
    [applyCoordinates, clearGpsAccuracyCircle, radiusKm, stopGpsWatch]
  );

  useEffect(() => {
    let active = true;
    const container = containerRef.current;
    if (!container) return;

    const startLat = value?.latitude ?? defaultCenter.latitude;
    const startLng = value?.longitude ?? defaultCenter.longitude;

    void import("leaflet").then((mod) => {
      if (!active || !containerRef.current) return;
      const L = mod.default;
      leafletRef.current = L;

      const map = L.map(containerRef.current, {
        center: [startLat, startLng],
        zoom: value ? 16 : 13,
        tapTolerance: 15
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap contributors",
        maxZoom: 19
      }).addTo(map);

      map.on("click", (event: any) => {
        stopGpsWatch();
        clearGpsAccuracyCircle();
        userTypedQueryRef.current = false;
        searchAbortRef.current?.abort();
        setSuggestions([]);
        const { lat, lng } = event.latlng;
        syncPinVisual(lat, lng, false);
        void applyCoordinates(lat, lng, "map_pin");
      });

      mapRef.current = map;
      if (value) {
        syncPinVisual(value.latitude, value.longitude, false);
      }
      setTimeout(() => map.invalidateSize(), 120);
    });

    return () => {
      active = false;
      stopGpsWatch();
      reverseAbortRef.current?.abort();
      searchAbortRef.current?.abort();
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markerRef.current = null;
        circleRef.current = null;
        gpsAccuracyCircleRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!value) return;
    syncPinVisual(value.latitude, value.longitude, false);
  }, [value?.latitude, value?.longitude, radiusKm, syncPinVisual]);

  async function handleSearchSubmit(event?: React.FormEvent) {
    if (event) event.preventDefault();
    const clean = searchQuery.trim();
    if (clean.length < 2) {
      setError("Enter at least 2 characters to search an address.");
      return;
    }
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    setSearching(true);
    setError("");
    setWarning("");
    try {
      const res = await searchAddressSuggestions(clean, controller.signal, 6, value ?? defaultCenter);
      if (controller.signal.aborted) return;
      setSuggestions(res.results);
      if (res.unavailable) {
        setWarning("Address search service is temporarily busy. You can still move the pin directly on the map.");
      } else if (res.results.length === 0) {
        setWarning("No matching address was found. Try a broader neighborhood/street name or drag the map pin manually.");
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError("Unable to search addresses right now.");
    } finally {
      if (!controller.signal.aborted) {
        setSearching(false);
      }
    }
  }

  function handleSelectSuggestion(item: GeocodedAddressResult) {
    stopGpsWatch();
    clearGpsAccuracyCircle();
    userTypedQueryRef.current = false;
    searchAbortRef.current?.abort();
    setSuggestions([]);
    setSearchQuery(item.displayName);
    syncPinVisual(item.latitude, item.longitude, true, 16);
    void applyCoordinates(item.latitude, item.longitude, "search", item);
  }

  function handleDetectGps() {
    stopGpsWatch();
    clearGpsAccuracyCircle();
    userTypedQueryRef.current = false;
    searchAbortRef.current?.abort();
    setSuggestions([]);
    if (typeof window !== "undefined" && !window.isSecureContext) {
      setError("Live GPS requires HTTPS or localhost. Move the map pin or search an address instead.");
      return;
    }
    if (!("geolocation" in navigator)) {
      setError("Location services are unavailable in this browser. Move the map pin or search an address instead.");
      return;
    }
    gpsBestReadingRef.current = null;
    setDetectingGps(true);
    setRefiningGps(true);
    setError("");
    setWarning("");
    setGpsWarning("");
    setGpsAccuracyMeters(null);

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
          if (!gpsBestReadingRef.current) {
            stopGpsWatch();
            setError("Received invalid GPS coordinates from your device. Please drag the pin manually.");
          }
          return;
        }
        const roundedAcc = normalizeGpsAccuracy(accuracy);
        const candidate: GpsReadingSample = { latitude, longitude, accuracy: roundedAcc };
        if (!shouldAcceptGpsReading(gpsBestReadingRef.current, candidate)) {
          return;
        }
        gpsBestReadingRef.current = candidate;
        setDetectingGps(false);
        setGpsAccuracyMeters(roundedAcc);
        setGpsWarning(formatGpsAccuracyWarning(roundedAcc));
        syncPinVisual(latitude, longitude, true, getRecommendedZoomForAccuracy(roundedAcc));
        syncGpsAccuracyHalo(latitude, longitude, roundedAcc);
        void applyCoordinates(latitude, longitude, "gps");
        if (roundedAcc !== null && roundedAcc <= 50) {
          stopGpsWatch();
        }
      },
      (geoErr) => {
        if (gpsBestReadingRef.current && geoErr.code !== geoErr.PERMISSION_DENIED) {
          stopGpsWatch();
          return;
        }
        stopGpsWatch();
        setGpsWarning("");
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setError("Location permission was denied. Drag the pin or search for your address manually.");
        } else if (geoErr.code === geoErr.POSITION_UNAVAILABLE) {
          setError("Location services appear disabled or unavailable. Place the pin manually on the map.");
        } else if (geoErr.code === geoErr.TIMEOUT) {
          setError("GPS detection timed out. Please try again or drag the map pin manually.");
        } else {
          setError("Unable to detect current GPS position. Please place the pin manually on the map.");
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
    gpsWatchIdRef.current = watchId;
    gpsStopTimerRef.current = window.setTimeout(() => {
      stopGpsWatch();
    }, 8500);
  }

  return (
    <div className="bw-map-picker-shell">
      <div className="bw-map-picker-controls">
        <div className="bw-map-search-wrap">
          <div className="bw-map-search-row">
            <Search size={16} aria-hidden="true" />
            <input
              type="text"
              className="bw-map-search-input"
              value={searchQuery}
              onChange={(e) => {
                userTypedQueryRef.current = true;
                setSearchQuery(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleSearchSubmit();
                }
              }}
              placeholder={searchPlaceholder}
              aria-label="Search address"
            />
            <button
              type="button"
              className="bw-map-search-btn"
              onClick={() => void handleSearchSubmit()}
              disabled={searching}
            >
              {searching ? "Searching..." : "Search"}
            </button>
          </div>
          {suggestions.length > 0 && (
            <ul className="bw-map-suggestions" role="listbox" aria-label="Address suggestions">
              {suggestions.map((item, idx) => (
                <li key={`${item.latitude}-${item.longitude}-${idx}`}>
                  <button
                    type="button"
                    className="bw-map-suggestion-item"
                    onClick={() => handleSelectSuggestion(item)}
                  >
                    <span className="bw-map-suggestion-title">{item.streetAddress || item.displayName}</span>
                    <span className="bw-map-suggestion-sub">{item.displayName}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <button
          type="button"
          className="bw-map-gps-btn"
          onClick={handleDetectGps}
          disabled={detectingGps}
        >
          <LocateFixed size={16} aria-hidden="true" />
          <span>{detectingGps ? "Detecting..." : refiningGps ? "Refining GPS..." : gpsButtonLabel}</span>
        </button>
      </div>

      <div className="bw-map-canvas-frame">
        <div
          ref={containerRef}
          className={`bw-map-canvas-el${compact ? " compact" : ""}`}
          aria-label="Interactive location pin map"
        />
        {value && (
          <button
            type="button"
            className="bw-map-recenter-btn"
            onClick={() => syncPinVisual(value.latitude, value.longitude, true)}
          >
            Center on pin
          </button>
        )}
      </div>

      <div className="bw-map-pin-readout">
        <span>
          <MapPin size={14} aria-hidden="true" />{" "}
          {reversing
            ? "Looking up address for pin..."
            : lastLabel || pinHint}
        </span>
        {value && (
          <span className="bw-map-pin-coords">
            {value.latitude.toFixed(5)}, {value.longitude.toFixed(5)}
            {gpsAccuracyMeters !== null ? ` (±${gpsAccuracyMeters} m)` : ""}
          </span>
        )}
      </div>

      {gpsWarning && (
        <div className="bw-map-alert bw-map-gps-warning">
          {gpsWarning}
          {refiningGps && !detectingGps ? " Still checking for a more accurate GPS lock…" : ""}
        </div>
      )}
      {!gpsWarning && refiningGps && !detectingGps && (
        <div className="bw-map-alert">Refining GPS lock for higher accuracy…</div>
      )}
      {warning && <div className="bw-map-alert">{warning}</div>}
      {error && (
        <div className="bw-map-alert error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

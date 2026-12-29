"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { MapPin, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import { InteractiveLocationMap, type SelectedMapPoint } from "@/components/location/InteractiveLocationMap";
import { syncCartWithLocation } from "@/services/cartService";
import type { ConfirmedCustomerLocation } from "@/services/locationService";
import { useBodyScrollLock } from "@/utils/bodyScrollLock";

type CartDistanceConflict = {
  restaurantName: string;
  pendingLocation: ConfirmedCustomerLocation;
};

export function CustomerLocationModal() {
  const router = useRouter();
  const pathname = usePathname();
  const { user } = useAuth();
  const { confirmedLocation, modalOpen, closeLocationModal, confirmLocation } = useCustomerLocation();
  const [pin, setPin] = useState<{ latitude: number; longitude: number } | null>(null);
  const [pinSource, setPinSource] = useState<"gps" | "search" | "map_pin">("map_pin");
  const [displayAddress, setDisplayAddress] = useState("");
  const [streetAddress, setStreetAddress] = useState("");
  const [houseNumber, setHouseNumber] = useState("");
  const [apartment, setApartment] = useState("");
  const [area, setArea] = useState("");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [deliveryInstructions, setDeliveryInstructions] = useState("");
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const confirmInFlightRef = useRef(false);
  const [cartConflict, setCartConflict] = useState<CartDistanceConflict | null>(null);
  const isOpen = modalOpen || Boolean(cartConflict);

  useBodyScrollLock(isOpen);

  useEffect(() => {
    if (!modalOpen) return;
    setError("");
    setCartConflict(null);
    confirmInFlightRef.current = false;
    if (confirmedLocation) {
      setPin({ latitude: confirmedLocation.latitude, longitude: confirmedLocation.longitude });
      setPinSource(confirmedLocation.source);
      setDisplayAddress(confirmedLocation.displayAddress);
      setStreetAddress(confirmedLocation.streetAddress);
      setHouseNumber(confirmedLocation.houseNumber);
      setApartment(confirmedLocation.apartment);
      setArea(confirmedLocation.area);
      setCity(confirmedLocation.city);
      setCountry(confirmedLocation.country);
      setPostalCode(confirmedLocation.postalCode);
      setDeliveryInstructions(confirmedLocation.deliveryInstructions);
    }
  }, [modalOpen, confirmedLocation]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (cartConflict) {
        setCartConflict(null);
        closeLocationModal();
      } else if (!confirmInFlightRef.current) {
        closeLocationModal();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, cartConflict, closeLocationModal]);

  if (!isOpen || typeof document === "undefined") return null;

  function handleMapChange(next: SelectedMapPoint) {
    setError("");
    setPin({ latitude: next.latitude, longitude: next.longitude });
    setPinSource(next.source);
    if (next.geocoded) {
      setDisplayAddress(next.geocoded.displayName);
      if (next.geocoded.streetAddress) setStreetAddress(next.geocoded.streetAddress);
      if (next.geocoded.area) setArea(next.geocoded.area);
      if (next.geocoded.city) setCity(next.geocoded.city);
      if (next.geocoded.country) setCountry(next.geocoded.country);
      if (next.geocoded.postalCode) setPostalCode(next.geocoded.postalCode);
    }
  }

  async function handleConfirm() {
    if (!pin || confirming || confirmInFlightRef.current) {
      if (!pin) setError("Please tap the map, drag the pin, search an address, or use GPS first.");
      return;
    }
    confirmInFlightRef.current = true;
    const cleanStreet = streetAddress.trim();
    const resolvedDisplay =
      [houseNumber.trim(), cleanStreet || displayAddress.trim(), area.trim(), city.trim()]
        .filter(Boolean)
        .join(", ") || `${pin.latitude.toFixed(5)}, ${pin.longitude.toFixed(5)}`;

    const nextLocation: ConfirmedCustomerLocation = {
      latitude: pin.latitude,
      longitude: pin.longitude,
      displayAddress: resolvedDisplay,
      streetAddress: cleanStreet || displayAddress.trim() || `${pin.latitude.toFixed(5)}, ${pin.longitude.toFixed(5)}`,
      houseNumber: houseNumber.trim(),
      apartment: apartment.trim(),
      area: area.trim(),
      city: city.trim(),
      country: country.trim(),
      postalCode: postalCode.trim(),
      deliveryInstructions: deliveryInstructions.trim(),
      confirmedAt: new Date().toISOString(),
      source: pinSource
    };

    if (user?.role === "CUSTOMER") {
      setConfirming(true);
      try {
        const preview = await syncCartWithLocation(nextLocation.latitude, nextLocation.longitude, { dryRun: true });
        if (preview.outOfRadius) {
          closeLocationModal();
          setCartConflict({
            restaurantName: preview.previousRestaurantName || "This restaurant",
            pendingLocation: nextLocation
          });
          return;
        }
      } catch {
        // Proceed cleanly and let CustomerLocationProvider reconcile in background.
      } finally {
        setConfirming(false);
        confirmInFlightRef.current = false;
      }
    } else {
      confirmInFlightRef.current = false;
    }

    confirmLocation(nextLocation);
  }

  function handleBackToPreviousLocation() {
    setCartConflict(null);
    closeLocationModal();
  }

  function handleBrowseOtherRestaurants() {
    if (!cartConflict) return;
    const nextLocation = cartConflict.pendingLocation;
    setCartConflict(null);
    confirmLocation(nextLocation);
    if (pathname?.startsWith("/restaurants/") || pathname === "/cart" || pathname === "/checkout") {
      router.push("/");
    }
  }

  if (cartConflict) {
    return createPortal(
      <div
        className="bw-loc-modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bw-cart-conflict-title"
        onClick={handleBackToPreviousLocation}
      >
        <div className="bw-loc-conflict-card" onClick={(event) => event.stopPropagation()}>
          <div className="bw-loc-modal-header">
            <h2 id="bw-cart-conflict-title">{cartConflict.restaurantName} is a little too far from you</h2>
            <button
              type="button"
              className="bw-loc-close-btn"
              aria-label="Close location conflict dialog"
              onClick={handleBackToPreviousLocation}
            >
              <X size={18} />
            </button>
          </div>
          <p className="bw-loc-conflict-body">
            Browse other restaurants or change your location back.
          </p>
          <div className="bw-loc-conflict-actions">
            <button type="button" className="bw-loc-btn-secondary" onClick={handleBackToPreviousLocation}>
              Back to previous location
            </button>
            <button type="button" className="bw-loc-btn-primary" onClick={handleBrowseOtherRestaurants}>
              Browse other restaurants
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div
      className="bw-loc-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bw-customer-location-modal-title"
      onClick={() => {
        if (!confirming) closeLocationModal();
      }}
    >
      <div className="bw-loc-modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="bw-loc-modal-header">
          <div className="bw-loc-modal-header-copy">
            <h2 id="bw-customer-location-modal-title">Select delivery location</h2>
            <p className="bw-loc-modal-subtitle">
              Search, detect via GPS, or drag the pin to your exact doorstep. Only restaurants within 5 km will be shown.
            </p>
          </div>
          <button
            type="button"
            className="bw-loc-close-btn"
            aria-label="Close location selector"
            onClick={closeLocationModal}
          >
            <X size={18} />
          </button>
        </div>

        <div className="bw-loc-modal-body">
          <InteractiveLocationMap
            value={pin}
            onChange={handleMapChange}
            pinHint="Click anywhere on the map or drag the pin. You can move it as many times as needed before confirming."
          />

          <div className="bw-loc-details-grid">
            <label className="bw-loc-field">
              <span>House / Building No.</span>
              <input
                type="text"
                className="bw-loc-input"
                value={houseNumber}
                onChange={(e) => setHouseNumber(e.target.value)}
                placeholder="e.g. House 42-B"
                maxLength={80}
              />
            </label>
            <label className="bw-loc-field">
              <span>Apartment / Floor</span>
              <input
                type="text"
                className="bw-loc-input"
                value={apartment}
                onChange={(e) => setApartment(e.target.value)}
                placeholder="e.g. Apt 3A, 2nd Floor"
                maxLength={80}
              />
            </label>
            <label className="bw-loc-field full">
              <span>Street / Road</span>
              <input
                type="text"
                className="bw-loc-input"
                value={streetAddress}
                onChange={(e) => setStreetAddress(e.target.value)}
                placeholder="Street name or landmark"
                maxLength={240}
              />
            </label>
            <label className="bw-loc-field">
              <span>Area / Neighborhood</span>
              <input
                type="text"
                className="bw-loc-input"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                placeholder="Neighborhood or block"
                maxLength={100}
              />
            </label>
            <label className="bw-loc-field">
              <span>City</span>
              <input
                type="text"
                className="bw-loc-input"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="City"
                maxLength={80}
              />
            </label>
            <label className="bw-loc-field full">
              <span>Delivery instructions for rider</span>
              <input
                type="text"
                className="bw-loc-input"
                value={deliveryInstructions}
                onChange={(e) => setDeliveryInstructions(e.target.value)}
                placeholder="e.g. Call on arrival, leave with security guard"
                maxLength={300}
              />
            </label>
          </div>

          {pin && (
            <div className="bw-map-pin-readout">
              <span>
                <MapPin size={14} aria-hidden="true" />{" "}
                <strong>Confirmed pin:</strong>{" "}
                {[houseNumber.trim(), streetAddress.trim() || displayAddress.trim(), area.trim(), city.trim()]
                  .filter(Boolean)
                  .join(", ") || `${pin.latitude.toFixed(5)}, ${pin.longitude.toFixed(5)}`}
              </span>
            </div>
          )}

          {error && (
            <div className="bw-map-alert error" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="bw-loc-modal-actions">
          <button type="button" className="bw-loc-btn-secondary" onClick={closeLocationModal}>
            Cancel
          </button>
          <button type="button" className="bw-loc-btn-primary" onClick={() => void handleConfirm()} disabled={!pin || confirming}>
            {confirming ? "Checking location…" : "Confirm Location"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

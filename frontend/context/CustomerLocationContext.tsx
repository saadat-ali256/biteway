"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { ConfirmedCustomerLocation } from "@/services/locationService";

const STORAGE_KEY = "biteway_confirmed_customer_location_v1";
export const CUSTOMER_LOCATION_CHANGED_EVENT = "biteway:customer-location-changed";

interface CustomerLocationContextValue {
  confirmedLocation: ConfirmedCustomerLocation | null;
  locationRevision: number;
  hydrated: boolean;
  modalOpen: boolean;
  openLocationModal: () => void;
  closeLocationModal: () => void;
  confirmLocation: (location: ConfirmedCustomerLocation) => void;
  clearLocation: () => void;
}

const CustomerLocationContext = createContext<CustomerLocationContextValue | undefined>(undefined);

function isValidStoredLocation(value: unknown): value is ConfirmedCustomerLocation {
  if (!value || typeof value !== "object") return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.latitude === "number" &&
    Number.isFinite(obj.latitude) &&
    obj.latitude >= -90 &&
    obj.latitude <= 90 &&
    typeof obj.longitude === "number" &&
    Number.isFinite(obj.longitude) &&
    obj.longitude >= -180 &&
    obj.longitude <= 180 &&
    typeof obj.displayAddress === "string"
  );
}

export function CustomerLocationProvider({ children }: { children: ReactNode }) {
  const [confirmedLocation, setConfirmedLocation] = useState<ConfirmedCustomerLocation | null>(null);
  const [locationRevision, setLocationRevision] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (isValidStoredLocation(parsed)) {
          setConfirmedLocation(parsed);
        } else {
          window.localStorage.removeItem(STORAGE_KEY);
        }
      }
    } catch {
      // Ignore malformed storage entries
    } finally {
      setHydrated(true);
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      try {
        if (!event.newValue) {
          setConfirmedLocation(null);
          setLocationRevision((r) => r + 1);
          return;
        }
        const parsed = JSON.parse(event.newValue);
        if (isValidStoredLocation(parsed)) {
          setConfirmedLocation(parsed);
          setLocationRevision((r) => r + 1);
        }
      } catch {
        // Ignore
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const confirmLocation = useCallback((location: ConfirmedCustomerLocation) => {
    setConfirmedLocation(location);
    setLocationRevision((r) => r + 1);
    setModalOpen(false);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(location));
    } catch {
      // Storage quota fallback
    }
    window.dispatchEvent(new CustomEvent(CUSTOMER_LOCATION_CHANGED_EVENT, { detail: location }));
  }, []);

  const clearLocation = useCallback(() => {
    setConfirmedLocation(null);
    setLocationRevision((r) => r + 1);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore
    }
    window.dispatchEvent(new CustomEvent(CUSTOMER_LOCATION_CHANGED_EVENT, { detail: null }));
  }, []);

  const openLocationModal = useCallback(() => setModalOpen(true), []);
  const closeLocationModal = useCallback(() => setModalOpen(false), []);

  return (
    <CustomerLocationContext.Provider
      value={{
        confirmedLocation,
        locationRevision,
        hydrated,
        modalOpen,
        openLocationModal,
        closeLocationModal,
        confirmLocation,
        clearLocation
      }}
    >
      {children}
    </CustomerLocationContext.Provider>
  );
}

export function useCustomerLocation() {
  const ctx = useContext(CustomerLocationContext);
  if (!ctx) {
    throw new Error("useCustomerLocation must be used within CustomerLocationProvider.");
  }
  return ctx;
}

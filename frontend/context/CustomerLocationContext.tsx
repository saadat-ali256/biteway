"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { syncCartWithLocation } from "@/services/cartService";
import {
  getSavedCustomerLocation,
  saveCustomerLocation,
  type ConfirmedCustomerLocation
} from "@/services/locationService";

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

function readStoredBrowserLocation(): ConfirmedCustomerLocation | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (isValidStoredLocation(parsed)) {
      return parsed;
    }
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore malformed storage entries
  }
  return null;
}

export function CustomerLocationProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const [confirmedLocation, setConfirmedLocation] = useState<ConfirmedCustomerLocation | null>(null);
  const [locationRevision, setLocationRevision] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const lastCartSyncKeyRef = useRef("");
  const serverHydratedUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    const initial = readStoredBrowserLocation();
    if (initial) {
      setConfirmedLocation(initial);
    }
    setHydrated(true);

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
    if (user?.role === "CUSTOMER") {
      void saveCustomerLocation(location).catch(() => undefined);
    }
    window.dispatchEvent(new CustomEvent(CUSTOMER_LOCATION_CHANGED_EVENT, { detail: location }));
  }, [user?.role]);

  useEffect(() => {
    if (!hydrated || authLoading) return;
    if (!user || user.role !== "CUSTOMER") {
      serverHydratedUserIdRef.current = null;
      return;
    }
    if (serverHydratedUserIdRef.current === user.id) return;
    serverHydratedUserIdRef.current = user.id;

    // Once a location is set in this browser, keep it pinned until the user changes it here.
    const existingLocal = readStoredBrowserLocation();
    if (existingLocal) {
      void saveCustomerLocation(existingLocal).catch(() => undefined);
      return;
    }

    let active = true;
    const controller = new AbortController();
    void getSavedCustomerLocation(controller.signal)
      .then((serverLoc) => {
        if (!active) return;
        if (readStoredBrowserLocation()) return;
        if (serverLoc && isValidStoredLocation(serverLoc)) {
          setConfirmedLocation(serverLoc);
          setLocationRevision((r) => r + 1);
          try {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(serverLoc));
          } catch {
            // Ignore
          }
          window.dispatchEvent(new CustomEvent(CUSTOMER_LOCATION_CHANGED_EVENT, { detail: serverLoc }));
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
      controller.abort();
    };
  }, [authLoading, hydrated, user]);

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

  useEffect(() => {
    if (!hydrated || authLoading || user?.role !== "CUSTOMER" || !confirmedLocation) return;
    const syncKey = `${user.id}:${locationRevision}:${confirmedLocation.latitude.toFixed(6)},${confirmedLocation.longitude.toFixed(6)}`;
    if (lastCartSyncKeyRef.current === syncKey) return;
    lastCartSyncKeyRef.current = syncKey;
    void syncCartWithLocation(confirmedLocation.latitude, confirmedLocation.longitude).catch(() => undefined);
  }, [authLoading, confirmedLocation, hydrated, locationRevision, user]);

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

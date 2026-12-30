"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Banknote, Bell, FileText, Home, LayoutDashboard, LifeBuoy, MapPin, Maximize2, MessageCircle, MessageSquareHeart, Minimize2, Navigation, Package, RefreshCw, Settings, Store, UserRound, Wallet, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { createClientUuid } from "@/utils/uuid";
import { useMobileDrawerEffect } from "@/utils/useMobileDrawerEffect";
import { NotificationBell } from "@/components/notifications/NotificationBell";
const RiderPayoutsPanel = dynamic(
  () => import("@/components/rider/RiderPayoutsPanel").then((m) => m.RiderPayoutsPanel),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading earnings wallet…" /> }
);
const RiderDeliveryMap = dynamic(
  () => import("@/components/rider/RiderDeliveryMap").then((m) => m.RiderDeliveryMap),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading delivery map" /> }
);
import { BrandLogo } from "@/components/layout/BrandLogo";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { RiderDocumentResubmissionForm } from "@/components/rider/RiderDocumentResubmissionForm";
import { RiderOverviewPanel } from "@/components/rider/RiderOverviewPanel";
import { isRiderLicenseExpiryValid } from "@/services/riderDocumentRequirements";
import { apiClient, ApiError } from "@/services/apiClient";
import { WorkspaceLoadingSkeleton } from "@/components/workspace/WorkspaceLoadingSkeleton";
import {
  NOTIFICATION_RECEIVED_EVENT,
  NOTIFICATION_SOCKET_CONNECTED_EVENT,
  NOTIFICATION_SOCKET_DISCONNECTED_EVENT,
  RIDER_CUSTOMER_LOCATION_CLEARED_EVENT,
  type AppNotification
} from "@/services/notificationService";
import { logout } from "@/services/authService";
import { clearCustomerDestination } from "@/services/riderLocationUpdate";
import {
  createSupportTicket,
  escalateSupportTicket,
  listSupportTickets,
  sendSupportMessage,
  type SupportTicket
} from "@/services/marketplaceService";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";
import { haversineDistanceMeters } from "@/services/liveMapHelpers";
import { openLiveChatBox } from "@/services/floatingDockEvents";

let lastDeliveryGpsPush: { deliveryId: string; atMs: number; coords: { latitude: number; longitude: number } } | null = null;
let lastKnownBrowserLocation: {
  coords: {
    latitude: number;
    longitude: number;
    accuracy?: number;
    heading?: number;
    speed?: number;
    recordedAt?: string;
  };
  capturedAtMs: number;
} | null = null;

function toRiderGpsPayload(coords: GeolocationCoordinates) {
  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    ...(typeof coords.accuracy === "number" && Number.isFinite(coords.accuracy) && coords.accuracy >= 0 && coords.accuracy <= 5000
      ? { accuracy: Math.round(coords.accuracy) }
      : {}),
    ...(typeof coords.heading === "number" && Number.isFinite(coords.heading) && coords.heading >= 0 && coords.heading <= 360
      ? { heading: coords.heading }
      : {}),
    ...(typeof coords.speed === "number" && Number.isFinite(coords.speed) && coords.speed >= 0 && coords.speed <= 150
      ? { speed: coords.speed }
      : {}),
    recordedAt: new Date().toISOString()
  };
}

function getCachedBrowserLocation(maxAgeMs = 120_000) {
  if (!lastKnownBrowserLocation) return null;
  if (Date.now() - lastKnownBrowserLocation.capturedAtMs > maxAgeMs) return null;
  return {
    ...lastKnownBrowserLocation.coords,
    recordedAt: new Date(lastKnownBrowserLocation.capturedAtMs).toISOString()
  };
}

async function captureQuickBrowserLocation(timeoutMs = 2500) {
  const cached = getCachedBrowserLocation(300_000);
  if (cached) return cached;
  if (typeof window === "undefined" || !window.isSecureContext || !navigator.geolocation) return null;
  try {
    if (typeof navigator.permissions?.query === "function") {
      try {
        const permission = await navigator.permissions.query({ name: "geolocation" });
        if (permission.state === "denied") return null;
      } catch {
        // Permissions API unsupported; fall back directly to getCurrentPosition.
      }
    }
    const position = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        maximumAge: 180_000,
        timeout: timeoutMs
      });
    });
    const payload = toRiderGpsPayload(position.coords);
    lastKnownBrowserLocation = { coords: payload, capturedAtMs: Date.now() };
    return payload;
  } catch {
    return null;
  }
}
import {
  acceptRiderAssignment,
  claimRiderDeliveryRequest,
  getOpenDeliveryRequests,
  getCurrentAssignment,
  getRiderAvailability,
  getRiderDashboard,
  getRiderDeliveries,
  getRiderDocument,
  getRiderEarnings,
  downloadRiderFinancialCsv,
  rejectRiderAssignment,
  releaseRiderAssignment,
  getCurrentDelivery,
  getRiderCashLedger,
  rejectRiderDeliveryRequest,
  pickupDelivery,
  startDelivery,
  completeDelivery,
  failDelivery,
  confirmCodCollection,
  submitRiderCashReturn,
  updateRiderAvailability,
  updateRiderProfile,
  setRiderAvailabilityLocationConsent,
  setRiderDeliveryLocationConsent,
  updateRiderAvailabilityLocation,
  updateRiderDeliveryLocation
} from "@/services/riderService";
import type {
  DeliveryDestination,
  RiderAssignment,
  RiderDeliveryRequest,
  RiderAvailability,
  RiderDashboard,
  RiderCurrentDelivery,
  RiderCashLedger,
  RiderDeliveryHistoryItem,
  RiderEarningsSummary
} from "@/services/riderService";

function formatDeliveryDestination(destination: DeliveryDestination | null): string {
  if (!destination) return "Address unavailable";
  return [destination.building, destination.apartment, destination.streetAddress, destination.area, destination.city, destination.country, destination.postalCode]
    .filter(Boolean).join(", ");
}

function usdToCents(value: string): number | null {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ""] = value.trim().split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

function formatUsdCents(value: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value / 100);
}

function getLocationErrorMessage(error: unknown, fallback: string): string {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "Browser GPS requires HTTPS or localhost. Open the secure BiteWay address to share your actual location.";
  }
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "number") {
    switch (error.code) {
      case 1:
        return "Location permission was denied. Allow location access in your browser settings, then try again.";
      case 2:
        return "Your device could not determine a location. Check device location services and try again.";
      case 3:
        return "The location request timed out. Check device location services and try again.";
    }
  }
  return error instanceof Error ? error.message : fallback;
}

function getGpsFailureState(error: unknown): "permission-denied" | "insecure" | "unavailable" {
  if (typeof window !== "undefined" && !window.isSecureContext) return "insecure";
  return typeof error === "object" && error !== null && "code" in error && error.code === 1
    ? "permission-denied"
    : "unavailable";
}

export type RiderDashboardView = "overview" | "requests" | "active-order" | "history" | "earnings" | "cash-ledger" | "profile" | "documents" | "support" | "settings";

export default function RiderDashboardWorkspace({ view = "overview" }: { view?: RiderDashboardView } = {}) {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [dashboard, setDashboard] = useState<RiderDashboard | null>(null);
  const [availability, setAvailability] = useState<RiderAvailability | null>(null);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [availabilityNotice, setAvailabilityNotice] = useState("");
  const [availabilityError, setAvailabilityError] = useState("");
  const [locationSharingError, setLocationSharingError] = useState("");
  const [assignment, setAssignment] = useState<RiderAssignment | null>(null);
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [assignmentError, setAssignmentError] = useState("");
  const [assignmentNotice, setAssignmentNotice] = useState("");
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(null);
  const [openDeliveryRequests, setOpenDeliveryRequests] = useState<RiderDeliveryRequest[]>([]);
  const [openDeliveryRequestsLoading, setOpenDeliveryRequestsLoading] = useState(false);
  const [openDeliveryRequestsError, setOpenDeliveryRequestsError] = useState("");
  const [claimingDeliveryRequestId, setClaimingDeliveryRequestId] = useState<string | null>(null);
  const [rejectingDeliveryRequestId, setRejectingDeliveryRequestId] = useState<string | null>(null);
  const [currentDelivery, setCurrentDelivery] = useState<RiderCurrentDelivery | null>(null);
  const [lastCompletedDelivery, setLastCompletedDelivery] = useState<RiderCurrentDelivery | null>(null);
  const [restaurantMapAddress, setRestaurantMapAddress] = useState<string>("");
  const [customerMapAddress, setCustomerMapAddress] = useState<string>("");
  const [riderMapLocation, setRiderMapLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [riderLocationUpdatedAt, setRiderLocationUpdatedAt] = useState<string | null>(null);
  const [gpsState, setGpsState] = useState<"live" | "permission-denied" | "insecure" | "unavailable" | "stale" | "off">("off");
  const orderDetailsExpandedState = useState(false);
  const orderDetailsExpanded = orderDetailsExpandedState[0];
  const setOrderDetailsExpanded = orderDetailsExpandedState[1];
  const currentDeliveryRefreshVersion = useRef(0);
  const autoStartedDeliveryGpsRef = useRef<Set<string>>(new Set());
  const deliveryConsentEnabledRef = useRef<Set<string>>(new Set());
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  const [failureReason, setFailureReason] = useState("");
  const [deliveryError, setDeliveryError] = useState("");
  const [cashCollectionConfirmed, setCashCollectionConfirmed] = useState(false);
  const [cashCompletionPrompt, setCashCompletionPrompt] = useState(false);
  const [cashLedger, setCashLedger] = useState<RiderCashLedger | null>(null);
  const [cashLedgerLoading, setCashLedgerLoading] = useState(true);
  const [cashLedgerError, setCashLedgerError] = useState("");
  const [cashLedgerReload, setCashLedgerReload] = useState(0);
  const [cashReturnAmount, setCashReturnAmount] = useState("");
  const [cashReturnNote, setCashReturnNote] = useState("");
  const [cashReturnRequestId, setCashReturnRequestId] = useState("");
  const [cashReturnBusy, setCashReturnBusy] = useState(false);
  const [cashReturnError, setCashReturnError] = useState("");
  const [cashReturnNotice, setCashReturnNotice] = useState("");
  const [deliveryHistory, setDeliveryHistory] = useState<RiderDeliveryHistoryItem[]>([]);
  const [historyFilter, setHistoryFilter] = useState<"ALL" | "DELIVERED" | "FAILED" | "CANCELLED">("ALL");
  const [earnings, setEarnings] = useState<RiderEarningsSummary | null>(null);
  const [earningsPeriod, setEarningsPeriod] = useState<"7d" | "30d" | "all">("30d");
  const [earningsLoading, setEarningsLoading] = useState(false);
  const [earningsError, setEarningsError] = useState("");
  const [earningsRetry, setEarningsRetry] = useState(0);
  const [proofNote, setProofNote] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [deliveryModeOpen, setDeliveryModeOpen] = useState(false);
  const [deliveryModeBusy, setDeliveryModeBusy] = useState(false);
  const [deliveryModeFitTick, setDeliveryModeFitTick] = useState(0);
  const [profileForm, setProfileForm] = useState({
    phone: "",
    address: "",
    vehicleType: "",
    vehicleMake: "",
    vehicleModel: "",
    vehicleColor: ""
  });
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileNotice, setProfileNotice] = useState("");
  const [profileError, setProfileError] = useState("");
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [supportSubject, setSupportSubject] = useState("");
  const [supportCategory, setSupportCategory] = useState<"DELIVERY" | "PAYMENT" | "GENERAL">("DELIVERY");
  const [supportOrderId, setSupportOrderId] = useState("");
  const [supportMessage, setSupportMessage] = useState("");
  const [supportBusy, setSupportBusy] = useState(false);
  const [supportNotice, setSupportNotice] = useState("");
  const [supportError, setSupportError] = useState("");
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});
  const [resubmitPhone, setResubmitPhone] = useState("");
  const [resubmitAddress, setResubmitAddress] = useState("");
  const [resubmitBusy, setResubmitBusy] = useState(false);
  const [resubmitNotice, setResubmitNotice] = useState("");
  const [resubmitError, setResubmitError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [documentUrl, setDocumentUrl] = useState("");
  const [documentName, setDocumentName] = useState("");
  const [documentMimeType, setDocumentMimeType] = useState("");
  const [documentError, setDocumentError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  useMobileDrawerEffect(sidebarOpen, closeSidebar, 851);

  const handleSessionError = useCallback((requestError: unknown): boolean => {
    if (requestError instanceof ApiError && requestError.status === 401) {
      clearUser();
      router.replace("/login");
      return true;
    }
    return false;
  }, [clearUser, router]);

  const refreshOpenDeliveryRequests = useCallback(async (showError = true) => {
    try {
      setOpenDeliveryRequests(await getOpenDeliveryRequests());
      setOpenDeliveryRequestsError("");
    } catch (requestError) {
      if (!handleSessionError(requestError) && showError) {
        setOpenDeliveryRequestsError(requestError instanceof Error ? requestError.message : "Unable to load available delivery requests.");
      }
    }
  }, [handleSessionError]);

  const refreshCurrentDelivery = useCallback(async (showError = true) => {
    const requestVersion = ++currentDeliveryRefreshVersion.current;
    try {
      const nextDelivery = await getCurrentDelivery();
      if (requestVersion === currentDeliveryRefreshVersion.current) {
        setCurrentDelivery(nextDelivery);
        setDeliveryError("");
      }
    } catch (requestError) {
      if (requestVersion !== currentDeliveryRefreshVersion.current) return;
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (showError) {
        setDeliveryError(requestError instanceof Error ? requestError.message : "Unable to refresh the current delivery.");
      }
    }
  }, [clearUser, router]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login"); return; }
    if (user.role !== "RIDER") { router.replace("/account"); return; }
    let active = true;
    const dashboardReq = getRiderDashboard();
    const availabilityReq = getRiderAvailability().catch(() => null);
    const assignmentReq = getCurrentAssignment().catch(() => null);
    const deliveriesReq = getRiderDeliveries().catch(() => null);
    const ticketsReq = listSupportTickets().catch(() => null);

    dashboardReq
      .then((data) => {
        if (!active) return;
        setDashboard(data);
        setProfileForm({
          phone: data.profile.phone ?? "",
          address: data.profile.address ?? "",
          vehicleType: data.profile.vehicleType ?? "",
          vehicleMake: data.profile.vehicleMake ?? "",
          vehicleModel: data.profile.vehicleModel ?? "",
          vehicleColor: data.profile.vehicleColor ?? ""
        });
        setLoading(false);
        if (data.profile.status === "APPROVED") {
          void refreshCurrentDelivery();
        }
      })
      .catch((requestError) => {
        if (!handleSessionError(requestError)) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load rider dashboard");
        }
      })
      .finally(() => { if (active) setLoading(false); });

    void Promise.all([availabilityReq, assignmentReq, deliveriesReq, ticketsReq]).then(
      ([currentAvailability, currentAssignment, rows, tickets]) => {
        if (!active) return;
        if (currentAvailability) setAvailability(currentAvailability);
        if (currentAssignment !== undefined) setAssignment(currentAssignment);
        if (rows) setDeliveryHistory(rows);
        if (tickets) setSupportTickets(tickets);
      }
    );
    return () => { active = false; };
  }, [handleSessionError, refreshCurrentDelivery, router, sessionLoading, user]);

  useEffect(() => {
    if (sessionLoading || user?.role !== "RIDER" || !dashboard || dashboard.profile.status !== "APPROVED") return;
    const controller = new AbortController();
    setEarningsLoading(true);
    setEarningsError("");
    getRiderEarnings(earningsPeriod, controller.signal)
      .then(setEarnings)
      .catch((requestError) => {
        if (!controller.signal.aborted && !(requestError instanceof Error && requestError.name === "AbortError")) {
          if (!handleSessionError(requestError)) {
            setEarningsError(requestError instanceof Error ? requestError.message : "Unable to load earnings summary.");
          }
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setEarningsLoading(false);
      });
    return () => controller.abort();
  }, [dashboard, earningsPeriod, earningsRetry, cashLedgerReload, handleSessionError, sessionLoading, user]);

  useEffect(() => {
    if (user?.role !== "RIDER") return;
    const onOnline = () => {
      void refreshCurrentDelivery();
      void Promise.all([getCurrentAssignment(), getRiderAvailability(), getRiderDeliveries()])
        .then(([nextAssignment, nextAvailability, nextHistory]) => {
          setAssignment(nextAssignment);
          setAvailability(nextAvailability);
          setDeliveryHistory(nextHistory);
        })
        .catch(() => {});
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [refreshCurrentDelivery, refreshOpenDeliveryRequests, user]);

  useEffect(() => {
    if (user?.role !== "RIDER") return;
    const onSocketConnected = () => void refreshCurrentDelivery();
    const onSocketDisconnected = () => {
      currentDeliveryRefreshVersion.current += 1;
      setCurrentDelivery((current) => current ? clearCustomerDestination(current, current.orderId) : current);
    };
    const onCustomerLocationCleared = (event: Event) => {
      const update = (event as CustomEvent<{ orderId?: unknown }>).detail;
      if (typeof update?.orderId !== "string") return;
      const orderId = update.orderId;
      currentDeliveryRefreshVersion.current += 1;
      setCurrentDelivery((current) => clearCustomerDestination(current, orderId));
      setDeliveryError("");
    };
    window.addEventListener(NOTIFICATION_SOCKET_CONNECTED_EVENT, onSocketConnected);
    window.addEventListener(NOTIFICATION_SOCKET_DISCONNECTED_EVENT, onSocketDisconnected);
    window.addEventListener(RIDER_CUSTOMER_LOCATION_CLEARED_EVENT, onCustomerLocationCleared);
    return () => {
      window.removeEventListener(NOTIFICATION_SOCKET_CONNECTED_EVENT, onSocketConnected);
      window.removeEventListener(NOTIFICATION_SOCKET_DISCONNECTED_EVENT, onSocketDisconnected);
      window.removeEventListener(RIDER_CUSTOMER_LOCATION_CLEARED_EVENT, onCustomerLocationCleared);
    };
  }, [refreshCurrentDelivery, user]);

  useEffect(() => {
    if (sessionLoading || user?.role !== "RIDER" || !dashboard || dashboard.profile.status !== "APPROVED") return;
    const controller = new AbortController();
    setCashLedgerLoading(true);
    setCashLedgerError("");
    getRiderCashLedger(controller.signal).then(setCashLedger).catch((requestError) => {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else if (!(requestError instanceof Error && requestError.name === "AbortError")) {
        setCashLedgerError(requestError instanceof Error ? requestError.message : "Unable to load your cash ledger.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setCashLedgerLoading(false);
    });
    return () => controller.abort();
  }, [clearUser, cashLedgerReload, dashboard, router, sessionLoading, user]);

  useEffect(() => {
    if (user?.role !== "RIDER") return;
    const refreshAssignment = (event: Event) => {
      const notification = (event as CustomEvent<AppNotification>).detail;
      if (notification?.type !== "RIDER_ASSIGNMENT") return;
      setAssignmentError("");
      void refreshCurrentDelivery();
      void Promise.all([getCurrentAssignment(), getRiderAvailability()])
        .then(([nextAssignment, nextAvailability]) => {
          setAssignment(nextAssignment);
          setAvailability(nextAvailability);
        })
        .catch((requestError) => {
          if (!handleSessionError(requestError)) {
            setAssignmentError(requestError instanceof Error ? requestError.message : "Unable to refresh the current assignment.");
          }
        });
    };
    window.addEventListener(NOTIFICATION_RECEIVED_EVENT, refreshAssignment);
    const socket = acquireSharedSocket();
    const refreshLiveRider = () => {
      void getCurrentAssignment().then(setAssignment).catch(() => undefined);
      void refreshCurrentDelivery(false);
      void refreshOpenDeliveryRequests(false);
    };
    socket.on("rider:assignment-updated", refreshLiveRider);
    socket.on("rider:customer-location-cleared", refreshLiveRider);
    return () => {
      window.removeEventListener(NOTIFICATION_RECEIVED_EVENT, refreshAssignment);
      socket.off("rider:assignment-updated", refreshLiveRider);
      socket.off("rider:customer-location-cleared", refreshLiveRider);
      releaseSharedSocket();
    };
  }, [refreshCurrentDelivery, user]);

  useEffect(() => {
    if (!assignment?.assignmentExpiresAt) {
      setSecondsRemaining(null);
      return;
    }
    const updateCountdown = () => {
      const expires = new Date(assignment.assignmentExpiresAt as string).getTime();
      setSecondsRemaining(Math.max(0, Math.ceil((expires - Date.now()) / 1000)));
    };
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, [assignment]);

  useEffect(() => {
    if (view !== "requests" || user?.role !== "RIDER" || dashboard?.profile.status !== "APPROVED") {
      setOpenDeliveryRequests([]);
      setOpenDeliveryRequestsLoading(false);
      return;
    }
    let active = true;
    setOpenDeliveryRequestsLoading(true);
    void refreshOpenDeliveryRequests().finally(() => {
      if (active) setOpenDeliveryRequestsLoading(false);
    });
    const timer = window.setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) {
        void refreshOpenDeliveryRequests(false);
      }
    }, 5000);
    const socket = acquireSharedSocket();
    const onRequestPoolUpdate = () => void refreshOpenDeliveryRequests(false);
    socket.on("rider:open-requests-updated", onRequestPoolUpdate);
    return () => {
      active = false;
      window.clearInterval(timer);
      socket.off("rider:open-requests-updated", onRequestPoolUpdate);
      releaseSharedSocket();
    };
  }, [dashboard?.profile.status, refreshOpenDeliveryRequests, user, view]);

  const shareAvailabilityLocation = availability?.availabilityLocationSharingEnabled === true &&
    availability.availabilityStatus === "ONLINE";
  const shareDeliveryId =
    currentDelivery?.assignmentStatus === "ACCEPTED" &&
    ["ACCEPTED", "PICKED_UP", "OUT_FOR_DELIVERY"].includes(currentDelivery.deliveryStatus)
      ? currentDelivery.deliveryId
      : "";

  useEffect(() => {
    if (currentDelivery?.riderLocationSharingEnabled && currentDelivery.deliveryId) {
      deliveryConsentEnabledRef.current.add(currentDelivery.deliveryId);
    }
  }, [currentDelivery?.deliveryId, currentDelivery?.riderLocationSharingEnabled]);

  useEffect(() => {
    if (!shareAvailabilityLocation && !shareDeliveryId) {
      setGpsState("off");
      setRiderMapLocation(null);
      setRiderLocationUpdatedAt(null);
      return;
    }
    if (!window.isSecureContext) {
      setGpsState("insecure");
      setRiderMapLocation(null);
      setRiderLocationUpdatedAt(null);
      setLocationSharingError("Browser GPS requires HTTPS or localhost. Location updates are paused on this HTTP address.");
      return;
    }
    if (!navigator.geolocation) {
      setGpsState("unavailable");
      setRiderMapLocation(null);
      setLocationSharingError("This browser does not support live location sharing.");
      return;
    }
    let active = true;
    let lastAttemptAt = 0;
    let lastSuccessfulAt = 0;
    let latestLocation: {
      latitude: number;
      longitude: number;
      accuracy?: number;
      heading?: number;
      speed?: number;
      recordedAt?: string;
    } | null = null;

    if (shareDeliveryId && lastDeliveryGpsPush?.deliveryId === shareDeliveryId) {
      lastSuccessfulAt = lastDeliveryGpsPush.atMs;
      setRiderMapLocation({ ...lastDeliveryGpsPush.coords });
      setRiderLocationUpdatedAt(new Date(lastDeliveryGpsPush.atMs).toISOString());
      setGpsState("live");
      setLocationSharingError("");
    } else {
      const cached = getCachedBrowserLocation();
      if (cached) {
        setRiderMapLocation({ latitude: cached.latitude, longitude: cached.longitude });
      }
      setGpsState((prev) => (prev === "live" ? "live" : "unavailable"));
    }

    const pushLocation = (
      location: {
        latitude: number;
        longitude: number;
        accuracy?: number;
        heading?: number;
        speed?: number;
        recordedAt?: string;
      },
      force = false
    ) => {
      const now = Date.now();
      if (!force && lastAttemptAt > 0 && now - lastAttemptAt < 3200) return;
      const skipRedundantRemountPush =
        Boolean(shareDeliveryId) &&
        !shareAvailabilityLocation &&
        !force &&
        lastDeliveryGpsPush?.deliveryId === shareDeliveryId &&
        now - lastDeliveryGpsPush.atMs < 8000 &&
        haversineDistanceMeters(lastDeliveryGpsPush.coords, location) < 15;
      if (skipRedundantRemountPush) {
        lastSuccessfulAt = lastDeliveryGpsPush!.atMs;
        setRiderLocationUpdatedAt(new Date(lastDeliveryGpsPush!.atMs).toISOString());
        setGpsState("live");
        setLocationSharingError("");
        return;
      }
      lastAttemptAt = now;
      const tasks: Array<{ kind: "availability" | "delivery"; promise: Promise<void> }> = [];
      if (shareAvailabilityLocation) {
        tasks.push({ kind: "availability", promise: updateRiderAvailabilityLocation(location) });
      }
      if (shareDeliveryId) {
        const sendDeliveryUpdate = async () => {
          if (!deliveryConsentEnabledRef.current.has(shareDeliveryId)) {
            const consent = await setRiderDeliveryLocationConsent(shareDeliveryId, true);
            deliveryConsentEnabledRef.current.add(shareDeliveryId);
            setCurrentDelivery((current) =>
              current && current.deliveryId === shareDeliveryId ? { ...current, ...consent } : current
            );
          }
          await updateRiderDeliveryLocation(shareDeliveryId, location);
        };
        tasks.push({ kind: "delivery", promise: sendDeliveryUpdate() });
      }
      if (!tasks.length) return;
      void Promise.allSettled(tasks.map((t) => t.promise)).then((results) => {
        if (!active) return;
        const deliveryIdx = tasks.findIndex((t) => t.kind === "delivery");
        const primaryResult = deliveryIdx >= 0 ? results[deliveryIdx] : results[0];
        const anyFulfilled = results.some((r) => r.status === "fulfilled");
        if (primaryResult?.status === "fulfilled" || anyFulfilled) {
          lastSuccessfulAt = Date.now();
          if (primaryResult?.status === "fulfilled" && shareDeliveryId) {
            lastDeliveryGpsPush = { deliveryId: shareDeliveryId, atMs: lastSuccessfulAt, coords: location };
          }
          setRiderLocationUpdatedAt(new Date(lastSuccessfulAt).toISOString());
          setGpsState("live");
          setLocationSharingError("");
          return;
        }
        const firstErr = results.find((r): r is PromiseRejectedResult => r.status === "rejected")?.reason;
        setGpsState("unavailable");
        setLocationSharingError(getLocationErrorMessage(firstErr, "Unable to update rider location."));
      });
    };

    const handleCoords = (coords: GeolocationCoordinates) => {
      if (!active) return;
      const location = toRiderGpsPayload(coords);
      lastKnownBrowserLocation = { coords: location, capturedAtMs: Date.now() };
      latestLocation = location;
      setRiderMapLocation({ latitude: coords.latitude, longitude: coords.longitude });
      pushLocation(location);
    };

    const cached = getCachedBrowserLocation();
    if (cached && (!shareDeliveryId || lastDeliveryGpsPush?.deliveryId !== shareDeliveryId)) {
      latestLocation = cached;
      pushLocation(cached);
    }

    let coarseFallbackAttempted = false;
    const watchId = navigator.geolocation.watchPosition(
      ({ coords }) => handleCoords(coords),
      (locationError) => {
        if (!active) return;
        if (locationError.code !== 1 && !latestLocation && !coarseFallbackAttempted) {
          coarseFallbackAttempted = true;
          navigator.geolocation.getCurrentPosition(
            ({ coords }) => handleCoords(coords),
            (fallbackError) => {
              if (!active) return;
              setGpsState(fallbackError.code === 1 ? "permission-denied" : "unavailable");
              setLocationSharingError(getLocationErrorMessage(fallbackError, "Location access is unavailable."));
            },
            { enableHighAccuracy: false, maximumAge: 60000, timeout: 15000 }
          );
          return;
        }
        setGpsState(locationError.code === 1 ? "permission-denied" : "unavailable");
        setLocationSharingError(getLocationErrorMessage(locationError, "Location access is unavailable."));
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 }
    );
    const heartbeatTimer = window.setInterval(() => {
      if (!active) return;
      const fallbackLoc = latestLocation ?? getCachedBrowserLocation(600_000);
      if (fallbackLoc && Date.now() - lastAttemptAt >= 12000) {
        pushLocation(fallbackLoc, true);
      }
      if (lastSuccessfulAt > 0 && Date.now() - lastSuccessfulAt > 60000) {
        setGpsState("stale");
      }
    }, 5000);
    const onNetworkOnline = () => {
      if (active && latestLocation) {
        pushLocation(latestLocation, true);
      }
    };
    window.addEventListener("online", onNetworkOnline);
    return () => {
      active = false;
      window.clearInterval(heartbeatTimer);
      window.removeEventListener("online", onNetworkOnline);
      navigator.geolocation.clearWatch(watchId);
    };
  }, [shareAvailabilityLocation, shareDeliveryId]);

  useEffect(() => {
    const restLoc = currentDelivery?.restaurant?.location;
    const custLoc = currentDelivery?.deliveryStatus === "ACCEPTED" ? null : currentDelivery?.destinationLocation;
    if (!restLoc) { setRestaurantMapAddress(""); }
    if (!custLoc) { setCustomerMapAddress(""); }
    if (!restLoc && !custLoc) return;

    let active = true;
    const reverseLookup = async (lat: number, lon: number): Promise<string> => {
      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`,
          { headers: { Accept: "application/json" } }
        );
        if (!res.ok) return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
        const data = await res.json() as { display_name?: string };
        return data.display_name?.trim() || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
      } catch {
        return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
      }
    };

    if (restLoc) {
      void reverseLookup(restLoc.latitude, restLoc.longitude).then((label) => {
        if (active) setRestaurantMapAddress(label);
      });
    }
    if (custLoc) {
      void reverseLookup(custLoc.latitude, custLoc.longitude).then((label) => {
        if (active) setCustomerMapAddress(label);
      });
    }
    return () => { active = false; };
  }, [
    currentDelivery?.restaurant?.location?.latitude,
    currentDelivery?.restaurant?.location?.longitude,
    currentDelivery?.destinationLocation?.latitude,
    currentDelivery?.destinationLocation?.longitude,
    currentDelivery?.deliveryStatus
  ]);

  useEffect(() => {
    if (!documentUrl) return;
    return () => URL.revokeObjectURL(documentUrl);
  }, [documentUrl]);

  async function signOut() {
    setSigningOut(true);
    setSignOutError("");
    try {
      await logout();
      lastDeliveryGpsPush = null;
      lastKnownBrowserLocation = null;
      clearUser();
      router.replace("/login");
    } catch (requestError) {
      setSignOutError(requestError instanceof Error ? requestError.message : "Unable to sign out.");
    } finally {
      setSigningOut(false);
    }
  }

  async function toggleAvailability() {
    if (!availability || availabilityBusy) return;
    const next = availability.availabilityStatus === "ONLINE" ? "OFFLINE" : "ONLINE";
    setAvailabilityBusy(true);
    setAvailabilityError("");
    setAvailabilityNotice("");
    try {
      const updated = await updateRiderAvailability(next);
      setAvailability(updated);
      setAvailabilityNotice(next === "ONLINE"
        ? "You are online and available for future delivery assignments."
        : "You are offline and not currently available for assignments.");
    } catch (requestError) {
      if (!handleSessionError(requestError)) {
        setAvailabilityError(requestError instanceof Error ? requestError.message : "Unable to update availability.");
      }
    } finally {
      setAvailabilityBusy(false);
    }
  }

  async function toggleAvailabilityLocationSharing() {
    if (!availability || availabilityBusy) return;
    setLocationSharingError("");
    try {
      if (availability.availabilityLocationSharingEnabled) {
        const consent = await setRiderAvailabilityLocationConsent(false);
        setAvailability((current) => current ? { ...current, ...consent } : current);
        return;
      }
      if (availability.availabilityStatus !== "ONLINE") {
        setLocationSharingError("Go online before enabling availability location sharing.");
        return;
      }
      if (!window.isSecureContext || !navigator.geolocation) throw new Error("Live GPS sharing requires HTTPS or localhost and browser location permission.");
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 30000, maximumAge: 5000 });
      });
      const coords = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      const consent = await setRiderAvailabilityLocationConsent(true);
      setAvailability((current) => current ? { ...current, ...consent } : current);
      await updateRiderAvailabilityLocation(coords);
    } catch (requestError) {
      setGpsState(getGpsFailureState(requestError));
      setLocationSharingError(getLocationErrorMessage(requestError, "Unable to update location sharing."));
    }
  }

  async function viewDocument(documentId: string, name: string) {
    setDocumentError("");
    try {
      const blob = await getRiderDocument(documentId);
      setDocumentName(name);
      setDocumentMimeType(blob.type || "");
      setDocumentUrl(URL.createObjectURL(blob));
    } catch (requestError) {
      if (!handleSessionError(requestError)) {
        setDocumentError(requestError instanceof Error ? requestError.message : "Unable to open document.");
      }
    }
  }

  async function startAcceptedDeliveryGps(delivery: RiderCurrentDelivery | null) {
    if (!delivery) return;
    try {
      if (!window.isSecureContext || !navigator.geolocation) {
        throw new Error("Live GPS requires HTTPS or localhost and browser location permission.");
      }
      if (typeof navigator.permissions?.query === "function") {
        try {
          const perm = await navigator.permissions.query({ name: "geolocation" });
          if (perm.state === "denied") {
            setGpsState("permission-denied");
            setLocationSharingError("Location permission was denied. Allow location access in your browser settings, then try again.");
            return;
          }
        } catch {
          // Permissions API unavailable; proceed to geolocation.
        }
      }
      if (!delivery.riderLocationSharingEnabled && !deliveryConsentEnabledRef.current.has(delivery.deliveryId)) {
        const consent = await setRiderDeliveryLocationConsent(delivery.deliveryId, true);
        deliveryConsentEnabledRef.current.add(delivery.deliveryId);
        setCurrentDelivery((current) =>
          current && current.deliveryId === delivery.deliveryId ? { ...current, ...consent } : current
        );
      }
      let coords = riderMapLocation
        ? { latitude: riderMapLocation.latitude, longitude: riderMapLocation.longitude, recordedAt: new Date().toISOString() }
        : getCachedBrowserLocation();
      if (!coords) {
        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: false,
            timeout: 15000,
            maximumAge: 60000
          });
        });
        coords = toRiderGpsPayload(position.coords);
        lastKnownBrowserLocation = { coords, capturedAtMs: Date.now() };
      }
      await updateRiderDeliveryLocation(delivery.deliveryId, coords);
      const sentAt = Date.now();
      lastDeliveryGpsPush = {
        deliveryId: delivery.deliveryId,
        atMs: sentAt,
        coords: { latitude: coords.latitude, longitude: coords.longitude }
      };
      setRiderMapLocation({ latitude: coords.latitude, longitude: coords.longitude });
      setRiderLocationUpdatedAt(new Date(sentAt).toISOString());
      setGpsState("live");
      setLocationSharingError("");
    } catch (locationError) {
      autoStartedDeliveryGpsRef.current.delete(delivery.deliveryId);
      setGpsState(getGpsFailureState(locationError));
      setLocationSharingError(
        getLocationErrorMessage(
          locationError,
          "Live GPS sharing could not start automatically. Allow location permission in your browser settings."
        )
      );
    }
  }

  useEffect(() => {
    if (dashboard?.profile.status !== "APPROVED" || !currentDelivery) return;
    if (currentDelivery.assignmentStatus !== "ACCEPTED") return;
    if (!["ACCEPTED", "PICKED_UP", "OUT_FOR_DELIVERY"].includes(currentDelivery.deliveryStatus)) return;
    if (currentDelivery.riderLocationSharingEnabled) return;
    if (autoStartedDeliveryGpsRef.current.has(currentDelivery.deliveryId)) return;
    autoStartedDeliveryGpsRef.current.add(currentDelivery.deliveryId);
    void startAcceptedDeliveryGps(currentDelivery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    dashboard?.profile.status,
    currentDelivery?.deliveryId,
    currentDelivery?.assignmentStatus,
    currentDelivery?.deliveryStatus,
    currentDelivery?.riderLocationSharingEnabled
  ]);

  async function acceptAssignment() {
    if (!assignment?.assignmentId || assignmentBusy) return;
    setAssignmentBusy(true);
    setAssignmentError("");
    setAssignmentNotice("");
    try {
      const initialLocation = riderMapLocation
        ? { latitude: riderMapLocation.latitude, longitude: riderMapLocation.longitude, recordedAt: new Date().toISOString() }
        : (getCachedBrowserLocation(300_000) ?? await captureQuickBrowserLocation(350));
      const accepted = await acceptRiderAssignment(assignment.assignmentId, initialLocation ?? undefined);
      setAssignment(accepted);
      setLastCompletedDelivery(null);
      if (initialLocation) {
        const sentAt = Date.now();
        lastKnownBrowserLocation = { coords: initialLocation, capturedAtMs: sentAt };
        lastDeliveryGpsPush = {
          deliveryId: accepted.deliveryId,
          atMs: sentAt,
          coords: { latitude: initialLocation.latitude, longitude: initialLocation.longitude }
        };
        setRiderMapLocation({ latitude: initialLocation.latitude, longitude: initialLocation.longitude });
        setRiderLocationUpdatedAt(new Date(sentAt).toISOString());
        setGpsState("live");
      }
      if (view !== "active-order") {
        router.push("/rider/dashboard/active-order");
      } else {
        const nextDelivery = await getCurrentDelivery();
        setCurrentDelivery(nextDelivery);
        void getRiderAvailability().then(setAvailability).catch(() => {});
        if (nextDelivery && (!nextDelivery.riderLocationSharingEnabled || !initialLocation)) {
          void startAcceptedDeliveryGps(nextDelivery);
        }
      }
    } catch (requestError) {
      if (!handleSessionError(requestError)) {
        setAssignmentError(requestError instanceof Error ? requestError.message : "Unable to accept the assignment.");
        if (requestError instanceof Error && requestError.message.toLowerCase().includes("expired")) setAssignment(null);
      }
    } finally {
      setAssignmentBusy(false);
    }
  }

  async function claimOpenDeliveryRequest(request: RiderDeliveryRequest) {
    if (claimingDeliveryRequestId || rejectingDeliveryRequestId || assignment || currentDelivery) return;
    setClaimingDeliveryRequestId(request.deliveryId);
    setAssignmentError("");
    setAssignmentNotice("");
    try {
      const initialLocation = riderMapLocation
        ? { latitude: riderMapLocation.latitude, longitude: riderMapLocation.longitude, recordedAt: new Date().toISOString() }
        : (getCachedBrowserLocation(300_000) ?? await captureQuickBrowserLocation(350));
      const accepted = await claimRiderDeliveryRequest(request.deliveryId, initialLocation ?? undefined);
      setAssignment(accepted);
      setOpenDeliveryRequests((current) => current.filter((entry) => entry.deliveryId !== request.deliveryId));
      if (initialLocation) {
        const sentAt = Date.now();
        lastKnownBrowserLocation = { coords: initialLocation, capturedAtMs: sentAt };
        lastDeliveryGpsPush = {
          deliveryId: accepted.deliveryId,
          atMs: sentAt,
          coords: { latitude: initialLocation.latitude, longitude: initialLocation.longitude }
        };
        setRiderMapLocation({ latitude: initialLocation.latitude, longitude: initialLocation.longitude });
        setRiderLocationUpdatedAt(new Date(sentAt).toISOString());
        setGpsState("live");
      }
      if (view !== "active-order") {
        router.push("/rider/dashboard/active-order");
      } else {
        const nextDelivery = await getCurrentDelivery();
        setCurrentDelivery(nextDelivery);
        void getRiderAvailability().then(setAvailability).catch(() => {});
        if (nextDelivery && (!nextDelivery.riderLocationSharingEnabled || !initialLocation)) {
          void startAcceptedDeliveryGps(nextDelivery);
        }
      }
    } catch (requestError) {
      if (!handleSessionError(requestError)) {
        setAssignmentError(requestError instanceof Error ? requestError.message : "Unable to accept this delivery request.");
        void refreshOpenDeliveryRequests(false);
      }
    } finally {
      setClaimingDeliveryRequestId(null);
    }
  }

  async function rejectOpenDeliveryRequest(request: RiderDeliveryRequest) {
    if (claimingDeliveryRequestId || rejectingDeliveryRequestId) return;
    setRejectingDeliveryRequestId(request.deliveryId);
    setAssignmentError("");
    setAssignmentNotice("");
    try {
      await rejectRiderDeliveryRequest(request.deliveryId);
      setOpenDeliveryRequests((current) => current.filter((entry) => entry.deliveryId !== request.deliveryId));
      setAssignmentNotice("Request rejected. It remains available to other riders.");
    } catch (requestError) {
      if (!handleSessionError(requestError)) {
        setAssignmentError(requestError instanceof Error ? requestError.message : "Unable to reject this delivery request.");
      }
    } finally {
      setRejectingDeliveryRequestId(null);
    }
  }

  async function rejectAssignment() {
    if (!assignment?.assignmentId || assignmentBusy) return;
    setAssignmentBusy(true);
    setAssignmentError("");
    setAssignmentNotice("");
    try {
      await rejectRiderAssignment(assignment.assignmentId);
      setAssignment(null);
      try {
        setAvailability(await getRiderAvailability());
        setAvailabilityError("");
      } catch (refreshError) {
        setAvailabilityError(
          `Offer rejected, but rider availability could not refresh: ${
            refreshError instanceof Error ? refreshError.message : "Unknown error."
          }`
        );
      }
    } catch (requestError) {
      if (!handleSessionError(requestError)) {
        setAssignmentError(requestError instanceof Error ? requestError.message : "Unable to reject the assignment.");
      }
    } finally {
      setAssignmentBusy(false);
    }
  }

  async function cancelAcceptedDeliveryRequest() {
    if (!assignment?.assignmentId || assignment.assignmentStatus !== "ACCEPTED" || assignmentBusy) return;
    if (assignment.pickedUpAt || assignment.deliveryStatus !== "ACCEPTED") {
      setAssignmentError("A delivery can only be cancelled here before pickup.");
      return;
    }
    if (!window.confirm("Cancel your acceptance? The delivery will return to the shared rider requests. This does not cancel the customer's order.")) return;

    setAssignmentBusy(true);
    setAssignmentError("");
    setAssignmentNotice("");
    try {
      await releaseRiderAssignment(assignment.assignmentId);
      setAssignment(null);
      currentDeliveryRefreshVersion.current += 1;
      setCurrentDelivery(null);
      setLastCompletedDelivery(null);
      setRiderMapLocation(null);
      setRiderLocationUpdatedAt(null);
      setGpsState("off");
      setAssignmentNotice("Request cancelled and returned to the shared rider list. The customer's order is still active.");
      if (view !== "requests") router.push("/rider/dashboard/requests");

      try {
        setAvailability(await getRiderAvailability());
        setAvailabilityError("");
      } catch (refreshError) {
        setAvailabilityError(`Request cancelled, but rider availability could not refresh: ${refreshError instanceof Error ? refreshError.message : "Unknown error."}`);
      }
      try {
        setOpenDeliveryRequests(await getOpenDeliveryRequests());
        setOpenDeliveryRequestsError("");
      } catch (refreshError) {
        setOpenDeliveryRequestsError(`Request cancelled, but the shared list could not refresh: ${refreshError instanceof Error ? refreshError.message : "Unknown error."}`);
      }
    } catch (requestError) {
      if (!handleSessionError(requestError)) {
        setAssignmentError(requestError instanceof Error ? requestError.message : "Unable to cancel this delivery request.");
      }
    } finally {
      setAssignmentBusy(false);
    }
  }

  async function executeDelivery(action: "pickup" | "start" | "complete" | "fail") {
    if (!currentDelivery || deliveryBusy) return;
    if (action === "fail" && failureReason.trim().length < 5) {
      setDeliveryError("Enter a failure reason between 5 and 1000 characters.");
      return;
    }
    if (action === "complete" && currentDelivery.payment?.paymentMethod === "COD" && !["OUTSTANDING", "COLLECTED"].includes(currentDelivery.payment.collectionStatus)) {
      setDeliveryError("Cash payment needs admin verification before this delivery can be completed.");
      return;
    }
    if (action === "complete" && currentDelivery.payment?.paymentMethod === "COD" && currentDelivery.payment.collectionStatus === "OUTSTANDING" && !cashCompletionPrompt) {
      setCashCollectionConfirmed(false);
      setDeliveryError("");
      setCashCompletionPrompt(true);
      return;
    }
    if (action === "complete" && currentDelivery.payment?.paymentMethod === "COD" && currentDelivery.payment.collectionStatus === "OUTSTANDING" && !cashCollectionConfirmed) {
      setDeliveryError("Confirm that you collected the exact cash amount before completing this order.");
      return;
    }
    setDeliveryBusy(true);
    setDeliveryError("");
    try {
      let updated: RiderCurrentDelivery;
      if (action === "pickup") {
        updated = await pickupDelivery(currentDelivery.deliveryId);
        void startAcceptedDeliveryGps(updated);
      } else if (action === "start") {
        updated = await startDelivery(currentDelivery.deliveryId);
        void startAcceptedDeliveryGps(updated);
      }
      else if (action === "complete") {
        if (currentDelivery.payment?.paymentMethod === "COD" && currentDelivery.payment.collectionStatus === "OUTSTANDING") {
          const payment = await confirmCodCollection(currentDelivery.deliveryId, currentDelivery.payment.payableAmount);
          setCurrentDelivery((current) => current ? { ...current, payment } : current);
          setCashLedgerReload((current) => current + 1);
          setCashCompletionPrompt(false);
          updated = { ...currentDelivery, payment };
        } else {
          updated = currentDelivery;
        }
        let proofPhotoPayload: { fileName: string; mimeType: string; base64: string } | undefined;
        if (proofFile) {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              const result = typeof reader.result === "string" ? reader.result : "";
              const idx = result.indexOf(",");
              resolve(idx >= 0 ? result.slice(idx + 1) : result);
            };
            reader.onerror = () => reject(new Error("Unable to read proof photo file."));
            reader.readAsDataURL(proofFile);
          });
          proofPhotoPayload = { fileName: proofFile.name, mimeType: proofFile.type, base64 };
        }
        updated = await completeDelivery(currentDelivery.deliveryId, {
          ...(proofNote.trim() ? { note: proofNote.trim() } : {}),
          ...(proofPhotoPayload ? { photo: proofPhotoPayload } : {})
        });
      }
      else updated = await failDelivery(currentDelivery.deliveryId, failureReason.trim());
      const terminal = ["DELIVERED", "FAILED", "CANCELLED"].includes(updated.deliveryStatus);
      if (updated.deliveryStatus === "DELIVERED") setLastCompletedDelivery(updated);
      setCurrentDelivery((current) => terminal ? null : {
        ...updated,
        riderLocationSharingEnabled: Boolean(updated.riderLocationSharingEnabled || current?.riderLocationSharingEnabled),
        destinationLocation: updated.destinationLocation ?? (current?.orderId === updated.orderId ? current.destinationLocation : null)
      });
      setFailureReason("");
      setProofNote("");
      setProofFile(null);
      setCashCollectionConfirmed(false);
      if (action === "pickup") window.setTimeout(() => document.getElementById("rider-live-map")?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
      if (terminal) {
        setDeliveryModeOpen(false);
        setAssignment(null);
        setCashLedgerReload((current) => current + 1);
        void getRiderDeliveries().then(setDeliveryHistory).catch(() => {});
        void getRiderAvailability()
          .then((nextAvailability) => {
            setAvailability(nextAvailability);
            setAvailabilityError("");
          })
          .catch((refreshError) => {
            setAvailabilityError(
              `Delivery updated, but rider availability could not refresh: ${
                refreshError instanceof Error ? refreshError.message : "Unknown error."
              }`
            );
          });
      }
    } catch (requestError) {
      if (!handleSessionError(requestError)) {
        setDeliveryError(requestError instanceof Error ? requestError.message : "Unable to update the delivery.");
      }
    } finally {
      setDeliveryBusy(false);
    }
  }

  async function activateDeliveryMode() {
    if (!currentDelivery || deliveryModeBusy) return;
    setDeliveryModeBusy(true);
    setDeliveryError("");
    setLocationSharingError("");
    setDeliveryModeOpen(true);
    setDeliveryModeFitTick((t) => t + 1);
    try {
      const working = currentDelivery;
      const startPromise = working.deliveryStatus === "PICKED_UP"
        ? startDelivery(working.deliveryId).then((started) => {
            setCurrentDelivery((current) => ({
              ...started,
              riderLocationSharingEnabled: Boolean(started.riderLocationSharingEnabled || current?.riderLocationSharingEnabled),
              destinationLocation: current?.orderId === started.orderId ? current.destinationLocation : started.destinationLocation
            }));
          })
        : Promise.resolve();

      const gpsPromise = (async () => {
        if (working.riderLocationSharingEnabled && riderMapLocation) return;
        let coords = riderMapLocation
          ? { latitude: riderMapLocation.latitude, longitude: riderMapLocation.longitude }
          : (() => {
              const cached = getCachedBrowserLocation(120_000);
              return cached ? { latitude: cached.latitude, longitude: cached.longitude } : null;
            })();
        if (!coords) {
          if (!window.isSecureContext || !navigator.geolocation) {
            throw new Error("Live GPS requires HTTPS or localhost and browser location permission.");
          }
          const position = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: false,
              timeout: 4000,
              maximumAge: 60000
            });
          });
          coords = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        }
        if (!working.riderLocationSharingEnabled) {
          const consent = await setRiderDeliveryLocationConsent(working.deliveryId, true);
          deliveryConsentEnabledRef.current.add(working.deliveryId);
          setCurrentDelivery((current) => (current ? { ...current, ...consent } : current));
        }
        await updateRiderDeliveryLocation(working.deliveryId, coords);
        setRiderMapLocation(coords);
        setRiderLocationUpdatedAt(new Date().toISOString());
        setGpsState("live");
        setDeliveryModeFitTick((t) => t + 1);
      })();

      await Promise.all([startPromise, gpsPromise]);
    } catch (modeError) {
      setGpsState(getGpsFailureState(modeError));
      setLocationSharingError(
        getLocationErrorMessage(modeError, "Delivery Mode opened, but live GPS sharing could not start.")
      );
    } finally {
      setDeliveryModeBusy(false);
      setDeliveryModeFitTick((t) => t + 1);
    }
  }

  async function submitCashReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cashLedger || cashReturnBusy) return;
    const amount = usdToCents(cashReturnAmount);
    if (amount === null) {
      setCashReturnError("Enter a positive amount with no more than two decimal places.");
      return;
    }
    if (amount > cashLedger.summary.available) {
      setCashReturnError("The submitted amount cannot exceed your available cash balance.");
      return;
    }
    setCashReturnBusy(true);
    setCashReturnError("");
    setCashReturnNotice("");
    try {
      const requestId = cashReturnRequestId || createClientUuid();
      setCashReturnRequestId(requestId);
      const result = await submitRiderCashReturn({
        amount,
        requestId,
        ...(cashReturnNote.trim() ? { note: cashReturnNote.trim() } : {})
      });
      setCashLedger(result.ledger);
      setCashReturnAmount("");
      setCashReturnNote("");
      setCashReturnRequestId("");
      setCashReturnNotice(`${formatUsdCents(amount)} submitted for admin confirmation.`);
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        clearUser();
        router.replace("/login");
      } else {
        if (requestError instanceof ApiError && requestError.status === 400) setCashReturnRequestId("");
        setCashReturnError(requestError instanceof Error ? requestError.message : "Unable to submit the cash return.");
      }
    } finally {
      setCashReturnBusy(false);
    }
  }

  if (sessionLoading || loading) return <WorkspaceLoadingSkeleton label="Loading rider workspace" />;
  if (error) return <main className="owner-dashboard owner-loading"><h1>Rider account unavailable</h1><p>{error}</p>{signOutError && <p role="alert">{signOutError}</p>}<button className="owner-primary" disabled={signingOut} onClick={() => void signOut()}>{signingOut ? "Signing out…" : "Sign out"}</button></main>;
  if (!dashboard) return null;

  const status = dashboard.profile.status;
  const approved = status === "APPROVED";
  const rejected = status === "REJECTED";
  const suspended = status === "SUSPENDED";
  const documents = [
    ["CNIC front", dashboard.profile.documents.cnicFront],
    ["CNIC back", dashboard.profile.documents.cnicBack],
    ["Profile photo", dashboard.profile.documents.profilePhoto],
    ["Driving license", dashboard.profile.documents.drivingLicense],
    ["Vehicle registration", dashboard.profile.documents.vehicleRegistration]
  ] as const;
  const missingDocuments = documents.filter(([, document]) => !document).map(([label]) => label);
  const licenseExpiryValid = isRiderLicenseExpiryValid(dashboard.profile.licenseExpiryDate);
  const canGoOnline = approved && dashboard.account.status === "ACTIVE" &&
    dashboard.account.emailVerified && missingDocuments.length === 0 && licenseExpiryValid;
  const availabilityStatus = availability?.availabilityStatus ?? "OFFLINE";

  if (!approved) {
    return <main className="owner-dashboard workspace-verification-shell">
      <section className="owner-status-card pending workspace-verification-card">
        <div className="workspace-verification-heading">
          <span className="workspace-verification-eyebrow">RIDER VERIFICATION</span>
          <span className={`owner-status ${status.toLowerCase()}`}>{status}</span>
        </div>
        <h1 className="workspace-verification-title">
          {rejected ? "Application Not Approved" : suspended ? "Rider Account Suspended" : "Account Not Approved Yet"}
        </h1>
        <p className="workspace-verification-copy">
          {rejected
            ? dashboard.profile.rejectionReason || "Your rider application was rejected by Admin. You can update your details below and resubmit."
            : suspended
              ? "Your rider account is currently suspended. Please contact BiteWay support."
              : "Your rider account is awaiting approval from a BiteWay Super Admin. Your full Rider Dashboard will open here once approved."}
        </p>
        {status === "PENDING" && <RiderDocumentResubmissionForm
          dashboard={dashboard}
          onSubmitted={(updated) => {
            setDashboard(updated);
            setResubmitNotice("Documents submitted. Your application is pending admin review.");
          }}
        />}
        {resubmitNotice && status === "PENDING" && <p className="rider-availability-feedback success" role="status">{resubmitNotice}</p>}
        {rejected && (
          <form className="rider-cash-return-form" onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setResubmitBusy(true);
            setResubmitError("");
            setResubmitNotice("");
            try {
              await apiClient.post("/api/rider/application", {
                phone: (resubmitPhone || dashboard.profile.phone).trim(),
                address: (resubmitAddress || dashboard.profile.address || "").trim()
              });
              setDashboard(await getRiderDashboard());
              setResubmitNotice("Rider application resubmitted for review.");
            } catch (err) {
              setResubmitError(err instanceof Error ? err.message : "Unable to resubmit rider application.");
            } finally {
              setResubmitBusy(false);
            }
          }}>
            <label>Phone<input value={resubmitPhone || dashboard.profile.phone} onChange={(e) => setResubmitPhone(e.target.value)} required /></label>
            <label>Address<input value={resubmitAddress || dashboard.profile.address || ""} onChange={(e) => setResubmitAddress(e.target.value)} required /></label>
            <button type="submit" disabled={resubmitBusy}>{resubmitBusy ? "Resubmitting…" : "Resubmit rider application"}</button>
            {resubmitNotice && <p className="rider-availability-feedback success" role="status">{resubmitNotice}</p>}
            {resubmitError && <p className="rider-availability-feedback error" role="alert">{resubmitError}</p>}
          </form>
        )}
        <div className="workspace-verification-actions">
          <button type="button" className="owner-primary" onClick={() => void getRiderDashboard().then(setDashboard).catch(() => undefined)}>
            Refresh Status
          </button>
          <Link href="/account" className="rider-availability-toggle offline-action workspace-verification-link">
            Back to Account
          </Link>
          <Link href="/" className="workspace-home-link" aria-label="Back to BiteWay home"><Home size={16} aria-hidden="true" /><span>Home</span></Link>
        </div>
      </section>
    </main>;
  }

  return <main className={`owner-dashboard${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}>
    <section className="owner-main">
      <header className="owner-header"><button className="owner-menu-toggle" type="button" aria-label={sidebarOpen ? "Close navigation" : sidebarCollapsed ? "Expand navigation" : "Collapse navigation"} aria-expanded={sidebarOpen} onClick={() => { if (window.matchMedia("(max-width: 850px)").matches) setSidebarOpen((open) => !open); else setSidebarCollapsed((collapsed) => !collapsed); }} /><span>Rider workspace</span><div className="owner-header-user"><NotificationBell /><Link href="/" className="workspace-home-link" aria-label="Back to BiteWay home"><Home size={16} aria-hidden="true" /><span>Home</span></Link><div><strong>{dashboard.account.name}</strong><small>{dashboard.account.email}</small></div></div></header>
      {sidebarOpen && <button className="owner-menu-backdrop" type="button" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
      <nav className={`owner-navigation-menu${sidebarOpen ? " open" : ""}`} aria-label="Rider navigation">
        <div className="owner-drawer-head">
          <Link href="/rider/dashboard" className="owner-brand" onClick={() => setSidebarOpen(false)}><BrandLogo className="owner-brand-logo" /><strong><small>RIDER</small></strong></Link>
          <button type="button" className="owner-drawer-close" aria-label="Close navigation menu" onClick={() => setSidebarOpen(false)}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="owner-navigation-links">
          <Link className={view === "overview" ? "active" : ""} href="/rider/dashboard" onClick={() => setSidebarOpen(false)}><span><LayoutDashboard size={17} strokeWidth={1.8} aria-hidden="true" /></span> Overview</Link>
          <Link className={view === "requests" ? "active" : ""} href="/rider/dashboard/requests" onClick={() => setSidebarOpen(false)}><span><Package size={17} strokeWidth={1.8} aria-hidden="true" /></span> Delivery requests</Link>
          <Link className={view === "active-order" ? "active" : ""} href="/rider/dashboard/active-order" onClick={() => setSidebarOpen(false)}><span><Package size={17} strokeWidth={1.8} aria-hidden="true" /></span> Active order</Link>
          <Link className={view === "history" ? "active" : ""} href="/rider/dashboard/history" onClick={() => setSidebarOpen(false)}><span><FileText size={17} strokeWidth={1.8} aria-hidden="true" /></span> History</Link>
          <Link className={view === "earnings" ? "active" : ""} href="/rider/dashboard/earnings" onClick={() => setSidebarOpen(false)}><span><Banknote size={17} strokeWidth={1.8} aria-hidden="true" /></span> Earnings</Link>
          <Link className={view === "cash-ledger" ? "active" : ""} href="/rider/dashboard/cash-ledger" onClick={() => setSidebarOpen(false)}><span><Wallet size={17} strokeWidth={1.8} aria-hidden="true" /></span> Cash ledger</Link>
          <Link className={view === "profile" ? "active" : ""} href="/rider/dashboard/profile" onClick={() => setSidebarOpen(false)}><span><UserRound size={17} strokeWidth={1.8} aria-hidden="true" /></span> Profile</Link>
          <Link className={view === "documents" ? "active" : ""} href="/rider/dashboard/documents" onClick={() => setSidebarOpen(false)}><span><FileText size={17} strokeWidth={1.8} aria-hidden="true" /></span> Documents</Link>
          <Link className={view === "support" ? "active" : ""} href="/rider/dashboard/support" onClick={() => setSidebarOpen(false)}><span><LifeBuoy size={17} strokeWidth={1.8} aria-hidden="true" /></span> Report issue</Link>
          <Link href="/notifications" onClick={() => setSidebarOpen(false)}><span><Bell size={17} strokeWidth={1.8} aria-hidden="true" /></span> Notifications</Link>
          <button type="button" onClick={() => { setSidebarOpen(false); openLiveChatBox(); }}><span><MessageCircle size={17} strokeWidth={1.8} aria-hidden="true" /></span> Live Chat</button>
          <Link href="/community" onClick={() => setSidebarOpen(false)}><span><MessageSquareHeart size={17} strokeWidth={1.8} aria-hidden="true" /></span> Community</Link>
          <Link className={view === "settings" ? "active" : ""} href="/rider/dashboard/settings" onClick={() => setSidebarOpen(false)}><span><Settings size={17} strokeWidth={1.8} aria-hidden="true" /></span> Settings</Link>
        </div>
        <div className="owner-drawer-footer">
          <div className="owner-drawer-account">
            <strong>{dashboard.account.name}</strong>
            <small>{dashboard.account.email}</small>
          </div>
          <button className="owner-signout" disabled={signingOut} onClick={() => void signOut()}><span>↪</span> {signingOut ? "Signing out…" : "Sign out"}</button>
        </div>
      </nav>
      <div className="owner-content" data-rider-view={view}>
        {signOutError && <p className="owner-operations-error" role="alert">{signOutError}</p>}
        <div className="owner-heading"><div><span>RIDER WORKSPACE</span><h1>{view === "requests" ? "Delivery requests" : view === "active-order" ? "Active order" : view === "history" ? "Delivery history" : view === "earnings" ? "Earnings" : view === "cash-ledger" ? "Cash ledger" : view === "profile" ? "Rider profile" : view === "documents" ? "Verification documents" : view === "support" ? "Report an issue" : view === "settings" ? "Rider settings" : approved ? "Your day at a glance" : rejected ? "Application needs attention" : suspended ? "Rider suspended" : "Pending admin approval"}</h1><p>{view === "requests" ? "Review and respond to your delivery offer." : view === "active-order" ? "Follow your current delivery and its next step." : view === "history" ? "Review your completed and past deliveries." : view === "earnings" ? "Track delivery earnings and payout activity." : view === "cash-ledger" ? "Review collected cash and submitted returns." : view === "profile" ? "View and update your rider contact and vehicle details." : view === "documents" ? "Manage the documents submitted for account verification." : view === "support" ? "Contact support about a delivery, payment, or account issue." : view === "settings" ? "Manage availability and location-sharing preferences." : approved ? "A quick summary of your rider activity." : "Track your verification status and next steps."}</p></div><span className={`owner-status ${status.toLowerCase()}`}>{status}</span></div>
        <section className={`owner-status-card ${rejected ? "rejected" : suspended ? "suspended" : approved ? "" : "pending"}`}>
          <span>{approved ? "✓" : rejected ? "!" : suspended ? "Ⅱ" : "◷"}</span>
          <div>
            <h2>{approved ? "Application approved" : rejected ? "Application rejected" : suspended ? "Account suspended" : "Waiting for admin approval"}</h2>
            <p>{approved
              ? missingDocuments.length || !licenseExpiryValid
                ? "Your account needs updated verification before you can go online. Submit the missing documents below for admin review."
                : "Your rider account is active. Manage availability and assigned deliveries from this dashboard."
              : rejected
                ? dashboard.profile.rejectionReason || "The Super Admin did not provide an additional reason."
                : suspended
                  ? "Delivery operations are unavailable while your rider account is suspended."
                  : "Your rider application has been submitted. Your full rider dashboard, delivery requests, and earnings will appear here once an admin approves your account."}</p>
          </div>
        </section>
        {approved && assignment?.assignmentStatus === "OFFERED" && view !== "requests" && (
          <div className="bw-loc-badge-row" role="status">
            <div>
              <strong>New delivery request · Order #{assignment.orderReference}</strong>
              <p className="bw-loc-modal-subtitle">
                {assignment.restaurant?.name || "Restaurant"} · Accepted order ready for pickup dispatch
              </p>
            </div>
            <div className="bw-loc-modal-actions">
              <button
                type="button"
                className="rider-availability-toggle"
                disabled={assignmentBusy}
                onClick={() => void acceptAssignment()}
              >
                {assignmentBusy ? "Accepting…" : "Accept offer"}
              </button>
              <Link className="owner-action-pill" href="/rider/dashboard/requests">
                View request details
              </Link>
            </div>
          </div>
        )}
        {!approved ? (
          <section className="rider-availability-card offline rider-offline-overview" id="rider-overview">
            <div className="rider-availability-copy">
              <span className="rider-availability-eyebrow">NEXT STEP</span>
              <h2>{rejected ? "Application not approved" : suspended ? "Access paused" : "Dashboard locked until approval"}</h2>
              <p>
                {rejected
                  ? "Please contact support or review the rejection reason above."
                  : suspended
                    ? "Your rider account is currently suspended. Contact support for assistance."
                    : "An administrator is reviewing your profile and verification documents. Once approved, refresh this page to start accepting deliveries."}
              </p>
            </div>
            <div className="rider-inline-actions">
              <button type="button" className="rider-availability-toggle" onClick={() => void getRiderDashboard().then(setDashboard).catch(() => undefined)}>
                Refresh approval status
              </button>
              <Link href="/" className="rider-availability-toggle offline-action workspace-verification-link">
                Browse BiteWay
              </Link>
            </div>
          </section>
        ) : (
        <>
        {view === "overview" && (
          <RiderOverviewPanel
            dashboard={dashboard}
            availability={availability}
            availabilityStatus={availabilityStatus}
            currentDelivery={currentDelivery}
            assignment={assignment}
            earnings={earnings}
            earningsLoading={earningsLoading}
            deliveryHistory={deliveryHistory}
            canGoOnline={canGoOnline}
            availabilityBusy={availabilityBusy}
            availabilityNotice={availabilityNotice}
            availabilityError={availabilityError}
            locationSharingError={locationSharingError}
            missingDocuments={[...missingDocuments]}
            licenseExpiryValid={licenseExpiryValid}
            onToggleAvailability={toggleAvailability}
            onToggleAvailabilityLocationSharing={toggleAvailabilityLocationSharing}
          />
        )}
        <section className="rider-today-overview" aria-label="Today's rider overview">
          <article><span>TODAY'S EARNINGS</span><strong>{earnings ? formatUsdCents(earnings.today.deliveryFeesCents) : earningsLoading ? "…" : "$0.00"}</strong><small>Verified delivery fees</small></article>
          <article><span>COMPLETED ORDERS</span><strong>{earnings ? earnings.today.deliveredCount : earningsLoading ? "…" : 0}</strong><small>Delivered today (UTC)</small></article>
          <article><span>ACTIVE DELIVERY</span><strong>{currentDelivery ? `#${currentDelivery.orderReference}` : "None"}</strong><small>{currentDelivery ? currentDelivery.deliveryStatus.replaceAll("_", " ") : "No delivery in progress"}</small></article>
          <article className={availabilityStatus === "ONLINE" ? "online" : ""}><span>AVAILABILITY</span><strong>{availabilityStatus}</strong><small>{availabilityStatus === "ONLINE" ? "Ready for an offer" : availabilityStatus === "BUSY" ? "Delivery in progress" : "Currently unavailable"}</small></article>
        </section>
        <section className="rider-activity-preview" aria-labelledby="rider-recent-activity-title">
          <header><h2 id="rider-recent-activity-title">Recent activity</h2><Link href="/rider/dashboard/earnings">View earnings</Link></header>
          {earnings?.recentDeliveries.length ? earnings.recentDeliveries.slice(0, 3).map((trip) => <article key={trip.deliveryId}><strong>Order #{trip.orderReference} · {trip.restaurantName}</strong><small>{formatUsdCents(trip.deliveryFeeCents)} earned · {new Date(trip.deliveredAt).toLocaleString()}</small></article>) : <article><strong>No recent completed deliveries</strong><small>New activity will appear here after your first delivery.</small></article>}
        </section>
        <section className={`rider-availability-card ${availabilityStatus.toLowerCase()}`} id="rider-overview" aria-labelledby="rider-availability-heading">
          <div className="rider-availability-copy">
            <span className="rider-availability-eyebrow">DELIVERY AVAILABILITY</span>
            <h2 id="rider-availability-heading">Your status <span className={`rider-availability-pill ${availabilityStatus.toLowerCase()}`}>{availabilityStatus}</span></h2>
            <p>{availabilityStatus === "ONLINE"
              ? "You are available for future delivery assignments."
              : availabilityStatus === "BUSY"
                ? "Your availability is managed by an active delivery assignment."
                : canGoOnline
                  ? "Go online when you are ready to become available for future delivery assignments."
                  : suspended
                    ? "Availability is disabled while your rider account is suspended."
                    : approved && (missingDocuments.length > 0 || !licenseExpiryValid)
                       ? "Complete the verification documents and license expiry date shown below, then wait for admin approval."
                    : approved && !dashboard.account.emailVerified
                      ? "Verify your email before changing your availability."
                      : "Availability becomes available after your rider application is approved and your account is active."}</p>
            {availability?.availabilityUpdatedAt && <small>Last updated {new Date(availability.availabilityUpdatedAt).toLocaleString()}</small>}
          </div>
          <button
            type="button"
            className={`rider-availability-toggle ${availabilityStatus === "ONLINE" ? "offline-action" : ""}`}
            onClick={() => void toggleAvailability()}
            disabled={!canGoOnline || availabilityBusy || availabilityStatus === "BUSY"}
            aria-pressed={availabilityStatus === "ONLINE"}
          >{availabilityBusy ? "Updating…" : availabilityStatus === "ONLINE" ? "Go offline" : "Go online"}</button>
          {availabilityNotice && <p className="rider-availability-feedback success" role="status">{availabilityNotice}</p>}
          {availabilityError && <p className="rider-availability-feedback error" role="alert">{availabilityError}</p>}
          {["ONLINE", "BUSY"].includes(availabilityStatus) && <div>
            <p className="rider-availability-feedback">{availability?.availabilityLocationSharingEnabled
              ? "Availability location is shared for dispatch only while you are online."
              : "Availability location sharing is optional and remains off until you enable it."}</p>
            <button
              type="button"
              className="rider-availability-toggle"
              onClick={() => void toggleAvailabilityLocationSharing()}
              disabled={availabilityBusy || (availabilityStatus !== "ONLINE" && !availability?.availabilityLocationSharingEnabled)}
            >{availability?.availabilityLocationSharingEnabled ? "Stop availability location sharing" : "Enable availability location sharing"}</button>
          </div>}
          {locationSharingError && (
            <div className="rider-status-message">
              <p className="rider-availability-feedback error" role="alert">{locationSharingError}</p>
              <small className="rider-gps-help">For browser GPS on a phone or LAN device, open BiteWay over HTTPS. Localhost is supported for local development.</small>
            </div>
          )}
        </section>
        <section className="owner-resubmit rider-settings-shortcut" id="rider-settings">
          <div className="rider-section-heading">
            <div>
              <span>PREFERENCES &amp; AVAILABILITY</span>
              <h2>Availability and location sharing</h2>
              <p>Your online status and optional dispatch location sharing are managed from the Overview page.</p>
            </div>
            <Link className="owner-action-pill" href="/rider/dashboard">Go to Overview</Link>
          </div>
        </section>
        <section className={`rider-assignment-card ${assignment ? "has-offer" : ""}`} id="rider-delivery-requests" aria-labelledby="rider-assignment-heading">
          <div className="rider-assignment-heading">
            <div><span>DELIVERY ASSIGNMENT</span><h2 id="rider-assignment-heading">{assignment?.assignmentStatus === "OFFERED" ? "New offer" : assignment ? "Accepted assignment" : secondsRemaining === 0 ? "Offer expired" : "No current offer"}</h2></div>
            {assignment?.assignmentStatus === "OFFERED" && assignment.assignmentExpiresAt && <span className="rider-offer-countdown" role="timer" aria-live="polite">{secondsRemaining === null ? "—" : `${Math.floor(secondsRemaining / 60)}:${String(secondsRemaining % 60).padStart(2, "0")}`}</span>}
          </div>
          {assignment ? (
            assignment.assignmentStatus === "OFFERED" ? (
              <>
                <div className="rider-assignment-grid">
                  <article><span>RESTAURANT</span><strong>{assignment.restaurant?.name || "Restaurant unavailable"}</strong><small>{assignment.restaurant?.pickupAddress || "Pickup address unavailable"}</small></article>
                  <article><span>ORDER</span><strong>#{assignment.orderReference}</strong><small>{assignment.orderStatus || "Order status unavailable"}</small></article>
                  <article><span>DESTINATION</span><strong>{formatDeliveryDestination(assignment.deliveryDestination)}</strong><small>{assignment.deliveryDestination?.deliveryInstructions || "No delivery instructions."}</small></article>
                </div>
                {secondsRemaining === 0 ? (
                  <p className="rider-availability-feedback error" role="status">This offer expired. The assignment system will process the timeout safely.</p>
                ) : (
                  <div className="rider-assignment-actions">
                    <button type="button" className={`rider-availability-toggle${assignmentBusy ? " bw-loading-button-parent" : ""}`} disabled={assignmentBusy} onClick={() => void acceptAssignment()}>{assignmentBusy && <BiteWayLoading variant="button" message="Accepting delivery" />}{assignmentBusy ? "Accepting…" : "Accept offer"}</button>
                    <button type="button" className={`rider-availability-toggle offline-action${assignmentBusy ? " bw-loading-button-parent" : ""}`} disabled={assignmentBusy} onClick={() => void rejectAssignment()}>{assignmentBusy && <BiteWayLoading variant="button" message="Updating delivery offer" />}{assignmentBusy ? "Updating…" : "Reject offer"}</button>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="rider-assignment-grid">
                  <article><span>ASSIGNMENT</span><strong>{assignment.assignmentStatus}</strong><small>Delivery #{assignment.orderReference}</small></article>
                  {assignment.failureReason && assignment.assignmentStatus !== "ACCEPTED" && <article><span>STATUS</span><strong>{assignment.failureReason}</strong></article>}
                </div>
                {assignment.assignmentStatus === "ACCEPTED" && (
                  <>
                    <p className="rider-request-note">You can release this request before pickup. It will become available to other riders; the customer's order will remain active.</p>
                    <div className="rider-assignment-actions">
                      <button
                        type="button"
                        className={`rider-availability-toggle offline-action${assignmentBusy ? " bw-loading-button-parent" : ""}`}
                        disabled={assignmentBusy || Boolean(assignment.pickedUpAt)}
                        onClick={() => void cancelAcceptedDeliveryRequest()}
                      >
                        {assignmentBusy && <BiteWayLoading variant="button" message="Cancelling request" />}
                        {assignmentBusy ? "Cancelling…" : "Cancel request"}
                      </button>
                    </div>
                  </>
                )}
              </>
            )
          ) : (
            <p className="rider-assignment-empty">No assignment is waiting for you. Keep your availability online to receive future offers.</p>
          )}
          {assignmentError && <p className="rider-availability-feedback error" role="alert">{assignmentError}</p>}
          {assignmentNotice && <p className="rider-request-note" role="status">{assignmentNotice}</p>}
          {view === "requests" && <div className="rider-open-requests" aria-labelledby="rider-open-requests-heading">
            <header>
              <div><span>SHARED REQUESTS</span><h3 id="rider-open-requests-heading">Available delivery requests</h3></div>
              <button type="button" className="rider-request-refresh owner-action-pill" onClick={() => void refreshOpenDeliveryRequests()} disabled={openDeliveryRequestsLoading}>
                <RefreshCw size={13} aria-hidden="true" /> Refresh
              </button>
            </header>
            {availabilityStatus !== "ONLINE" && <p className="rider-request-note">Go online to accept an available delivery.</p>}
            {openDeliveryRequestsLoading && <p className="rider-assignment-empty" role="status">Loading available deliveries…</p>}
            {openDeliveryRequestsError && <p className="rider-availability-feedback error" role="alert">{openDeliveryRequestsError}</p>}
            {!openDeliveryRequestsLoading && !openDeliveryRequestsError && openDeliveryRequests.length === 0 && (
              <p className="rider-assignment-empty">No shared deliveries are available right now. This list refreshes automatically.</p>
            )}
            {openDeliveryRequests.map((request) => <article className="rider-open-request" key={request.deliveryId}>
              <div className="rider-open-request-details">
                <strong>Order #{request.orderReference} · {request.restaurant?.name ?? "Restaurant unavailable"}</strong>
                <span>Pickup: {request.restaurant?.pickupAddress || "Address unavailable"}</span>
                <span>Delivery area: {request.destinationArea || "Area unavailable"}</span>
                <small>Order ready · Posted {new Date(request.createdAt).toLocaleTimeString()}</small>
              </div>
              <div className="rider-open-request-actions">
                <button
                  type="button"
                  className="rider-availability-toggle"
                  disabled={availabilityStatus !== "ONLINE" || Boolean(assignment) || Boolean(currentDelivery) || claimingDeliveryRequestId !== null || rejectingDeliveryRequestId !== null}
                  onClick={() => void claimOpenDeliveryRequest(request)}
                >
                  {claimingDeliveryRequestId === request.deliveryId ? "Accepting…" : "Accept delivery"}
                </button>
                <button
                  type="button"
                  className="rider-availability-toggle rider-open-request-reject"
                  disabled={claimingDeliveryRequestId !== null || rejectingDeliveryRequestId !== null}
                  onClick={() => void rejectOpenDeliveryRequest(request)}
                >
                  {rejectingDeliveryRequestId === request.deliveryId ? "Rejecting…" : "Reject"}
                </button>
              </div>
            </article>)}
          </div>}
        </section>
        {currentDelivery && <section className="rider-assignment-card rider-current-delivery" id="rider-active-order" aria-labelledby="current-delivery-heading">
          <div className="rider-order-hero">
            <div className="rider-order-title"><span className="rider-order-icon"><Package size={19} aria-hidden="true" /></span><div><span>ACTIVE DELIVERY</span><h2 id="current-delivery-heading">Order #{currentDelivery.orderReference}</h2><small>Keep this page open to follow your delivery.</small></div></div>
            <div className="rider-order-hero-actions"><span className="rider-order-live-status"><i />{currentDelivery.deliveryStatus.replaceAll("_", " ")}</span><button type="button" className="owner-action-pill" onClick={() => void refreshCurrentDelivery()} aria-label="Refresh active delivery"><RefreshCw size={14} /> Refresh</button></div>
          </div>
          <div className="rider-order-accepted-banner"><span>✓</span><div><strong>Delivery assigned to you</strong><small>{currentDelivery.orderStatus || "Your delivery is being processed."}</small></div><span className="rider-order-live-dot" aria-label="Live status" /></div>
          <button type="button" className="rider-order-details-toggle" aria-expanded={orderDetailsExpanded} onClick={() => setOrderDetailsExpanded((expanded) => !expanded)}>{orderDetailsExpanded ? "Hide order details" : "Show order details"}</button>
          <div className="rider-assignment-grid">
            <article>
              <span><Store size={13} /> PICKUP</span>
              <strong>{currentDelivery.restaurant?.name || "Restaurant unavailable"}</strong>
              <small>{currentDelivery.restaurant?.pickupAddress || "Pickup address unavailable"}</small>
              {currentDelivery.restaurant?.location && (
                <small className="rider-order-location-note">
                  Map location: {restaurantMapAddress || currentDelivery.restaurant.pickupAddress || `${currentDelivery.restaurant.location.latitude.toFixed(5)}, ${currentDelivery.restaurant.location.longitude.toFixed(5)}`}
                </small>
              )}
            </article>
            <article>
              <span><MapPin size={13} /> DELIVERY ADDRESS</span>
              <strong>{currentDelivery.deliveryDestination?.recipientName ? `${currentDelivery.deliveryDestination.recipientName} · ` : ""}{formatDeliveryDestination(currentDelivery.deliveryDestination)}</strong>
              <small>{currentDelivery.deliveryDestination?.phone ? `Phone: ${currentDelivery.deliveryDestination.phone} · ` : ""}{currentDelivery.deliveryDestination?.deliveryInstructions || "No delivery instructions."}</small>
              {currentDelivery.deliveryStatus !== "ACCEPTED" && currentDelivery.destinationLocation && (
                <small className="rider-order-location-note">
                  Map location: {customerMapAddress || formatDeliveryDestination(currentDelivery.deliveryDestination) || `${currentDelivery.destinationLocation.latitude.toFixed(5)}, ${currentDelivery.destinationLocation.longitude.toFixed(5)}`}
                </small>
              )}
            </article>
            <article><span><Package size={13} /> DELIVERY STATUS</span><strong>{currentDelivery.deliveryStatus.replaceAll("_", " ")}</strong><small>{currentDelivery.payment?.paymentMethod === "COD" ? "Cash on delivery" : "Online payment"}</small></article>
          </div>
          <section className="rider-order-items" aria-label="Order items">
            <div><span>ORDER ITEMS</span><small>{currentDelivery.orderCreatedAt ? new Date(currentDelivery.orderCreatedAt).toLocaleString() : "Order time unavailable"}</small></div>
            {currentDelivery.items?.length ? currentDelivery.items.map((item, index) => <p key={`${item.name}-${index}`}><strong>{item.quantity}×</strong> {item.name}</p>) : <p>Item summary unavailable.</p>}
          </section>
          <div className="rider-order-toolbar">
            {currentDelivery.restaurant?.location && <a className="rider-order-toolbar-primary" href={`https://www.google.com/maps/search/?api=1&query=${currentDelivery.restaurant.location.latitude},${currentDelivery.restaurant.location.longitude}`} target="_blank" rel="noreferrer"><Navigation size={15} />Open pickup map</a>}
            {currentDelivery.destinationLocation && <a href={`https://www.google.com/maps/dir/?api=1&destination=${currentDelivery.destinationLocation.latitude},${currentDelivery.destinationLocation.longitude}${currentDelivery.restaurant?.location ? `&origin=${currentDelivery.restaurant.location.latitude},${currentDelivery.restaurant.location.longitude}` : ""}`} target="_blank" rel="noreferrer"><MapPin size={15} />Track route</a>}
            <button type="button" onClick={() => openLiveChatBox({ channelType: "CUSTOMER_RIDER", deliveryId: currentDelivery.deliveryId })}><MessageCircle size={15} />Contact customer</button>
            <button type="button" onClick={() => openLiveChatBox({ channelType: "RIDER_SUPPORT" })}><LifeBuoy size={15} />Contact support</button>
          </div>
          <section className="rider-delivery-timeline rider-active-progress"><h3>Delivery progress</h3><ol className="rider-next-step-list">{["Accepted", "Pickup", "Picked Up", "On the Way", "Delivered"].map((label, index) => {
            const currentStep = currentDelivery.deliveryStatus === "ACCEPTED" ? 1 : currentDelivery.deliveryStatus === "PICKED_UP" ? 2 : currentDelivery.deliveryStatus === "OUT_FOR_DELIVERY" ? 3 : currentDelivery.deliveryStatus === "DELIVERED" ? 4 : 0;
            return <li key={label} className={index < currentStep ? "done" : index === currentStep ? "current" : ""} aria-current={index === currentStep ? "step" : undefined}>{label}</li>;
          })}</ol></section>
          <section className="rider-delivery-timeline rider-combined-map-section" id="rider-live-map">
            <header className="rider-live-map-heading"><div><h3>Live delivery map</h3><p>{currentDelivery.deliveryStatus === "ACCEPTED" ? "Your live GPS position and restaurant pickup route are shown. Customer location remains private until pickup is confirmed." : "Your live GPS position and delivery destination are shown."}</p></div><span className={`rider-live-map-badge${gpsState === "live" ? " live" : ""}`}><i />{gpsState === "live" ? "Live tracking" : "Location status"}</span></header>
            {locationSharingError && <p className="rider-availability-feedback error" role="status">{locationSharingError}</p>}
            <div className="rider-live-map-frame"><RiderDeliveryMap
              key={currentDelivery.deliveryId}
              restaurant={currentDelivery.restaurant?.location}
              customer={currentDelivery.deliveryStatus === "ACCEPTED" ? null : currentDelivery.destinationLocation}
              rider={riderMapLocation}
              routeOrigin={riderMapLocation ?? (currentDelivery.deliveryStatus === "ACCEPTED" ? null : currentDelivery.restaurant?.location)}
              routeDestination={currentDelivery.deliveryStatus === "ACCEPTED" ? currentDelivery.restaurant?.location : currentDelivery.destinationLocation}
              lastLocationAt={riderLocationUpdatedAt}
              gpsState={gpsState}
            /></div>
            <div className="rider-map-legend"><span><i className="restaurant" />Restaurant</span>{currentDelivery.deliveryStatus !== "ACCEPTED" && currentDelivery.destinationLocation && <span><i className="customer" />Customer</span>}{riderMapLocation && <span><i className="rider" />You</span>}</div>
            <div className="rider-live-map-actions">
              <button
                type="button"
                className="rider-delivery-mode-btn"
                disabled={deliveryModeBusy}
                onClick={() => void activateDeliveryMode()}
              >
                <Maximize2 size={15} />
                <span>
                  {deliveryModeBusy
                    ? "Starting Delivery Mode…"
                    : currentDelivery.deliveryStatus === "PICKED_UP"
                      ? "Delivery Mode & Start"
                      : "Delivery Mode"}
                </span>
              </button>
              {currentDelivery.restaurant?.location && currentDelivery.deliveryStatus === "ACCEPTED" && <a href={`https://www.google.com/maps/dir/?api=1&destination=${currentDelivery.restaurant.location.latitude},${currentDelivery.restaurant.location.longitude}`} target="_blank" rel="noreferrer">Navigate to pickup</a>}
              {currentDelivery.destinationLocation && currentDelivery.deliveryStatus !== "ACCEPTED" && <a href={`https://www.google.com/maps/dir/?api=1&destination=${currentDelivery.destinationLocation.latitude},${currentDelivery.destinationLocation.longitude}${riderMapLocation ? `&origin=${riderMapLocation.latitude},${riderMapLocation.longitude}` : ""}`} target="_blank" rel="noreferrer">Navigate to customer</a>}
            </div>
          </section>
          {currentDelivery.payment && <section className="rider-cod-card" aria-label="Order payment">
            <div><span>PAYMENT</span><strong>{currentDelivery.payment.paymentMethod === "COD" ? "Cash on delivery" : "Online payment"}</strong></div>
            <div><span>PAYABLE</span><strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: currentDelivery.payment.currency }).format(currentDelivery.payment.payableAmount / 100)}</strong></div>
            <div><span>COLLECTION</span><strong>{currentDelivery.payment.collectionStatus === "COLLECTED" ? "Collected" : currentDelivery.payment.collectionStatus === "OUTSTANDING" ? "Not collected" : currentDelivery.payment.collectionStatus === "UNVERIFIED" ? "Unverified" : "Not applicable"}</strong></div>
            <p>{currentDelivery.payment.instructions}</p>
            {currentDelivery.payment.collectedAt && <small>Recorded {new Date(currentDelivery.payment.collectedAt).toLocaleString()}</small>}
          </section>}
          {cashCompletionPrompt && currentDelivery.payment?.paymentMethod === "COD" && currentDelivery.payment.collectionStatus === "OUTSTANDING" && <section className="rider-cash-completion-prompt" role="alertdialog" aria-labelledby="rider-cash-completion-title">
            <div><strong id="rider-cash-completion-title">Confirm cash before completing</strong><p>Collect {new Intl.NumberFormat("en-US", { style: "currency", currency: currentDelivery.payment.currency }).format(currentDelivery.payment.payableAmount / 100)} from the customer, then confirm below.</p></div>
            <label><input type="checkbox" checked={cashCollectionConfirmed} onChange={(event) => setCashCollectionConfirmed(event.target.checked)} /> I collected the exact cash amount.</label>
            <div className="rider-cash-completion-actions"><button type="button" className="owner-primary" disabled={deliveryBusy || !cashCollectionConfirmed} onClick={() => void executeDelivery("complete")}>{deliveryBusy ? "Completing order…" : "Confirm cash & complete order"}</button><button type="button" className="secondary owner-action-pill" disabled={deliveryBusy} onClick={() => { setCashCompletionPrompt(false); setCashCollectionConfirmed(false); }}>Not yet</button></div>
          </section>}
          {["ACCEPTED", "PICKED_UP", "OUT_FOR_DELIVERY"].includes(currentDelivery.deliveryStatus) && <label className="rider-failure-field">
            <span>Delivery failure reason</span>
            <textarea
              value={failureReason}
              onChange={(event) => setFailureReason(event.target.value)}
              rows={3}
              minLength={5}
              maxLength={1000}
              placeholder="Required only when reporting failure"
              aria-describedby="rider-failure-count"
            />
            <small id="rider-failure-count">{failureReason.trim().length}/1000 characters · Minimum 5</small>
          </label>}
          {currentDelivery.deliveryStatus === "OUT_FOR_DELIVERY" && (
            <div className="rider-proof-box">
              <strong>Proof of delivery (optional)</strong>
              <label>
                Drop-off note
                <input
                  type="text"
                  maxLength={500}
                  placeholder="e.g. Handed to receptionist / left at front door"
                  value={proofNote}
                  onChange={(e) => setProofNote(e.target.value)}
                />
              </label>
              <label>
                Proof photo (JPEG, PNG, or WebP)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setProofFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
          )}
          <div className="rider-assignment-actions" aria-busy={deliveryBusy}>
            {currentDelivery.deliveryStatus === "ACCEPTED" && <button type="button" className={`rider-availability-toggle${deliveryBusy ? " bw-loading-button-parent" : ""}`} disabled={deliveryBusy} onClick={() => void executeDelivery("pickup")}>{deliveryBusy && <BiteWayLoading variant="button" message="Updating delivery" />}{deliveryBusy ? "Updating…" : "Confirm pickup"}</button>}
            {currentDelivery.deliveryStatus === "PICKED_UP" && <button type="button" className={`rider-availability-toggle${deliveryBusy ? " bw-loading-button-parent" : ""}`} disabled={deliveryBusy} onClick={() => void executeDelivery("start")}>{deliveryBusy && <BiteWayLoading variant="button" message="Updating delivery" />}{deliveryBusy ? "Updating…" : "Start delivery"}</button>}
            {currentDelivery.deliveryStatus === "OUT_FOR_DELIVERY" && <button type="button" className={`rider-availability-toggle${deliveryBusy ? " bw-loading-button-parent" : ""}`} disabled={deliveryBusy || (currentDelivery.payment?.paymentMethod === "COD" && !["OUTSTANDING", "COLLECTED"].includes(currentDelivery.payment.collectionStatus))} onClick={() => void executeDelivery("complete")}>{deliveryBusy && <BiteWayLoading variant="button" message="Completing delivery" />}{deliveryBusy ? "Updating…" : currentDelivery.payment?.paymentMethod === "COD" && currentDelivery.payment.collectionStatus === "UNVERIFIED" ? "Cash payment under review" : "Confirm delivered"}</button>}
            {["ACCEPTED", "PICKED_UP", "OUT_FOR_DELIVERY"].includes(currentDelivery.deliveryStatus) && <button type="button" className={`rider-availability-toggle offline-action${deliveryBusy ? " bw-loading-button-parent" : ""}`} disabled={deliveryBusy || failureReason.trim().length < 5} onClick={() => void executeDelivery("fail")}>{deliveryBusy && <BiteWayLoading variant="button" message="Reporting delivery issue" />}{deliveryBusy ? "Updating…" : "Report failure"}</button>}
          </div>
          {deliveryError && <p className="rider-availability-feedback error" role="alert">{deliveryError}</p>}
          {["ACCEPTED", "PICKED_UP", "OUT_FOR_DELIVERY"].includes(currentDelivery.deliveryStatus) && <div className="rider-mobile-sticky-action">
            <button type="button"
              disabled={deliveryBusy || (currentDelivery.deliveryStatus === "OUT_FOR_DELIVERY" && currentDelivery.payment?.paymentMethod === "COD" && !["OUTSTANDING", "COLLECTED"].includes(currentDelivery.payment.collectionStatus))}
              onClick={() => void executeDelivery(currentDelivery.deliveryStatus === "ACCEPTED" ? "pickup" : currentDelivery.deliveryStatus === "PICKED_UP" ? "start" : "complete")}
            >{deliveryBusy ? "Updating delivery…" : currentDelivery.deliveryStatus === "ACCEPTED" ? "Confirm pickup" : currentDelivery.deliveryStatus === "PICKED_UP" ? "Start delivery" : "Confirm delivered"}</button>
          </div>}
          {deliveryModeOpen && (
            <div className="bw-delivery-mode-overlay" role="dialog" aria-modal="true" aria-label="Live Delivery Mode">
              <div className="bw-delivery-mode-bar">
                <div className="bw-delivery-mode-title">
                  <span className="bw-delivery-mode-badge">DELIVERY MODE</span>
                  <div>
                    <strong>
                      Order #{currentDelivery.orderReference} · {currentDelivery.deliveryStatus.replaceAll("_", " ")}
                    </strong>
                    <small>
                      {currentDelivery.deliveryStatus === "ACCEPTED"
                        ? `Pickup: ${currentDelivery.restaurant?.name || "Restaurant"}`
                        : `Drop-off: ${formatDeliveryDestination(currentDelivery.deliveryDestination)}`}
                    </small>
                  </div>
                </div>
                <button
                  type="button"
                  className="bw-delivery-mode-exit"
                  onClick={() => setDeliveryModeOpen(false)}
                >
                  <Minimize2 size={15} />
                  <span>Exit Delivery Mode</span>
                </button>
              </div>

              <div className="bw-delivery-mode-map-area">
                {locationSharingError && (
                  <div className="bw-delivery-mode-alert" role="status">
                    {locationSharingError}
                  </div>
                )}
                <RiderDeliveryMap
                  key={`dm-${currentDelivery.deliveryId}`}
                  restaurant={currentDelivery.restaurant?.location}
                  customer={currentDelivery.deliveryStatus === "ACCEPTED" ? null : currentDelivery.destinationLocation}
                  rider={riderMapLocation}
                  routeOrigin={riderMapLocation ?? (currentDelivery.deliveryStatus === "ACCEPTED" ? null : currentDelivery.restaurant?.location)}
                  routeDestination={currentDelivery.deliveryStatus === "ACCEPTED" ? currentDelivery.restaurant?.location : currentDelivery.destinationLocation}
                  lastLocationAt={riderLocationUpdatedAt}
                  gpsState={gpsState}
                  fitTrigger={deliveryModeFitTick}
                />
              </div>

              <div className="bw-delivery-mode-footer">
                <div className="bw-delivery-mode-footer-info">
                  <span>{currentDelivery.deliveryStatus === "ACCEPTED" ? "PICKUP STOP" : "CUSTOMER DESTINATION"}</span>
                  <strong>
                    {currentDelivery.deliveryStatus === "ACCEPTED"
                      ? currentDelivery.restaurant?.name || "Restaurant"
                      : currentDelivery.deliveryDestination?.recipientName
                        ? `${currentDelivery.deliveryDestination.recipientName} — ${formatDeliveryDestination(currentDelivery.deliveryDestination)}`
                        : formatDeliveryDestination(currentDelivery.deliveryDestination)}
                  </strong>
                </div>
                <div className="bw-delivery-mode-footer-actions">
                  {currentDelivery.destinationLocation && currentDelivery.deliveryStatus !== "ACCEPTED" && (
                    <a
                      className="bw-delivery-mode-ext"
                      href={`https://www.google.com/maps/dir/?api=1&destination=${currentDelivery.destinationLocation.latitude},${currentDelivery.destinationLocation.longitude}${riderMapLocation ? `&origin=${riderMapLocation.latitude},${riderMapLocation.longitude}` : ""}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Navigation size={15} />
                      <span>Google Maps</span>
                    </a>
                  )}
                  {currentDelivery.deliveryStatus === "PICKED_UP" && (
                    <button
                      type="button"
                      className="rider-delivery-mode-btn"
                      disabled={deliveryBusy || deliveryModeBusy}
                      onClick={() => void executeDelivery("start")}
                    >
                      {deliveryBusy ? "Starting…" : "Start delivery"}
                    </button>
                  )}
                  {currentDelivery.deliveryStatus === "OUT_FOR_DELIVERY" && (
                    <button
                      type="button"
                      className="rider-delivery-mode-btn"
                      disabled={deliveryBusy || (currentDelivery.payment?.paymentMethod === "COD" && !["OUTSTANDING", "COLLECTED"].includes(currentDelivery.payment.collectionStatus))}
                      onClick={() => {
                        if (currentDelivery.payment?.paymentMethod === "COD" && currentDelivery.payment.collectionStatus === "OUTSTANDING") {
                          setDeliveryModeOpen(false);
                        }
                        void executeDelivery("complete");
                      }}
                    >
                      {deliveryBusy ? "Completing…" : "Confirm delivered"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>}
        {view === "active-order" && approved && !currentDelivery && !lastCompletedDelivery && <section className="rider-assignment-card rider-current-delivery" id="rider-active-order-empty" aria-labelledby="current-delivery-empty-heading"><div className="rider-assignment-heading"><div><span>CURRENT DELIVERY</span><h2 id="current-delivery-empty-heading">No active order</h2></div></div><p className="rider-assignment-empty">When an assignment is accepted, its pickup, route, and delivery actions will appear here.</p><Link className="owner-action-pill" href="/rider/dashboard/requests">View delivery requests</Link></section>}
        {view === "active-order" && approved && !currentDelivery && lastCompletedDelivery && <section className="rider-assignment-card rider-completed-order-summary" aria-label="Completed delivery summary">
          <span>DELIVERY COMPLETE</span><h2>Order #{lastCompletedDelivery.orderReference}</h2>
          <p>{lastCompletedDelivery.restaurant?.name || "Restaurant"} · Delivered {lastCompletedDelivery.deliveredAt ? new Date(lastCompletedDelivery.deliveredAt).toLocaleString() : "successfully"}</p>
          <p>{lastCompletedDelivery.items?.length ? lastCompletedDelivery.items.map((item) => `${item.quantity}× ${item.name}`).join(" · ") : "Order items are available in delivery history."}</p>
          {lastCompletedDelivery.payment && <p>{lastCompletedDelivery.payment.paymentMethod === "COD" ? "Cash on delivery" : "Paid online"} · {new Intl.NumberFormat("en-US", { style: "currency", currency: lastCompletedDelivery.payment.currency }).format(lastCompletedDelivery.payment.payableAmount / 100)}</p>}
          <Link className="owner-action-pill" href="/rider/dashboard/history">View delivery history</Link>
        </section>}
        <section className="rider-cash-ledger" id="rider-earnings" aria-labelledby="rider-earnings-heading">
          <div className="rider-cash-ledger-heading">
            <div>
              <span>DELIVERY PERFORMANCE &amp; PAYOUTS</span>
              <h2 id="rider-earnings-heading">Earnings summary</h2>
              <p>Delivery fee totals reflect verified delivered orders assigned to you.</p>
            </div>
            <div className="rider-earnings-actions">
              {(["7d", "30d", "all"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setEarningsPeriod(p)}
                  className={earningsPeriod === p ? "is-active" : ""}
                >
                  {p === "7d" ? "7 days" : p === "30d" ? "30 days" : "All time"}
                </button>
              ))}
              <button type="button" className="owner-action-pill" onClick={() => void downloadRiderFinancialCsv()}>Export CSV</button>
            </div>
          </div>
          {earningsLoading && !earnings ? (
            <p className="rider-cash-ledger-empty" role="status">Loading earnings summary…</p>
          ) : earningsError ? (
            <div className="rider-cash-ledger-error" role="alert">
              <span>{earningsError}</span>
              <button type="button" onClick={() => setEarningsRetry((c) => c + 1)}>Try again</button>
            </div>
          ) : earnings ? (
            <>
              <div className="rider-cash-ledger-summary">
                <article className="available"><span>Delivery fees earned</span><strong>{formatUsdCents(earnings.summary.deliveryFeesCents)}</strong></article>
                <article><span>Delivered trips</span><strong>{earnings.summary.deliveredCount}</strong></article>
                <article><span>Avg fee / delivery</span><strong>{formatUsdCents(earnings.summary.averageFeeCents)}</strong></article>
                <article><span>Failed / cancelled</span><strong>{earnings.summary.failedCount + earnings.summary.cancelledCount}</strong></article>
              </div>
              {earnings.recentDeliveries.length > 0 && (
                <div className="rider-cash-ledger-grid">
                  <section>
                    <h3>Recent delivery fees ({earnings.recentDeliveries.length})</h3>
                    {earnings.recentDeliveries.slice(0, 10).map((trip) => (
                      <article key={trip.deliveryId}>
                        <div>
                          <strong>#{trip.orderReference} · {trip.restaurantName}</strong>
                          <small>{trip.paymentMethod} · {new Date(trip.deliveredAt).toLocaleString()}</small>
                        </div>
                        <div><strong>{formatUsdCents(trip.deliveryFeeCents)}</strong></div>
                      </article>
                    ))}
                  </section>
                </div>
              )}
            </>
          ) : (
            <p className="rider-cash-ledger-empty">Earnings summary is available once your rider account is approved.</p>
          )}
          {approved && <RiderPayoutsPanel />}
        </section>
        <section className="rider-cash-ledger" id="rider-cash-ledger" aria-labelledby="rider-cash-ledger-heading">
          <div className="rider-cash-ledger-heading"><div><span>COD RECONCILIATION</span><h2 id="rider-cash-ledger-heading">Cash ledger</h2><p>Only confirmed delivery COD collections count toward cash available to return.</p></div><button type="button" className="owner-action-pill" onClick={() => setCashLedgerReload((current) => current + 1)} disabled={cashLedgerLoading}>Refresh</button></div>
          {cashLedgerLoading && <p className="rider-cash-ledger-empty" role="status">Loading cash ledger…</p>}
          {cashLedgerError && <div className="rider-cash-ledger-error" role="alert"><span>{cashLedgerError}</span><button type="button" onClick={() => setCashLedgerReload((current) => current + 1)}>Try again</button></div>}
          {!cashLedgerLoading && cashLedger && <>
            <div className="rider-cash-ledger-summary">
              <article><span>Total COD collected</span><strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: cashLedger.summary.currency }).format(cashLedger.summary.totalCollected / 100)}</strong></article>
              <article><span>Pending submissions</span><strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: cashLedger.summary.currency }).format(cashLedger.summary.pendingReturns / 100)}</strong></article>
              <article><span>Admin confirmed</span><strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: cashLedger.summary.currency }).format(cashLedger.summary.confirmedReturns / 100)}</strong></article>
              <article className="available"><span>Available to return</span><strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: cashLedger.summary.currency }).format(cashLedger.summary.available / 100)}</strong></article>
            </div>
            <form className="rider-cash-return-form" onSubmit={(event) => void submitCashReturn(event)}>
              <div><h3>Submit cash return</h3><p>Enter the amount physically handed to the admin. Pending submissions reserve this amount immediately.</p></div>
              <label>Amount (USD)<input type="number" min="0.01" step="0.01" max={(cashLedger.summary.available / 100).toFixed(2)} value={cashReturnAmount} onChange={(event) => setCashReturnAmount(event.target.value)} disabled={cashReturnBusy || Boolean(cashReturnRequestId && cashReturnError)} placeholder="0.00" required /></label>
              <label>Optional note<input type="text" maxLength={200} value={cashReturnNote} onChange={(event) => setCashReturnNote(event.target.value)} disabled={cashReturnBusy || Boolean(cashReturnRequestId && cashReturnError)} placeholder="Deposit reference or note" /></label>
              <button type="submit" className="owner-primary" disabled={cashReturnBusy || cashLedger.summary.available <= 0 || !cashReturnAmount.trim()}>{cashReturnBusy ? "Submitting…" : cashReturnRequestId && cashReturnError ? "Retry same submission" : "Submit cash return"}</button>
              {cashReturnNotice && <p className="rider-cash-return-notice" role="status">{cashReturnNotice}</p>}
              {cashReturnError && <p className="rider-cash-return-error" role="alert">{cashReturnError}</p>}
            </form>
            <div className="rider-cash-ledger-grid">
              <section><h3>Collected delivery cash</h3>{cashLedger.collections.length ? cashLedger.collections.map((item) => <article key={item.collectionEventId}>
                <div><strong>Order #{item.orderReference}</strong><small>{item.deliveryId ? `Delivery ${item.deliveryId}` : "Delivery record unavailable"} · {item.deliveryStatus?.replaceAll("_", " ") ?? "Status unavailable"}</small></div>
                <div><strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: cashLedger.summary.currency }).format(item.collectedAmount / 100)}</strong><small>{new Date(item.collectedAt).toLocaleString()}</small></div>
                <span>Available from order: {new Intl.NumberFormat("en-US", { style: "currency", currency: cashLedger.summary.currency }).format(item.availableAmount / 100)}</span>
              </article>) : <p className="rider-cash-ledger-empty">No delivery COD cash has been collected.</p>}</section>
              <section><h3>Cash return history</h3>{cashLedger.returns.length ? cashLedger.returns.map((item) => <article key={item.id}>
                <div><strong>{new Intl.NumberFormat("en-US", { style: "currency", currency: item.currency }).format(item.amount / 100)}</strong><span className={`rider-cash-return-status ${item.status.toLowerCase()}`}>{item.status.replaceAll("_", " ")}</span></div>
                <small>{new Date(item.submittedAt).toLocaleString()} · {item.allocations.map((allocation) => `#${allocation.orderReference}`).join(", ")}</small>
                {item.note && <small>{item.note}</small>}
                {item.rejectionReason && <small className="rider-cash-return-error">Admin: {item.rejectionReason}</small>}
              </article>) : <p className="rider-cash-ledger-empty">No cash returns have been submitted.</p>}</section>
            </div>
          </>}
        </section>
        <section className="owner-profile-grid" id="rider-profile">
          <article><span>RIDER</span><h2>{dashboard.profile.name}</h2><p>{dashboard.profile.address || "No address submitted."}</p></article>
          <article><span>PHONE</span><strong>{dashboard.profile.phone}</strong></article>
          <article><span>EMAIL</span><strong>{dashboard.profile.email}</strong></article>
          <article><span>CNIC</span><strong>{dashboard.profile.cnicMasked || "Not submitted"}</strong></article>
          <article><span>LICENSE</span><strong>{dashboard.profile.licenseMasked || "Not submitted"}</strong></article>
          <article><span>VEHICLE</span><strong>{dashboard.profile.vehicleMakeModel || "Not submitted"} · {dashboard.profile.vehicleColor || "—"}</strong><small>{dashboard.profile.vehicleRegistrationMasked || "Registration not submitted"}</small></article>
        </section>
        <section className="owner-resubmit" id="rider-profile-editor">
          <div className="rider-section-heading">
            <div>
              <span>CONTACT &amp; VEHICLE</span>
              <h2>Update contact &amp; vehicle details</h2>
              <p>Update operational phone, address, or vehicle details. Identity and license documents remain Admin-verified.</p>
            </div>
          </div>
          <form className="owner-payout-form" onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setProfileBusy(true);
            setProfileError("");
            setProfileNotice("");
            try {
              const updated = await updateRiderProfile({
                phone: profileForm.phone.trim(),
                address: profileForm.address.trim(),
                ...(profileForm.vehicleType.trim() ? { vehicleType: profileForm.vehicleType.trim() } : {}),
                ...(profileForm.vehicleMake.trim() ? { vehicleMake: profileForm.vehicleMake.trim() } : {}),
                ...(profileForm.vehicleModel.trim() ? { vehicleModel: profileForm.vehicleModel.trim() } : {}),
                ...(profileForm.vehicleColor.trim() ? { vehicleColor: profileForm.vehicleColor.trim() } : {})
              });
              setDashboard(updated);
              setProfileNotice("Rider profile and vehicle details saved.");
            } catch (err) {
              setProfileError(err instanceof Error ? err.message : "Unable to update rider profile.");
            } finally {
              setProfileBusy(false);
            }
          }}>
            <label>Phone<input value={profileForm.phone} minLength={7} maxLength={25} required onChange={(e) => setProfileForm((p) => ({ ...p, phone: e.target.value }))} /></label>
            <label>Address<input value={profileForm.address} minLength={5} maxLength={300} required onChange={(e) => setProfileForm((p) => ({ ...p, address: e.target.value }))} /></label>
            <label>Vehicle type<input value={profileForm.vehicleType} maxLength={40} placeholder="Motorcycle / Car / Bicycle" onChange={(e) => setProfileForm((p) => ({ ...p, vehicleType: e.target.value }))} /></label>
            <label>Vehicle make<input value={profileForm.vehicleMake} maxLength={60} placeholder="e.g. Honda" onChange={(e) => setProfileForm((p) => ({ ...p, vehicleMake: e.target.value }))} /></label>
            <label>Vehicle model<input value={profileForm.vehicleModel} maxLength={60} placeholder="e.g. CD 70" onChange={(e) => setProfileForm((p) => ({ ...p, vehicleModel: e.target.value }))} /></label>
            <label>Vehicle color<input value={profileForm.vehicleColor} maxLength={40} placeholder="e.g. Red" onChange={(e) => setProfileForm((p) => ({ ...p, vehicleColor: e.target.value }))} /></label>
            <button type="submit" className={`owner-primary${profileBusy ? " bw-loading-button-parent" : ""}`} disabled={profileBusy}>{profileBusy && <BiteWayLoading variant="button" message="Saving rider profile" />}{profileBusy ? "Saving…" : "Save vehicle & profile"}</button>
          </form>
          {profileNotice && <p className="rider-availability-feedback success" role="status">{profileNotice}</p>}
          {profileError && <p className="rider-availability-feedback error" role="alert">{profileError}</p>}
        </section>
        <section className="owner-resubmit" id="rider-documents">
          <RiderDocumentResubmissionForm
            dashboard={dashboard}
            onSubmitted={(updated) => {
              setDashboard(updated);
              setResubmitNotice("Documents submitted. Your application is pending admin review.");
            }}
          />
          {resubmitNotice && <p className="rider-availability-feedback success" role="status">{resubmitNotice}</p>}
          <div className="rider-section-heading">
            <div>
              <span>VERIFICATION VAULT</span>
              <h2>Submitted documents</h2>
            </div>
          </div>
          {documentError && <p className="rider-availability-feedback error" role="alert">{documentError}</p>}
          <div className="restaurant-document-buttons">{documents.map(([label, document]) => <button key={label} type="button" className="restaurant-action-secondary" disabled={!document} onClick={() => document && void viewDocument(document.documentId, document.originalName)}>{document ? `View ${label}` : `${label}: Not submitted`}</button>)}</div>
          {documentUrl && (
            <div className="rider-document-viewer">
              <div className="bw-row-gap">
                {documentName && <button type="button" className="owner-action-pill" onClick={() => { setDocumentUrl(""); setDocumentMimeType(""); }}>Close document</button>}
                <a className="owner-action-pill" href={documentUrl} download={documentName || "rider-document"}>Download</a>
              </div>
              {documentMimeType.includes("pdf")
                ? <iframe src={documentUrl} title={documentName || "Rider document preview"} className="bw-document-iframe" />
                : <img src={documentUrl} alt={documentName} />}
            </div>
          )}
        </section>
        <section className="owner-resubmit" id="rider-delivery-history">
          <div className="rider-section-heading">
            <div>
              <span>COMPLETED &amp; PAST TRIPS</span>
              <h2>Delivery history ({deliveryHistory.length})</h2>
            </div>
            <div className="rider-history-actions bw-seg-tabs">
              {(["ALL", "DELIVERED", "FAILED", "CANCELLED"] as const).map((statusKey) => (
                <button
                  key={statusKey}
                  type="button"
                  onClick={() => setHistoryFilter(statusKey)}
                  className={`rider-history-filter${historyFilter === statusKey ? " is-active" : ""}`}
                >
                  {statusKey === "ALL" ? "All" : statusKey[0] + statusKey.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
          </div>
          <div className="bw-kpi-grid" aria-label="Delivery history summary">
            <article className="bw-kpi-card"><span>TOTAL HISTORY</span><strong>{deliveryHistory.length}</strong><small>Past delivery trips</small></article>
            <article className="bw-kpi-card"><span>DELIVERED</span><strong>{deliveryHistory.filter((i) => i.deliveryStatus === "DELIVERED").length}</strong><small>Completed drops</small></article>
            <article className="bw-kpi-card"><span>FAILED / CANCELLED</span><strong>{deliveryHistory.filter((i) => i.deliveryStatus === "FAILED" || i.deliveryStatus === "CANCELLED").length}</strong><small>Closed exceptions</small></article>
          </div>
          {(() => {
            const visibleHistory = deliveryHistory.filter((item) => historyFilter === "ALL" || item.deliveryStatus === historyFilter);
            if (!visibleHistory.length) {
              return <p>{deliveryHistory.length ? "No deliveries match this filter." : "No completed or historical deliveries yet."}</p>;
            }
            return (
              <div className="rider-stack-list">
                {visibleHistory.map((item) => (
                  <article key={item.deliveryId}>
                    <strong>Order #{item.orderReference} · {item.deliveryStatus.replaceAll("_", " ")}</strong>
                    <small>
                      {item.restaurantName ?? item.restaurant?.name ?? "Restaurant"}
                      {typeof item.deliveryFeeCents === "number" ? ` · Fee ${formatUsdCents(item.deliveryFeeCents)}` : ""}
                      {item.deliveredAt ? ` · Delivered ${new Date(item.deliveredAt).toLocaleString()}` : ""}
                    </small>
                    {item.failureReason && <small className="rider-cash-return-error">Failure reason: {item.failureReason}</small>}
                    {item.proofOfDelivery && (
                      <small>
                        Proof recorded{item.proofOfDelivery.hasPhoto ? " (photo attached)" : ""}
                        {item.proofOfDelivery.note ? `: ${item.proofOfDelivery.note}` : ""}
                      </small>
                    )}
                  </article>
                ))}
              </div>
            );
          })()}
        </section>
        <section className="owner-resubmit" id="rider-support">
          <div className="rider-section-heading">
            <div>
              <span>RIDER HELP DESK</span>
              <h2>Rider support &amp; report an issue</h2>
              <p className="rider-section-description">Report delivery issues, COD discrepancies, or vehicle emergencies, or escalate directly to Admin.</p>
            </div>
            <button type="button" className="owner-action-pill" onClick={() => openLiveChatBox({ channelType: "RIDER_SUPPORT" })}>Open Rider Support Chat</button>
          </div>
          <form className="owner-payout-form" onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setSupportBusy(true);
            setSupportError("");
            setSupportNotice("");
            try {
              const created = await createSupportTicket({
                subject: supportSubject.trim(),
                category: supportCategory,
                ...(supportOrderId ? { orderId: supportOrderId } : {}),
                message: supportMessage.trim()
              });
              setSupportTickets((prev) => [created, ...prev]);
              setSupportSubject("");
              setSupportMessage("");
              setSupportOrderId("");
              setSupportNotice("Support ticket submitted.");
            } catch (err) {
              setSupportError(err instanceof Error ? err.message : "Unable to submit support issue.");
            } finally {
              setSupportBusy(false);
            }
          }}>
            <label>
              Subject
              <input minLength={3} maxLength={160} required value={supportSubject} onChange={(e) => setSupportSubject(e.target.value)} placeholder="e.g. Customer unreachable at gate" />
            </label>
            <label>
              Category
              <select value={supportCategory} onChange={(e) => setSupportCategory(e.target.value as "DELIVERY" | "PAYMENT" | "GENERAL")}>
                <option value="DELIVERY">Delivery issue</option>
                <option value="PAYMENT">COD / Payment</option>
                <option value="GENERAL">Vehicle / Account</option>
              </select>
            </label>
            <label>
              Related order (optional)
              <select value={supportOrderId} onChange={(e) => setSupportOrderId(e.target.value)}>
                <option value="">None selected</option>
                {currentDelivery && <option value={currentDelivery.orderId}>Active #{currentDelivery.orderReference}</option>}
                {deliveryHistory.filter((h) => h.orderId).slice(0, 10).map((h) => (
                  <option key={h.deliveryId} value={h.orderId!}>#{h.orderReference} ({h.deliveryStatus})</option>
                ))}
              </select>
            </label>
            <label>
              Issue description
              <textarea minLength={3} maxLength={2000} required rows={2} value={supportMessage} onChange={(e) => setSupportMessage(e.target.value)} placeholder="Describe what happened…" />
            </label>
            <button type="submit" className="owner-primary" disabled={supportBusy}>{supportBusy ? "Submitting…" : "Report issue"}</button>
          </form>
          {supportNotice && <p className="rider-availability-feedback success" role="status">{supportNotice}</p>}
          {supportError && <p className="rider-availability-feedback error" role="alert">{supportError}</p>}
          {supportTickets.length > 0 && (
            <div className="rider-stack-list rider-support-ticket-list">
              {supportTickets.map((ticket) => (
                <article key={ticket.id} className="rider-support-ticket">
                  <div className="rider-support-ticket-heading">
                    <strong>{ticket.subject} ({ticket.category})</strong>
                    <small>{ticket.status}</small>
                  </div>
                  {ticket.orderReference && <small>Order #{ticket.orderReference}</small>}
                  <div className="rider-support-ticket-messages">
                    {ticket.messages.slice(-3).map((m, idx) => (
                      <small key={idx}><strong>{m.senderRole}:</strong> {m.content}</small>
                    ))}
                  </div>
                  <div className="rider-support-ticket-reply-row">
                    <input
                      type="text"
                      placeholder="Follow-up note…"
                      value={ticketReplies[ticket.id] ?? ""}
                      onChange={(e) => setTicketReplies((prev) => ({ ...prev, [ticket.id]: e.target.value }))}
                      className="rider-support-ticket-reply"
                    />
                    <button type="button" className="owner-action-pill" disabled={supportBusy || !(ticketReplies[ticket.id] ?? "").trim()} onClick={async () => {
                      const txt = (ticketReplies[ticket.id] ?? "").trim();
                      if (!txt) return;
                      setSupportBusy(true);
                      try {
                        const updated = await sendSupportMessage(ticket.id, txt);
                        setSupportTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
                        setTicketReplies((prev) => ({ ...prev, [ticket.id]: "" }));
                      } catch (err) {
                        setSupportError(err instanceof Error ? err.message : "Unable to send reply.");
                      } finally { setSupportBusy(false); }
                    }}>Reply</button>
                    {ticket.status === "OPEN" && (
                      <button type="button" className="owner-action-pill" disabled={supportBusy} onClick={async () => {
                        setSupportBusy(true);
                        try {
                          const updated = await escalateSupportTicket(ticket.id);
                          setSupportTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
                        } catch (err) {
                          setSupportError(err instanceof Error ? err.message : "Unable to escalate ticket.");
                        } finally { setSupportBusy(false); }
                      }}>Escalate to Admin</button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
        </>
        )}
        {rejected && <section className="owner-resubmit" id="rider-resubmit">
          <h2>Resubmit application</h2>
          <form className="rider-cash-return-form" onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setResubmitBusy(true);
            setResubmitError("");
            setResubmitNotice("");
            try {
              await apiClient.post("/api/rider/application", {
                phone: (resubmitPhone || dashboard.profile.phone).trim(),
                address: (resubmitAddress || dashboard.profile.address || "").trim()
              });
              setDashboard(await getRiderDashboard());
              setResubmitNotice("Rider application resubmitted for review.");
            } catch (err) {
              setResubmitError(err instanceof Error ? err.message : "Unable to resubmit rider application.");
            } finally {
              setResubmitBusy(false);
            }
          }}>
            <label>Phone<input value={resubmitPhone || dashboard.profile.phone} onChange={(e) => setResubmitPhone(e.target.value)} required /></label>
            <label>Address<input value={resubmitAddress || dashboard.profile.address || ""} onChange={(e) => setResubmitAddress(e.target.value)} required /></label>
            <button type="submit" disabled={resubmitBusy}>{resubmitBusy ? "Resubmitting…" : "Resubmit rider application"}</button>
            {resubmitNotice && <p className="rider-availability-feedback success" role="status">{resubmitNotice}</p>}
            {resubmitError && <p className="rider-availability-feedback error" role="alert">{resubmitError}</p>}
          </form>
        </section>}
      </div>
    </section>
  </main>;
}


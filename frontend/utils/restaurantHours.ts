import type { Restaurant } from "@/types/api";

const DAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday"
] as const;

function parseTimeToMinutes(value: string): number | null {
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const mins = Number(match[2]);
  const meridiem = match[3]?.toUpperCase();
  if (!Number.isFinite(hours) || !Number.isFinite(mins) || mins < 0 || mins > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === "PM" && hours !== 12) hours += 12;
    if (meridiem === "AM" && hours === 12) hours = 0;
  } else if (hours < 0 || hours > 23) {
    return null;
  }
  return hours * 60 + mins;
}

export function getRestaurantOpenStatus(
  restaurant: Pick<Restaurant, "isAvailable" | "catalogPreview" | "operatingSchedule" | "operatingHours">,
  now: Date = new Date()
): { isOpen: boolean; label: string; todayHours: string | null } {
  if (restaurant.catalogPreview) {
    return { isOpen: false, label: "Preview only", todayHours: null };
  }
  if (restaurant.isAvailable === false) {
    return { isOpen: false, label: "Closed now", todayHours: null };
  }

  const schedule = restaurant.operatingSchedule;
  if (schedule) {
    const dayKey = DAYS[now.getDay()];
    const today = schedule[dayKey];
    if (today) {
      if (today.closed) {
        return { isOpen: false, label: "Closed today", todayHours: "Closed today" };
      }
      const openMin = parseTimeToMinutes(today.open || "");
      const closeMin = parseTimeToMinutes(today.close || "");
      const hoursLabel = [today.open, today.close].filter(Boolean).join("–") || null;
      if (openMin !== null && closeMin !== null) {
        const currentMin = now.getHours() * 60 + now.getMinutes();
        const isWithinHours = closeMin >= openMin
          ? currentMin >= openMin && currentMin <= closeMin
          : currentMin >= openMin || currentMin <= closeMin;
        return {
          isOpen: isWithinHours,
          label: isWithinHours ? "Open now" : "Closed now",
          todayHours: hoursLabel
        };
      }
      return { isOpen: true, label: "Open now", todayHours: hoursLabel };
    }
  }

  return {
    isOpen: true,
    label: "Open now",
    todayHours: restaurant.operatingHours?.trim() || null
  };
}

export function formatEstimatedDeliveryWindow(defaultPrepMinutes?: number | null, distanceKm?: number | null): string {
  const prep = typeof defaultPrepMinutes === "number" && Number.isFinite(defaultPrepMinutes)
    ? Math.max(10, Math.round(defaultPrepMinutes))
    : 25;
  const travel = typeof distanceKm === "number" && Number.isFinite(distanceKm)
    ? Math.max(8, Math.round(distanceKm * 4))
    : 10;
  const low = prep + Math.max(5, travel - 3);
  const high = low + 12;
  return `${low}–${high} min`;
}

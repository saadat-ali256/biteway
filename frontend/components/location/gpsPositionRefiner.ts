export interface GpsReadingSample {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

export function normalizeGpsAccuracy(rawAccuracy: unknown): number | null {
  if (typeof rawAccuracy !== "number" || !Number.isFinite(rawAccuracy) || rawAccuracy < 0) {
    return null;
  }
  return Math.round(rawAccuracy);
}

export function shouldAcceptGpsReading(
  currentBest: GpsReadingSample | null,
  candidate: GpsReadingSample
): boolean {
  if (!currentBest) return true;
  if (candidate.accuracy === null) return false;
  if (currentBest.accuracy === null) return true;
  return candidate.accuracy < currentBest.accuracy;
}

export function getRecommendedZoomForAccuracy(accuracyMeters: number | null): number {
  if (accuracyMeters === null) return 16;
  if (accuracyMeters > 2000) return 13;
  if (accuracyMeters > 800) return 14;
  if (accuracyMeters > 150) return 15;
  if (accuracyMeters <= 40) return 17;
  return 16;
}

export function formatGpsAccuracyWarning(accuracyMeters: number | null): string {
  if (accuracyMeters === null || accuracyMeters <= 500) {
    return "";
  }
  if (accuracyMeters > 1500) {
    return `Approximate network/IP location (±${accuracyMeters} m). Desktop browsers without GPS estimate your wider area — search your street above or drag the pin to your exact building.`;
  }
  return `Moderate GPS accuracy (±${accuracyMeters} m). Please drag the map pin onto your exact building.`;
}

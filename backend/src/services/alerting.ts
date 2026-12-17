import { logger } from "../utils/logger";

export type AlertSeverity = "warning" | "critical";
export type AlertCategory = "api" | "security" | "database" | "storage" | "backup" | "shutdown";

export interface OperationalAlert {
  category: AlertCategory;
  event: string;
  severity: AlertSeverity;
  requestId?: string;
  route?: string;
}

export type AlertProvider = (alert: OperationalAlert) => void | Promise<void>;

const thresholdValue = Number(process.env.ALERT_THRESHOLD ?? 5);
if (!Number.isSafeInteger(thresholdValue) || thresholdValue < 1 || thresholdValue > 1000) {
  throw new Error("ALERT_THRESHOLD must be an integer between 1 and 1000.");
}

const windowMsValue = Number(process.env.ALERT_WINDOW_MS ?? 60_000);
if (!Number.isSafeInteger(windowMsValue) || windowMsValue < 1000 || windowMsValue > 3_600_000) {
  throw new Error("ALERT_WINDOW_MS must be an integer between 1000 and 3600000.");
}

const alertsEnabledValue = process.env.ALERTS_ENABLED?.toLowerCase();
if (alertsEnabledValue && alertsEnabledValue !== "true" && alertsEnabledValue !== "false") {
  throw new Error("ALERTS_ENABLED must be true or false.");
}
const alertsEnabled = alertsEnabledValue !== "false";
const failureWindows = new Map<string, { startedAt: number; count: number; alerted: boolean }>();

const localProvider: AlertProvider = (alert) => {
  const { category, event, severity, requestId, route } = alert;
  const fields = { category, event, severity, requestId, route };
  if (severity === "critical") logger.error("operational.alert", fields);
  else logger.warn("operational.alert", fields);
};

let provider = localProvider;

export function sendOperationalAlert(alert: OperationalAlert): void {
  if (!alertsEnabled) return;
  void Promise.resolve().then(() => provider(alert)).catch((error: unknown) => {
    logger.error("operational.alert_provider_failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
  });
}

export function observeRepeatedFailure(
  key: string,
  alert: OperationalAlert,
  threshold = thresholdValue
): void {
  if (!alertsEnabled) return;
  const now = Date.now();
  for (const [bucketKey, bucket] of failureWindows) {
    if (now - bucket.startedAt >= windowMsValue) failureWindows.delete(bucketKey);
  }
  const current = failureWindows.get(key);
  const bucket = !current || now - current.startedAt >= windowMsValue
    ? { startedAt: now, count: 0, alerted: false }
    : current;
  bucket.count += 1;
  failureWindows.set(key, bucket);
  if (!bucket.alerted && bucket.count >= threshold) {
    bucket.alerted = true;
    sendOperationalAlert(alert);
  }
}

export function setAlertProviderForTests(nextProvider?: AlertProvider): void {
  provider = nextProvider ?? localProvider;
  failureWindows.clear();
}

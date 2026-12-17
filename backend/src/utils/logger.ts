export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogFields = Record<string, string | number | boolean | null | undefined>;

const sensitiveField = /(authorization|cookie|credential|document|email|password|phone|private|secret|token|uri|url|path|key)/i;
const mongodbUri = /mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi;
const bearerToken = /\bBearer\s+[A-Za-z0-9._~-]+/gi;
const secretAssignment = /\b(password|secret|token|authorization|cookie)\s*[:=]\s*[^\s,;]+/gi;

function safeText(value: string): string {
  return value
    .replace(/[\r\n\t]/g, " ")
    .replace(mongodbUri, "[REDACTED_MONGODB_URI]")
    .replace(bearerToken, "Bearer [REDACTED]")
    .replace(secretAssignment, "$1=[REDACTED]")
    .replace(/\b[A-Za-z]:[\\/][^"'<>|;,\r\n]+/g, "[REDACTED_PATH]")
    .replace(/\/(?:home|root|tmp|var|etc|Users|mnt|opt|srv|app|workspace)\/[^\s"'<>]+/g, "[REDACTED_PATH]")
    .slice(0, 300);
}

export function sanitizeLogFields(fields: LogFields): Record<string, string | number | boolean | null> {
  const sanitized: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (sensitiveField.test(key) || value === undefined) continue;
    sanitized[key] = typeof value === "string" ? safeText(value) : value;
  }
  return sanitized;
}

function writeLog(level: LogLevel, event: string, fields: LogFields = {}): void {
  const record = {
    timestamp: new Date().toISOString(),
    level,
    event: safeText(event),
    ...sanitizeLogFields(fields)
  };
  const line = `${JSON.stringify(record)}\n`;
  if (level === "error" || level === "warn") process.stderr.write(line);
  else process.stdout.write(line);
}

export const logger = {
  debug: (event: string, fields?: LogFields) => writeLog("debug", event, fields),
  info: (event: string, fields?: LogFields) => writeLog("info", event, fields),
  warn: (event: string, fields?: LogFields) => writeLog("warn", event, fields),
  error: (event: string, fields?: LogFields) => writeLog("error", event, fields)
};

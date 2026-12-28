export class ApiError extends Error {
  constructor(message: string, public readonly status?: number, public readonly code?: string) {
    super(message);
    this.name = "ApiError";
  }
}

const configuredApiBaseUrl = (
  process.env.NEXT_PUBLIC_API_BASE_URL?.trim() ||
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  "http://localhost:4000"
);

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1" || normalized === "[::1]";
}

function resolveRuntimeApiBaseUrl(value = configuredApiBaseUrl): string {
  if (typeof window === "undefined") return value;
  try {
    const parsed = new URL(value);
    const browserHost = window.location.hostname;
    let changed = false;
    if (isLoopbackHostname(parsed.hostname) && browserHost && !isLoopbackHostname(browserHost)) {
      parsed.hostname = browserHost;
      changed = true;
    }
    if (
      window.location.protocol === "https:" &&
      parsed.protocol === "http:" &&
      (isLoopbackHostname(parsed.hostname) || parsed.hostname === browserHost)
    ) {
      parsed.protocol = "https:";
      changed = true;
    }
    if (changed) {
      return parsed.toString().replace(/\/+$/, "");
    }
  } catch {
    return value;
  }
  return value;
}

function normalizeApiBaseUrl(value: string): { origin: string; pathPrefix: string } {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The API URL must be a valid absolute URL.");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) {
    throw new Error("The API URL must be an HTTP(S) URL without credentials, query strings or fragments.");
  }

  const pathPrefix = url.pathname
    .replace(/(?:\/api)+\/?$/i, "")
    .replace(/\/+$/, "");
  return { origin: url.origin, pathPrefix };
}

const apiBase = normalizeApiBaseUrl(resolveRuntimeApiBaseUrl(configuredApiBaseUrl));
export const apiBaseUrl = apiBase.origin;

export function resolveApiUrl(path: string, baseUrl?: string): string {
  const effectiveBaseUrl = baseUrl ?? resolveRuntimeApiBaseUrl(configuredApiBaseUrl);
  const base = normalizeApiBaseUrl(effectiveBaseUrl);
  const requestedPath = path.startsWith("/") ? path : `/${path}`;
  const route = requestedPath.replace(/^(?:\/api)+(?=\/|$)/i, "/api");
  const apiPath = route === "/api" || route.startsWith("/api/")
    ? route
    : `/api${route}`;
  return `${base.origin}${base.pathPrefix}${apiPath}`;
}

export function apiAssetUrl(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) return "";
  if (/^(?:https?:\/\/|blob:|data:)/i.test(trimmed)) return trimmed;
  return resolveApiUrl(trimmed);
}

function errorMessage(payload: unknown, fallback: string): { message: string; code?: string } {
  if (typeof payload !== "object" || payload === null) return { message: fallback };
  const record = payload as Record<string, unknown>;
  const message = typeof record.message === "string" ? record.message : fallback;
  const error = typeof record.error === "object" && record.error !== null
    ? record.error as Record<string, unknown>
    : undefined;
  return { message, ...(typeof error?.code === "string" ? { code: error.code } : {}) };
}

async function request<T>(path: string, method: "GET" | "POST", body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;

  try {
    const timeoutSignal = AbortSignal.timeout(20_000);
    response = await fetch(resolveApiUrl(path), {
      method,
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new ApiError("The request timed out. Please try again.");
    }

    throw new ApiError("Unable to connect to the service. Please try again later.");
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    if (!response.ok) {
      throw new ApiError(`Request failed (${response.status} ${response.statusText}).`, response.status);
    }
    throw new ApiError("The API returned an invalid JSON response.", response.status);
  }

  if (!response.ok) {
    const error = errorMessage(payload, `Request failed (${response.status} ${response.statusText}).`);
    throw new ApiError(error.message, response.status, error.code);
  }

  return payload as T;
}

function readCsrfCookie(): string | null {
  if (typeof document === "undefined") return null;
  for (const pair of document.cookie.split(";")) {
    const idx = pair.indexOf("=");
    if (idx < 0) continue;
    if (pair.slice(0, idx).trim() === "biteway_csrf") {
      try {
        const val = decodeURIComponent(pair.slice(idx + 1).trim());
        return val || null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

const CSRF_CACHE_TTL_MS = 45 * 60 * 1000;
let cachedCsrfToken: { value: string; expiresAt: number } | null = null;
let inFlightCsrfPromise: Promise<string> | null = null;

function clearCsrfCache() {
  cachedCsrfToken = null;
}

async function resolveCsrfToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    const fromCookie = readCsrfCookie();
    if (fromCookie) {
      cachedCsrfToken = { value: fromCookie, expiresAt: Date.now() + CSRF_CACHE_TTL_MS };
      return fromCookie;
    }
    if (cachedCsrfToken && cachedCsrfToken.expiresAt > Date.now()) {
      return cachedCsrfToken.value;
    }
  } else {
    clearCsrfCache();
  }
  if (!inFlightCsrfPromise) {
    inFlightCsrfPromise = request<{ success: boolean; data?: { csrfToken?: unknown } }>("/api/auth/csrf", "GET")
      .then((csrf) => {
        const csrfToken = csrf.data?.csrfToken;
        if (typeof csrfToken !== "string" || csrfToken.length === 0) {
          throw new ApiError("The API did not provide a request security token.");
        }
        cachedCsrfToken = { value: csrfToken, expiresAt: Date.now() + CSRF_CACHE_TTL_MS };
        return csrfToken;
      })
      .finally(() => {
        inFlightCsrfPromise = null;
      });
  }
  return inFlightCsrfPromise;
}

export function warmCsrfToken(): void {
  if (typeof window === "undefined") return;
  void resolveCsrfToken(false).catch(() => undefined);
}

async function write<T>(path: string, method: "POST" | "PATCH" | "DELETE", body?: unknown, retried = false): Promise<T> {
  const csrfToken = await resolveCsrfToken(retried);

  let response: Response;
  try {
    response = await fetch(resolveApiUrl(path), {
      method,
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(method === "DELETE" ? {} : { "Content-Type": "application/json" }),
        "X-CSRF-Token": csrfToken
      },
      ...(method === "DELETE" ? {} : { body: JSON.stringify(body ?? {}) }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000)
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new ApiError("The request timed out. Please try again.");
    }
    throw new ApiError("Unable to connect to the service. Please try again later.");
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError(`Request failed (${response.status} ${response.statusText}).`, response.status);
  }
  if (!response.ok) {
    const error = errorMessage(payload, `Request failed (${response.status} ${response.statusText}).`);
    if (!retried && response.status === 403 && error.code === "CSRF_INVALID") {
      return write<T>(path, method, body, true);
    }
    throw new ApiError(error.message, response.status, error.code);
  }
  return payload as T;
}

const GET_CACHE_TTL_MS = 15_000;
const AUTH_ME_CACHE_TTL_MS = 3_000;
const getResponseCache = new Map<string, { expiresAt: number; payload: unknown }>();
const inFlightGets = new Map<string, Promise<unknown>>();

function clearGetCache() {
  getResponseCache.clear();
}

function invalidateGetCacheForWrite(path: string) {
  if (path.startsWith("/api/auth/login") || path.startsWith("/api/auth/logout") || path.startsWith("/api/auth/register") || path.startsWith("/api/auth/verify")) {
    clearCsrfCache();
    clearGetCache();
    return;
  }
  if (path.startsWith("/api/customer/dashboard/recently-viewed") || /\/api\/deals\/[^/]+\/track/.test(path)) {
    return;
  }
  if (path.startsWith("/api/customer/cart")) {
    for (const key of getResponseCache.keys()) {
      if (key.startsWith("/api/customer/cart")) getResponseCache.delete(key);
    }
    return;
  }
  if (path.startsWith("/api/notifications")) {
    for (const key of getResponseCache.keys()) {
      if (key.startsWith("/api/notifications")) getResponseCache.delete(key);
    }
    return;
  }
  if (path.startsWith("/api/customer/dashboard")) {
    for (const key of getResponseCache.keys()) {
      if (key.startsWith("/api/customer/dashboard")) getResponseCache.delete(key);
    }
    return;
  }
  if (path.startsWith("/api/orders")) {
    for (const key of getResponseCache.keys()) {
      if (key.startsWith("/api/orders") || key.startsWith("/api/customer/cart")) getResponseCache.delete(key);
    }
    return;
  }
  if (path.startsWith("/api/rider")) {
    for (const key of getResponseCache.keys()) {
      if (key.startsWith("/api/rider")) getResponseCache.delete(key);
    }
    return;
  }
  clearGetCache();
}

const NO_CACHE_GET_PREFIXES = [
  "/api/auth/csrf",
  "/api/orders",
  "/api/rider",
  "/api/restaurant-owner/orders",
  "/api/restaurant-owner/live-map",
  "/api/restaurant-owner/dashboard",
  "/api/admin/live-map",
  "/api/admin/deliveries",
  "/api/admin/orders",
  "/api/admin/riders",
  "/api/notifications",
  "/api/chat",
  "/api/customer/cart",
  "/api/site-settings/announcement"
];

function isLiveNoCachePath(path: string): boolean {
  return NO_CACHE_GET_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`));
}

function ttlForGet(path: string): number {
  if (isLiveNoCachePath(path)) return 0;
  if (path.startsWith("/api/auth/me")) return AUTH_ME_CACHE_TTL_MS;
  return GET_CACHE_TTL_MS;
}

function withCallerSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    const err = new Error("Aborted");
    err.name = "AbortError";
    return Promise.reject(err);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      const err = new Error("Aborted");
      err.name = "AbortError";
      reject(err);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

async function cachedGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const ttl = typeof window === "undefined" ? 0 : ttlForGet(path);
  if (typeof window === "undefined") {
    return request<T>(path, "GET", undefined, signal);
  }
  const now = Date.now();
  if (ttl > 0 && !path.startsWith("/api/auth/me")) {
    const cached = getResponseCache.get(path);
    if (cached && cached.expiresAt > now) {
      return cached.payload as T;
    }
  }
  let pending = inFlightGets.get(path) as Promise<T> | undefined;
  if (!pending) {
    pending = request<T>(path, "GET", undefined)
      .then((data) => {
        if (ttl > 0 && !path.startsWith("/api/auth/me")) {
          getResponseCache.set(path, { expiresAt: Date.now() + ttl, payload: data });
        }
        return data;
      })
      .finally(() => {
        inFlightGets.delete(path);
      });
    inFlightGets.set(path, pending);
  }
  return withCallerSignal(pending, signal);
}

export const apiClient = {
  get: <T>(path: string, signal?: AbortSignal) => cachedGet<T>(path, signal),
  getBlob: async (path: string, signal?: AbortSignal): Promise<Blob> => {
    const response = await fetch(resolveApiUrl(path), {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/octet-stream,image/*,application/pdf" },
      signal
    });
    if (!response.ok) {
      let payload: unknown;
      try { payload = await response.json(); } catch { payload = undefined; }
      const error = errorMessage(payload, `Request failed (${response.status} ${response.statusText}).`);
      throw new ApiError(error.message, response.status, error.code);
    }
    return response.blob();
  },
  post: <T>(path: string, body?: unknown) => {
    invalidateGetCacheForWrite(path);
    return write<T>(path, "POST", body);
  },
  patch: <T>(path: string, body?: unknown) => {
    invalidateGetCacheForWrite(path);
    return write<T>(path, "PATCH", body);
  },
  delete: <T>(path: string): Promise<T> => {
    invalidateGetCacheForWrite(path);
    return write<T>(path, "DELETE");
  }
};

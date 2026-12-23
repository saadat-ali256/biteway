import { NextRequest, NextResponse } from "next/server";

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1" || normalized === "[::1]";
}

function apiOrigin(): string {
  const configured =
    process.env.NEXT_PUBLIC_API_BASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_API_URL?.trim() ||
    "http://localhost:4000";
  const url = new URL(configured);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
    throw new Error("The API URL must be an HTTP(S) origin without embedded credentials.");
  }
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:" && !isLoopbackHost(url.hostname)) {
    throw new Error("The production API URL must use HTTPS.");
  }
  return url.origin;
}

function routingOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_OSRM_ROUTING_URL ?? "https://router.project-osrm.org";
  const url = new URL(configured);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) {
    throw new Error("The routing URL must be an HTTP(S) URL without credentials, query strings or fragments.");
  }
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:" && !isLoopbackHost(url.hostname)) {
    throw new Error("The production routing URL must use HTTPS.");
  }
  return url.origin;
}

function requestHostname(request: NextRequest): string {
  const rawHost =
    request.headers.get("x-forwarded-host")?.split(",")[0].trim() ||
    request.headers.get("host")?.split(",")[0].trim();
  if (rawHost) {
    try {
      return new URL(`http://${rawHost}`).hostname;
    } catch {
      // Fall back to nextUrl.hostname if Host header is malformed
    }
  }
  return request.nextUrl.hostname;
}

function effectiveApiOrigin(request: NextRequest, isHttps: boolean): string {
  const configured = apiOrigin();
  const parsed = new URL(configured);
  const reqHost = requestHostname(request);
  let changed = false;
  if (isLoopbackHost(parsed.hostname) && reqHost && !isLoopbackHost(reqHost)) {
    parsed.hostname = reqHost;
    changed = true;
  }
  if (isHttps && parsed.protocol === "http:" && (isLoopbackHost(parsed.hostname) || parsed.hostname === reqHost)) {
    parsed.protocol = "https:";
    changed = true;
  }
  return changed ? parsed.origin : configured;
}

function securityPolicy(nonce: string, api: string, routing: string, isHttps: boolean): string {
  const socket = api.replace(/^http:/, "ws:").replace(/^https:/, "wss:");
  const scriptSources = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "https://js.stripe.com"];
  const styleSources = [
    "'self'",
    `'nonce-${nonce}'`,
    "https://fonts.googleapis.com"
  ];
  const imageSources = ["'self'", "data:", "blob:", api, "https://*.stripe.com", "https://tile.openstreetmap.org", "https://*.tile.openstreetmap.org"];
  if (process.env.NODE_ENV !== "production") scriptSources.push("'unsafe-eval'");

  return [
    "default-src 'self'",
    `script-src ${scriptSources.join(" ")}`,
    `style-src ${styleSources.join(" ")}`,
    "style-src-attr 'none'",
    "font-src 'self' https://fonts.gstatic.com data:",
    `img-src ${imageSources.join(" ")}`,
    `media-src 'self' ${api}`,
    `connect-src 'self' ${api} ${socket} ${routing} https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://api.stripe.com https://r.stripe.com https://m.stripe.network https://nominatim.openstreetmap.org`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src https://www.openstreetmap.org https://js.stripe.com https://hooks.stripe.com",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    ...(process.env.NODE_ENV === "production" && isHttps ? ["upgrade-insecure-requests"] : [])
  ].join("; ");
}

export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const isHttps =
    request.nextUrl.protocol === "https:" ||
    forwardedProto?.split(",")[0].trim() === "https" ||
    process.env.BITEWAY_HTTPS === "true";
  const policy = securityPolicy(nonce, effectiveApiOrigin(request, isHttps), routingOrigin(), isHttps);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);

  const response = NextResponse.next({
    request: { headers: requestHeaders }
  });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(self)");

  if (process.env.NODE_ENV === "production" && isHttps) {
    response.headers.set("Strict-Transport-Security", "max-age=31536000");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)"]
};

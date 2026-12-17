import type { CookieOptions, Request, Response } from "express";
import { randomBytes } from "node:crypto";

export const ACCESS_COOKIE = "biteway_access";
export const CSRF_COOKIE = "biteway_csrf";

function cookieOptions(httpOnly: boolean, maxAge?: number): CookieOptions {
  const production = process.env.NODE_ENV === "production";
  const httpsEnabled =
    production ||
    process.env.HTTPS_ENABLED?.trim().toLowerCase() === "true" ||
    process.env.COOKIE_SECURE?.trim().toLowerCase() === "true";
  return {
    httpOnly,
    secure: httpsEnabled,
    sameSite: production ? "none" : "lax",
    path: "/",
    ...(maxAge === undefined ? {} : { maxAge })
  };
}

export function setAccessCookie(res: Response, token: string, ttlSeconds?: number): void {
  res.cookie(ACCESS_COOKIE, token, cookieOptions(true, ttlSeconds === undefined ? undefined : ttlSeconds * 1000));
}

export function clearAccessCookie(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, cookieOptions(true));
}

export function setCsrfCookie(res: Response): string {
  const token = randomBytes(32).toString("base64url");
  res.cookie(CSRF_COOKIE, token, cookieOptions(false, 60 * 60 * 1000));
  return token;
}

export function getCookie(req: Request, name: string): string | undefined {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return undefined;
  for (const pair of cookieHeader.split(";")) {
    const separator = pair.indexOf("=");
    if (separator < 0 || pair.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(pair.slice(separator + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

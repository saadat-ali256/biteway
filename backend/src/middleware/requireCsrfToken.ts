import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { AuthError } from "../utils/authErrors";
import { CSRF_COOKIE, getCookie } from "../utils/authCookies";

function tokensMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function requireCsrfToken(req: Request, _res: Response, next: NextFunction): void {
  const cookieToken = getCookie(req, CSRF_COOKIE);
  const headerToken = req.get("x-csrf-token");
  if (!cookieToken || !headerToken || !tokensMatch(cookieToken, headerToken)) {
    next(new AuthError(403, "CSRF_INVALID", "Request security token is missing or invalid."));
    return;
  }
  next();
}

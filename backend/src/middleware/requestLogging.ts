import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { observeRepeatedFailure } from "../services/alerting";
import { logger } from "../utils/logger";

const validRequestId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function routeTemplate(originalUrl: string, route: string | undefined): string {
  if (!route || route === "*") return "unmatched";
  const actualSegments = originalUrl.split(/[?#]/, 1)[0].split("/").filter(Boolean);
  const routeSegments = route.split("/").filter(Boolean);
  if (actualSegments.length < routeSegments.length) return "unmatched";

  const prefix = actualSegments.slice(0, actualSegments.length - routeSegments.length);
  const suffix = actualSegments.slice(prefix.length);
  for (let index = 0; index < routeSegments.length; index += 1) {
    if (!routeSegments[index].startsWith(":") && routeSegments[index] !== suffix[index]) return "unmatched";
  }
  const template = [...prefix, ...routeSegments].join("/");
  return `/${template}${route.endsWith("/") ? "/" : ""}`;
}

export function requestLogging(req: Request, res: Response, next: NextFunction): void {
  const suppliedId = req.get("x-request-id");
  const requestId = suppliedId && validRequestId.test(suppliedId) ? suppliedId : randomUUID();
  const startedAt = process.hrtime.bigint();
  res.locals.requestId = requestId;
  res.setHeader("X-Request-ID", requestId);

  res.once("finish", () => {
    const route = routeTemplate(req.originalUrl, typeof req.route?.path === "string" ? req.route.path : undefined);
    const statusCode = res.statusCode;
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    logger.info("http.request.completed", {
      requestId,
      method: req.method,
      route,
      statusCode,
      durationMs: Math.round(durationMs * 100) / 100
    });

    if (statusCode >= 500) {
      observeRepeatedFailure(`api:${route}:${statusCode}`, {
        category: "api",
        event: "repeated_server_errors",
        severity: "critical",
        requestId,
        route
      });
    } else if (statusCode === 401 || statusCode === 403) {
      observeRepeatedFailure(`security:${route}:${statusCode}`, {
        category: "security",
        event: "repeated_authentication_or_authorization_failures",
        severity: "warning",
        requestId,
        route
      });
    }
  });

  next();
}

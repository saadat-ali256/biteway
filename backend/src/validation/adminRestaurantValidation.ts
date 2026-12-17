import type { Request } from "express";
import { AdminRestaurantError } from "../utils/adminRestaurantErrors";

export type AdminRestaurantStatus = "PENDING" | "APPROVED" | "ACTIVE" | "REJECTED" | "SUSPENDED";

export interface AdminRestaurantListQuery {
  page: number;
  limit: number;
  search?: string;
  status?: AdminRestaurantStatus;
}

const allowedQueryParameters = new Set(["page", "limit", "search", "status"]);
const allowedStatuses = new Set<AdminRestaurantStatus>(["PENDING", "APPROVED", "ACTIVE", "REJECTED", "SUSPENDED"]);

function readQueryString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", `${field} must be provided once as a string.`, [field]);
  }
  return value;
}

function parsePositiveInteger(value: string | undefined, field: string, defaultValue: number, maximum: number): number {
  if (value === undefined) return defaultValue;
  if (!/^\d+$/.test(value)) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", `${field} must be a positive whole number.`, [field]);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", `${field} must be between 1 and ${maximum}.`, [field]);
  }
  return parsed;
}

export function parseAdminRestaurantListQuery(query: Request["query"]): AdminRestaurantListQuery {
  const unsupported = Object.keys(query).filter((key) => !allowedQueryParameters.has(key));
  if (unsupported.length > 0) {
    throw new AdminRestaurantError(
      400,
      "VALIDATION_ERROR",
      `Unsupported query parameter${unsupported.length === 1 ? "" : "s"}: ${unsupported.join(", ")}.`,
      unsupported
    );
  }

  const page = parsePositiveInteger(readQueryString(query.page, "page"), "page", 1, 100_000);
  const limit = parsePositiveInteger(readQueryString(query.limit, "limit"), "limit", 10, 50);
  const rawSearch = readQueryString(query.search, "search");
  const search = rawSearch?.trim();
  if (search !== undefined && search.length === 0) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "search must not be empty.", ["search"]);
  }
  if (search && search.length > 100) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "search must not exceed 100 characters.", ["search"]);
  }

  const status = readQueryString(query.status, "status");
  if (status !== undefined && !allowedStatuses.has(status as AdminRestaurantStatus)) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "status is not supported.", ["status"]);
  }

  return {
    page,
    limit,
    ...(search ? { search } : {}),
    ...(status ? { status: status as AdminRestaurantStatus } : {})
  };
}

export function validateRestaurantId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "Restaurant ID must be a valid MongoDB ObjectId.", ["restaurantId"]);
  }
  return value;
}

export function validateApprovalBody(body: unknown): void {
  if (body === undefined) return;
  if (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).length > 0) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "Approval requests do not accept additional fields.");
  }
}

export function validateRejectionReason(body: unknown): string {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "Request body must be a JSON object.", ["reason"]);
  }
  const input = body as Record<string, unknown>;
  const unsupported = Object.keys(input).filter((key) => key !== "reason");
  if (unsupported.length > 0) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  }
  if (typeof input.reason !== "string" || input.reason.trim().length < 5 || input.reason.trim().length > 1000) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "Rejection reason must be between 5 and 1000 characters.", ["reason"]);
  }
  return input.reason.trim();
}

export function validateRestaurantLocation(body: unknown): { latitude: number; longitude: number } | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const input = body as Record<string, unknown>;
  const unsupported = Object.keys(input).filter((key) => key !== "latitude" && key !== "longitude");
  if (unsupported.length) throw new AdminRestaurantError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  if (input.latitude === null && input.longitude === null) return null;
  if (typeof input.latitude !== "number" || !Number.isFinite(input.latitude) || input.latitude < -90 || input.latitude > 90) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "Latitude must be between -90 and 90.", ["latitude"]);
  }
  if (typeof input.longitude !== "number" || !Number.isFinite(input.longitude) || input.longitude < -180 || input.longitude > 180) {
    throw new AdminRestaurantError(400, "VALIDATION_ERROR", "Longitude must be between -180 and 180.", ["longitude"]);
  }
  return { latitude: input.latitude, longitude: input.longitude };
}

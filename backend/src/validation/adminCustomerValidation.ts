import type { Request } from "express";
import { AdminCustomerError } from "../utils/adminCustomerErrors";

export type CustomerAccountStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";
export type CustomerStatusTransition = "ACTIVE" | "SUSPENDED";
export type CustomerSortField = "createdAt" | "name" | "email";

export interface AdminCustomerListQuery {
  page: number;
  limit: number;
  search?: string;
  status?: CustomerAccountStatus;
  emailVerified?: boolean;
  fromDate?: Date;
  toDateExclusive?: Date;
  sortBy: CustomerSortField;
  sortOrder: "asc" | "desc";
}

function readString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", `${field} must be provided once as a string.`, [field]);
  }
  return value;
}

function positiveInteger(value: string | undefined, field: string, fallback: number, maximum: number): number {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", `${field} must be a positive whole number.`, [field]);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", `${field} must be between 1 and ${maximum}.`, [field]);
  }
  return parsed;
}

function readDate(value: string | undefined, field: string): Date | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", `${field} must use YYYY-MM-DD format.`, [field]);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", `${field} is not a valid date.`, [field]);
  }
  return date;
}

export function parseAdminCustomerListQuery(query: Request["query"]): AdminCustomerListQuery {
  const allowed = new Set(["page", "limit", "search", "status", "emailVerified", "fromDate", "toDate", "sortBy", "sortOrder"]);
  const unsupported = Object.keys(query).filter((key) => !allowed.has(key));
  if (unsupported.length) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "Query contains unsupported parameters.", unsupported);
  }

  const page = positiveInteger(readString(query.page, "page"), "page", 1, 100_000);
  const limit = positiveInteger(readString(query.limit, "limit"), "limit", 10, 50);
  const search = readString(query.search, "search")?.trim();
  if (search !== undefined && (search.length < 1 || search.length > 100)) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "search must contain 1–100 characters.", ["search"]);
  }

  const statusValue = readString(query.status, "status");
  if (statusValue && !["PENDING", "ACTIVE", "SUSPENDED", "REJECTED"].includes(statusValue)) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "status is not supported.", ["status"]);
  }
  const verifiedValue = readString(query.emailVerified, "emailVerified");
  if (verifiedValue !== undefined && verifiedValue !== "true" && verifiedValue !== "false") {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "emailVerified must be true or false.", ["emailVerified"]);
  }
  const fromDate = readDate(readString(query.fromDate, "fromDate"), "fromDate");
  const toDate = readDate(readString(query.toDate, "toDate"), "toDate");
  if (fromDate && toDate && fromDate > toDate) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "fromDate must be on or before toDate.", ["fromDate", "toDate"]);
  }

  const sortBy = readString(query.sortBy, "sortBy") ?? "createdAt";
  if (!["createdAt", "name", "email"].includes(sortBy)) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "sortBy is not supported.", ["sortBy"]);
  }
  const sortOrder = readString(query.sortOrder, "sortOrder") ?? "desc";
  if (sortOrder !== "asc" && sortOrder !== "desc") {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "sortOrder must be asc or desc.", ["sortOrder"]);
  }

  return {
    page,
    limit,
    sortBy: sortBy as CustomerSortField,
    sortOrder,
    ...(search ? { search } : {}),
    ...(statusValue ? { status: statusValue as CustomerAccountStatus } : {}),
    ...(verifiedValue !== undefined ? { emailVerified: verifiedValue === "true" } : {}),
    ...(fromDate ? { fromDate } : {}),
    ...(toDate ? { toDateExclusive: new Date(toDate.getTime() + 24 * 60 * 60 * 1000) } : {})
  };
}

export function validateCustomerId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f\d]{24}$/i.test(value)) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "Customer ID must be a valid MongoDB ObjectId.", ["customerId"]);
  }
  return value;
}

export function validateCustomerStatusBody(body: unknown): { status: CustomerStatusTransition; reason?: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "Request body must be a JSON object.");
  }
  const input = body as Record<string, unknown>;
  const unsupported = Object.keys(input).filter((key) => !["status", "reason"].includes(key));
  if (unsupported.length) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "Request contains unsupported fields.", unsupported);
  }
  if (input.status !== "ACTIVE" && input.status !== "SUSPENDED") {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "status must be ACTIVE or SUSPENDED.", ["status"]);
  }
  if (input.status === "SUSPENDED") {
    if (typeof input.reason !== "string" || input.reason.trim().length < 5 || input.reason.trim().length > 1000) {
      throw new AdminCustomerError(400, "VALIDATION_ERROR", "Suspension reason must be between 5 and 1000 characters.", ["reason"]);
    }
    return { status: input.status, reason: input.reason.trim() };
  }
  if (input.reason !== undefined && (typeof input.reason !== "string" || input.reason.trim().length > 1000)) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "Reason must not exceed 1000 characters.", ["reason"]);
  }
  return { status: input.status, ...(typeof input.reason === "string" && input.reason.trim() ? { reason: input.reason.trim() } : {}) };
}

import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import type { AuthenticatedRequest } from "../types/auth";
import {
  getAdminCustomerDetails,
  listAdminCustomerOrders,
  listAdminCustomers,
  updateAdminCustomerStatus
} from "../services/adminCustomerService";
import {
  parseAdminCustomerListQuery,
  validateCustomerId,
  validateCustomerStatusBody
} from "../validation/adminCustomerValidation";
import { AdminCustomerError } from "../utils/adminCustomerErrors";
import { AuthError } from "../utils/authErrors";

function administratorObjectId(req: Request): mongoose.Types.ObjectId {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id;
}

function parsePaginationQuery(query: Request["query"]) {
  const allowed = new Set(["page", "limit"]);
  const unsupported = Object.keys(query).filter((key) => !allowed.has(key));
  if (unsupported.length) {
    throw new AdminCustomerError(400, "VALIDATION_ERROR", "Query contains unsupported parameters.", unsupported);
  }
  const parse = (value: unknown, field: string, fallback: number, maximum: number) => {
    if (value === undefined) return fallback;
    if (typeof value !== "string" || !/^\d+$/.test(value)) {
      throw new AdminCustomerError(400, "VALIDATION_ERROR", `${field} must be a positive whole number.`, [field]);
    }
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 1 || number > maximum) {
      throw new AdminCustomerError(400, "VALIDATION_ERROR", `${field} must be between 1 and ${maximum}.`, [field]);
    }
    return number;
  };
  return { page: parse(query.page, "page", 1, 100_000), limit: parse(query.limit, "limit", 10, 50) };
}

export async function listAdminCustomersController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await listAdminCustomers(parseAdminCustomerListQuery(req.query));
    res.json({ success: true, message: "Customers retrieved successfully.", data: result.customers, pagination: result.pagination, summary: result.summary });
  } catch (error) { next(error); }
}

export async function getAdminCustomerController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getAdminCustomerDetails(validateCustomerId(req.params.customerId));
    res.json({ success: true, message: "Customer details retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function listAdminCustomerOrdersController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { page, limit } = parsePaginationQuery(req.query);
    const data = await listAdminCustomerOrders(validateCustomerId(req.params.customerId), page, limit);
    res.json({ success: true, message: "Customer orders retrieved successfully.", data: data.orders, pagination: data.pagination });
  } catch (error) { next(error); }
}

export async function updateAdminCustomerStatusController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { status, reason } = validateCustomerStatusBody(req.body);
    const data = await updateAdminCustomerStatus(validateCustomerId(req.params.customerId), administratorObjectId(req), status, reason);
    res.json({ success: true, message: `Customer ${status === "SUSPENDED" ? "suspended" : "reactivated"} successfully.`, data });
  } catch (error) { next(error); }
}

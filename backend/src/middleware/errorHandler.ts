import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import multer from "multer";
import { RestaurantQueryValidationError } from "../utils/restaurantQuery";
import { AdminRestaurantError } from "../utils/adminRestaurantErrors";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import { AdminCustomerError } from "../utils/adminCustomerErrors";
import { DocumentValidationError } from "../utils/documentValidation";
import { PrivateDocumentStorageError } from "../utils/privateDocumentStorage";
import { ObjectStorageError } from "../utils/objectStorage";
import { CommunityError } from "../utils/communityErrors";
import { sendOperationalAlert } from "../services/alerting";
import { logger, sanitizeLogFields } from "../utils/logger";

type ApiErrorCode = "VALIDATION_ERROR" | "DUPLICATE_KEY" | "INVALID_JSON" | "INVALID_QUERY" | "INTERNAL_SERVER_ERROR" |
  "AUTHENTICATION_REQUIRED" | "INVALID_CREDENTIALS" | "EMAIL_NOT_VERIFIED" | "EMAIL_DELIVERY_UNAVAILABLE" |
  "OTP_INVALID" | "OTP_EXPIRED" | "RATE_LIMITED" | "CSRF_INVALID" | "AUTH_CONFIGURATION_ERROR" | "FORBIDDEN" |
  "NOT_FOUND" | "CONFLICT" | "INVALID_STATUS_TRANSITION" | "DOCUMENT_NOT_FOUND" | "ASSIGNMENT_EXPIRED" |
  "CASH_LEDGER_BUSY" | "CASH_LEDGER_LOCK_EXPIRED" | "IDEMPOTENCY_CONFLICT" |
  "DOCUMENT_STORAGE_UNAVAILABLE" | "STORAGE_CONFIGURATION_ERROR" | "PAYMENT_PROVIDER_UNAVAILABLE" |
  "MAINTENANCE_MODE" | "STORAGE_UNAVAILABLE" | "CANCELLATION_CLEANUP_FAILED";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hasMongoDuplicateKey(error: unknown): boolean {
  return isRecord(error) && error.code === 11000;
}

function isMalformedJson(error: unknown): boolean {
  return error instanceof SyntaxError &&
    isRecord(error) &&
    error.status === 400 &&
    error.type === "entity.parse.failed";
}

function isPayloadTooLarge(error: unknown): boolean {
  return isRecord(error) && (error.type === "entity.too.large" || error.status === 413);
}

function sendError(
  res: Response,
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: { fields: string[] }
) {
  res.status(status).json({
    success: false,
    message,
    data: null,
    error: {
      code,
      ...(details ? { details } : {})
    }
  });
}

export function errorHandler(error: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof RestaurantQueryValidationError) {
    sendError(res, 400, "INVALID_QUERY", error.message, { fields: error.fields });
    return;
  }

  if (error instanceof AdminRestaurantError) {
    sendError(
      res,
      error.status,
      error.code,
      error.message,
      error.fields ? { fields: error.fields } : undefined
    );
    return;
  }

  if (error instanceof AdminCustomerError) {
    sendError(
      res,
      error.status,
      error.code,
      error.message,
      error.fields ? { fields: error.fields } : undefined
    );
    return;
  }

  if (error instanceof RiderError) {
    sendError(
      res,
      error.status,
      error.code,
      error.message,
      error.fields ? { fields: error.fields } : undefined
    );
    return;
  }

  if (error instanceof CommunityError) {
    sendError(
      res,
      error.status,
      error.code,
      error.message,
      error.fields ? { fields: error.fields } : undefined
    );
    return;
  }

  if (error instanceof PrivateDocumentStorageError) {
    const route = typeof req.route?.path === "string" ? req.route.path : "unmatched";
    logger.error("private_document_storage.request_failed", {
      requestId: res.locals.requestId,
      errorCode: error.code
    });
    if (error.code !== "DOCUMENT_UNAVAILABLE") {
      sendOperationalAlert({
        category: "storage",
        event: "private_document_storage_unavailable",
        severity: "critical",
        requestId: res.locals.requestId,
        route
      });
    }
    if (error.code === "DOCUMENT_UNAVAILABLE") {
      sendError(res, 404, "DOCUMENT_NOT_FOUND", "The requested document is unavailable.");
    } else {
      sendError(
        res,
        503,
        error.code === "STORAGE_CONFIGURATION_ERROR" ? "STORAGE_CONFIGURATION_ERROR" : "DOCUMENT_STORAGE_UNAVAILABLE",
        error.code === "STORAGE_CONFIGURATION_ERROR"
          ? "Private document storage is not configured correctly."
          : "Private document storage is unavailable."
      );
    }
    return;
  }

  if (error instanceof ObjectStorageError) {
    if (error.code === "OBJECT_NOT_FOUND" || error.code === "INVALID_KEY") {
      sendError(res, 404, "NOT_FOUND", "The requested media asset was not found.");
    } else {
      sendError(
        res,
        503,
        error.code === "STORAGE_CONFIGURATION_ERROR" ? "STORAGE_CONFIGURATION_ERROR" : "STORAGE_UNAVAILABLE",
        error.code === "STORAGE_CONFIGURATION_ERROR"
          ? "Media storage is not configured correctly."
          : "Media storage is temporarily unavailable."
      );
    }
    return;
  }

  if (error instanceof DocumentValidationError) {
    sendError(res, 400, "VALIDATION_ERROR", error.message, { fields: ["document"] });
    return;
  }

  if (error instanceof AuthError) {
    sendError(res, error.status, error.code, error.message, error.fields ? { fields: error.fields } : undefined);
    return;
  }

  if (error instanceof mongoose.Error.ValidationError) {
    sendError(res, 400, "VALIDATION_ERROR", "Request validation failed.", {
      fields: Object.keys(error.errors)
    });
    return;
  }

  if (error instanceof mongoose.Error.CastError) {
    sendError(res, 400, "VALIDATION_ERROR", "Request validation failed.", {
      fields: [error.path]
    });
    return;
  }

  if (hasMongoDuplicateKey(error)) {
    sendError(res, 409, "DUPLICATE_KEY", "A record with the supplied value already exists.");
    return;
  }

  if (isMalformedJson(error)) {
    sendError(res, 400, "INVALID_JSON", "Request body contains invalid JSON.");
    return;
  }

  if (isPayloadTooLarge(error)) {
    sendError(res, 413, "VALIDATION_ERROR", "Uploaded payload exceeds the maximum allowed size.");
    return;
  }

  if (error instanceof multer.MulterError) {
    const msg = error.code === "LIMIT_FILE_SIZE"
      ? "Uploaded file exceeds the maximum allowed size."
      : "Uploaded file is invalid.";
    sendError(res, 400, "VALIDATION_ERROR", msg, { fields: [error.field || "file"] });
    return;
  }

  const diagnosticMessage = error instanceof Error
    ? sanitizeLogFields({ summary: error.message }).summary
    : undefined;
  logger.error("api.unhandled_error", {
    requestId: res.locals.requestId,
    route: typeof req.route?.path === "string" ? req.route.path : "unmatched",
    errorName: error instanceof Error ? error.name : "UnknownError",
    ...(typeof diagnosticMessage === "string" ? { summary: diagnosticMessage } : {})
  });
  const devStack = error instanceof Error
    ? sanitizeLogFields({ errorMessage: error.stack ?? error.message }).errorMessage
    : undefined;
  const message = process.env.NODE_ENV === "development" && typeof devStack === "string"
    ? `An unexpected server error occurred: ${devStack}`
    : "An unexpected server error occurred.";
  sendError(res, 500, "INTERNAL_SERVER_ERROR", message);
}

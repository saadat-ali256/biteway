import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import type { AuthenticatedRequest } from "../types/auth";
import { RiderProfile } from "../models/RiderProfile";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { getRiderProfile, getRiderReviewHistory, listRiderProfiles, transitionRider } from "../services/riderAdminService";
import { validateObjectId, validateReason, validateRiderDocumentId, validateRiderListQuery } from "../validation/riderValidation";
import { AuthError } from "../utils/authErrors";
import { RiderError } from "../utils/riderErrors";
import { readSafeRiderDocument } from "../utils/riderDocumentStorage";
import { PrivateDocumentStorageError } from "../utils/privateDocumentStorage";

function administratorObjectId(req: Request): mongoose.Types.ObjectId {
  const id = (req as AuthenticatedRequest).authenticatedUserId;
  if (!id) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
  return id;
}

export async function listRiders(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const result = await listRiderProfiles(validateRiderListQuery(req.query));
    res.json({ success: true, message: "Rider profiles retrieved successfully.", data: result.riders, pagination: result.pagination, summary: result.summary });
  } catch (error) { next(error); }
}

export async function riderDetails(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getRiderProfile(validateObjectId(req.params.riderId));
    res.json({ success: true, message: "Rider profile retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function riderHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getRiderReviewHistory(validateObjectId(req.params.riderId));
    res.json({ success: true, message: "Rider review history retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function approveRider(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const notes = validateReason(req.body, "notes", false);
    const data = await transitionRider(validateObjectId(req.params.riderId), administratorObjectId(req), "APPROVED", undefined, notes);
    res.json({ success: true, message: "Rider approved successfully.", data });
  } catch (error) { next(error); }
}

export async function rejectRider(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reason = validateReason(req.body, "reason", true);
    const data = await transitionRider(validateObjectId(req.params.riderId), administratorObjectId(req), "REJECTED", reason);
    res.json({ success: true, message: "Rider rejected successfully.", data });
  } catch (error) { next(error); }
}

export async function suspendRider(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reason = validateReason(req.body, "reason", true);
    const data = await transitionRider(validateObjectId(req.params.riderId), administratorObjectId(req), "SUSPENDED", reason);
    res.json({ success: true, message: "Rider suspended successfully.", data });
  } catch (error) { next(error); }
}

export async function reactivateRider(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const notes = validateReason(req.body, "notes", false);
    const data = await transitionRider(validateObjectId(req.params.riderId), administratorObjectId(req), "REACTIVATED", undefined, notes);
    res.json({ success: true, message: "Rider reactivated successfully.", data });
  } catch (error) { next(error); }
}

export async function getRiderDocument(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const riderId = validateObjectId(req.params.riderId);
    const documentId = validateRiderDocumentId(req.params.documentId);
    const profile = await RiderProfile.findById(riderId)
      .select("+cnicFront.storagePath +cnicBack.storagePath +profilePhoto.storagePath +drivingLicenseImage.storagePath +vehicleRegistrationDocument.storagePath +insuranceDocument.storagePath")
      .lean();
    if (!profile) throw new RiderError(404, "NOT_FOUND", "Rider profile was not found.");
    const documents = [profile.profilePhoto, profile.cnicFront, profile.cnicBack, profile.drivingLicenseImage, profile.vehicleRegistrationDocument, profile.insuranceDocument].filter(Boolean) as any[];
    const document = documents.find((item) => item.documentId === documentId);
    if (!document) throw new RiderError(404, "DOCUMENT_NOT_FOUND", "The requested verification document was not submitted.");
    let file;
    try {
      file = await readSafeRiderDocument(document.storagePath, document.mimeType, document.originalName);
    } catch (error) {
      if (error instanceof PrivateDocumentStorageError && error.code !== "DOCUMENT_UNAVAILABLE") throw error;
      throw new RiderError(404, "DOCUMENT_NOT_FOUND", "The requested verification document is unavailable.");
    }
    await AdminAuditLog.create({
      administratorId: administratorObjectId(req),
      action: "RIDER_DOCUMENT_VIEW",
      entityType: "RIDER_DOCUMENT",
      entityId: documentId,
      at: new Date(),
      metadata: { riderProfileId: riderId, documentKind: document.kind }
    });
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `inline; filename="${file.originalName.replace(/[^A-Za-z0-9_.-]/g, "_")}"`);
    res.send(file.buffer);
  } catch (error) { next(error); }
}

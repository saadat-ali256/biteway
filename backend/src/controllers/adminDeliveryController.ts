import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { RiderError } from "../utils/riderErrors";
import { listAdminDeliveries } from "../services/adminDeliveryService";
import { initiateAssignment } from "../services/assignmentOfferService";

export async function listDeliveries(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.json({ success: true, message: "Delivery assignments retrieved successfully.", data: await listAdminDeliveries() });
  } catch (error) { next(error); }
}

export async function initiateDeliveryAssignment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.deliveryId)) throw new RiderError(400, "VALIDATION_ERROR", "Delivery ID is invalid.", ["deliveryId"]);
    const data = await initiateAssignment(req.params.deliveryId);
    res.json({ success: true, message: "Automatic rider assignment processed.", data });
  } catch (error) { next(error); }
}

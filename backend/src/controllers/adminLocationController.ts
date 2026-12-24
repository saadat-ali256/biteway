import type { NextFunction, Request, Response } from "express";
import {
  getAdminLocationMonitoring,
  inspectRestaurantLocationEligibility
} from "../services/adminLocationMonitoringService";

export async function getAdminLocationMonitoringController(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getAdminLocationMonitoring();
    res.json({
      success: true,
      message: "Location monitoring snapshot retrieved.",
      data
    });
  } catch (error) {
    next(error);
  }
}

export async function getAdminLocationEligibilityCheckController(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = String(req.query.restaurantId ?? "");
    const data = await inspectRestaurantLocationEligibility(
      restaurantId,
      req.query.latitude,
      req.query.longitude
    );
    res.json({
      success: true,
      message: "Location eligibility inspection completed.",
      data
    });
  } catch (error) {
    next(error);
  }
}

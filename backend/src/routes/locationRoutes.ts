import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { Restaurant } from "../models/Restaurant";
import { publicSearchLimiter } from "../middleware/rateLimiters";
import { reverseGeocodeCoordinates, searchAddresses } from "../services/geocodingService";
import { resolveRestaurantDeliveryEligibility, validateLatLng, parseOptionalQueryCoordinates } from "../utils/geospatial";

const router = Router();

router.get("/eligibility", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const restaurantId = typeof req.query.restaurantId === "string" ? req.query.restaurantId.trim() : "";
    const branchId = typeof req.query.branchId === "string" && req.query.branchId.trim() ? req.query.branchId.trim() : undefined;
    if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
      res.status(400).json({ success: false, message: "Invalid restaurant ID.", data: null });
      return;
    }
    const point = validateLatLng(
      req.query.latitude ?? req.query.lat,
      req.query.longitude ?? req.query.lng ?? req.query.lon,
      "coordinates"
    );
    const restaurant = await Restaurant.findOne({
      _id: restaurantId,
      status: { $in: ["APPROVED", "ACTIVE"] }
    })
      .select("name address deliveryCoverageKm location branches")
      .lean();
    if (!restaurant) {
      res.status(404).json({ success: false, message: "Restaurant not found.", data: null });
      return;
    }
    const match = resolveRestaurantDeliveryEligibility(restaurant as any, point, branchId);
    res.json({
      success: true,
      message: "Delivery eligibility checked.",
      data: {
        eligible: match.eligible,
        distanceKm: match.distanceKm,
        effectiveRadiusKm: match.effectiveRadiusKm,
        matchedBranchId: match.matchedBranchId,
        matchedBranchName: match.matchedBranchName,
        reason: match.reason ?? null
      }
    });
  } catch (error) {
    next(error);
  }
});

router.get("/search", publicSearchLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const query = typeof req.query.q === "string" ? req.query.q : typeof req.query.query === "string" ? req.query.query : "";
    const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : 6;
    const limit = Number.isFinite(limitRaw) ? limitRaw : 6;
    const bias = parseOptionalQueryCoordinates({
      latitude: req.query.latitude ?? req.query.lat,
      longitude: req.query.longitude ?? req.query.lng ?? req.query.lon
    });
    const data = await searchAddresses(query, limit, bias);
    res.json({ success: true, message: "Address search completed.", data });
  } catch (error) {
    next(error);
  }
});

router.get("/reverse", publicSearchLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const lat = req.query.latitude ?? req.query.lat;
    const lng = req.query.longitude ?? req.query.lng ?? req.query.lon;
    const data = await reverseGeocodeCoordinates(lat, lng);
    res.json({ success: true, message: "Reverse geocoding completed.", data });
  } catch (error) {
    next(error);
  }
});

export default router;

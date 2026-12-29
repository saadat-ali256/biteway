import { Router, type NextFunction, type Request, type Response } from "express";
import mongoose from "mongoose";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { authenticate } from "../middleware/authenticate";
import { requireCsrfToken } from "../middleware/requireCsrfToken";
import { mutationLimiter, publicSearchLimiter } from "../middleware/rateLimiters";
import { reverseGeocodeCoordinates, searchAddresses } from "../services/geocodingService";
import { resolveRestaurantDeliveryEligibility, validateLatLng, parseOptionalQueryCoordinates } from "../utils/geospatial";
import type { AuthenticatedRequest } from "../types/auth";

const router = Router();

function cleanOptionalString(value: unknown, maxLen: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLen) : "";
}

router.get("/customer", publicSearchLimiter, authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as AuthenticatedRequest).authenticatedUserId?.toString();
    if (!userId) {
      res.status(401).json({ success: false, message: "Authentication required.", data: null });
      return;
    }
    const user = await User.findById(userId).select("confirmedLocation").lean();
    res.json({
      success: true,
      message: "Confirmed customer location loaded.",
      data: { confirmedLocation: user?.confirmedLocation ?? null }
    });
  } catch (error) {
    next(error);
  }
});

async function handleSaveCustomerLocation(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = (req as AuthenticatedRequest).authenticatedUserId?.toString();
    if (!userId) {
      res.status(401).json({ success: false, message: "Authentication required.", data: null });
      return;
    }
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
    const point = validateLatLng(body.latitude, body.longitude, "coordinates");
    const sourceRaw = body.source;
    const source = sourceRaw === "gps" || sourceRaw === "search" || sourceRaw === "map_pin" ? sourceRaw : "map_pin";
    const confirmedLocation = {
      latitude: point.latitude,
      longitude: point.longitude,
      displayAddress: cleanOptionalString(body.displayAddress, 300) || `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`,
      streetAddress: cleanOptionalString(body.streetAddress, 240) || `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`,
      houseNumber: cleanOptionalString(body.houseNumber, 80),
      apartment: cleanOptionalString(body.apartment, 80),
      area: cleanOptionalString(body.area, 100),
      city: cleanOptionalString(body.city, 80),
      country: cleanOptionalString(body.country, 80),
      postalCode: cleanOptionalString(body.postalCode, 40),
      deliveryInstructions: cleanOptionalString(body.deliveryInstructions, 300),
      confirmedAt: cleanOptionalString(body.confirmedAt, 64) || new Date().toISOString(),
      source
    };
    await User.updateOne({ _id: userId }, { $set: { confirmedLocation } });
    res.json({
      success: true,
      message: "Confirmed customer location saved.",
      data: { confirmedLocation }
    });
  } catch (error) {
    next(error);
  }
}

router.patch("/customer", mutationLimiter, authenticate, requireCsrfToken, handleSaveCustomerLocation);
router.put("/customer", mutationLimiter, authenticate, requireCsrfToken, handleSaveCustomerLocation);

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

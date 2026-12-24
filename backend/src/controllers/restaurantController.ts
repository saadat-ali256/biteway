import type { Request, Response, NextFunction } from "express";
import { getPublicMarketplaceHighlights, listRestaurants } from "../services/restaurantService";
import { parseOptionalQueryCoordinates } from "../utils/geospatial";
import { parseRestaurantDiscoveryQuery } from "../utils/restaurantQuery";

export async function getRestaurants(req: Request, res: Response, next: NextFunction) {
  try {
    const query = parseRestaurantDiscoveryQuery(req.query);
    const result = await listRestaurants(query);
    res.json({
      success: true,
      message: "Restaurants retrieved successfully.",
      data: result.restaurants,
      pagination: result.pagination
    });
  } catch (error) {
    next(error);
  }
}

export async function getRestaurantHighlights(req: Request, res: Response, next: NextFunction) {
  try {
    const coords = parseOptionalQueryCoordinates({
      latitude: req.query.latitude,
      longitude: req.query.longitude
    });
    const data = await getPublicMarketplaceHighlights(coords);
    res.json({
      success: true,
      message: "Marketplace highlights retrieved successfully.",
      data
    });
  } catch (error) {
    next(error);
  }
}

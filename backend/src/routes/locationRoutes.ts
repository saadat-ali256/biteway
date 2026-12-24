import { Router, type NextFunction, type Request, type Response } from "express";
import { publicSearchLimiter } from "../middleware/rateLimiters";
import { reverseGeocodeCoordinates, searchAddresses } from "../services/geocodingService";
import { parseOptionalQueryCoordinates } from "../utils/geospatial";

const router = Router();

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

import type { NextFunction, Request, Response } from "express";
import { getPublicRestaurant, getPublicRestaurantMenu, readPublicMenuImage, readPublicRestaurantGalleryImage, readPublicRestaurantImage } from "../services/restaurantMenuService";
import { parseOptionalQueryCoordinates } from "../utils/geospatial";
import { readMenuImage } from "../utils/menuImageStorage";
import { readRestaurantDocument } from "../utils/restaurantDocumentStorage";
import { setPublicMediaHeaders } from "../utils/mediaHeaders";

export async function getRestaurantDetails(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const coords = parseOptionalQueryCoordinates({
      latitude: req.query.latitude,
      longitude: req.query.longitude
    });
    const data = await getPublicRestaurant(req.params.restaurantId, coords);
    res.json({ success: true, message: "Restaurant retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function getRestaurantMenu(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const coords = parseOptionalQueryCoordinates({
      latitude: req.query.latitude,
      longitude: req.query.longitude
    });
    const data = await getPublicRestaurantMenu(req.params.restaurantId, coords);
    res.json({ success: true, message: "Restaurant menu retrieved successfully.", data });
  } catch (error) { next(error); }
}

export async function getRestaurantImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const kind = req.params.kind;
    if (kind !== "logo" && kind !== "cover" && kind !== "preview") {
      res.status(404).json({ success: false, message: "Restaurant image was not found." });
      return;
    }
    const reference = await readPublicRestaurantImage(req.params.restaurantId, kind);
    const file = await readRestaurantDocument(reference.storagePath, reference.mimeType, reference.originalName);
    setPublicMediaHeaders(res, { mimeType: file.mimeType, size: file.size, cacheControl: "public, max-age=3600" });
    res.send(file.buffer);
  } catch (error) { next(error); }
}

export async function getMenuImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reference = await readPublicMenuImage(req.params.restaurantId, req.params.imageId);
    const file = await readMenuImage(reference.storagePath, reference.mimeType);
    setPublicMediaHeaders(res, { mimeType: file.mimeType, size: file.size, cacheControl: "public, max-age=31536000, immutable" });
    res.send(file.buffer);
  } catch (error) { next(error); }
}

export async function getRestaurantGalleryImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const reference = await readPublicRestaurantGalleryImage(req.params.restaurantId, req.params.documentId);
    const file = await readRestaurantDocument(reference.storagePath, reference.mimeType, reference.originalName);
    setPublicMediaHeaders(res, { mimeType: file.mimeType, size: file.size, cacheControl: "public, max-age=3600" });
    res.send(file.buffer);
  } catch (error) { next(error); }
}

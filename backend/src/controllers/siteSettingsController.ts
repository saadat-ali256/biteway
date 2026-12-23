import type { NextFunction, Request, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth";
import { AuthError } from "../utils/authErrors";
import { readPublicMarketingMedia } from "../services/marketingSlotService";
import {
  addHomepagePromotion,
  addHomepageCategoryImage,
  addHomepageAdVideo,
  addHeroShowcaseImage,
  getAdminHeroShowcaseSettings,
  getPlatformAnnouncement,
  getPublicHomepageSettings,
  getPublicHeroSettings,
  listAdminHeroShowcaseCatalog,
  readPublicHeroShowcaseImage,
  readPublicHomepageAdVideo,
  readPublicHomepageCategoryImage,
  readPublicHomepagePromotion,
  readPublicHeroImage,
  removeHomepagePromotion,
  removeHomepageAdVideo,
  updateHeroShowcaseConfig,
  updateHomepagePromotion,
  updateHomepageAdVideoEnabled,
  updateHomepageContent,
  updateHomepageHeroImage,
  updatePlatformAnnouncement
} from "../services/siteSettingsService";

export async function getPublicAnnouncement(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getPlatformAnnouncement();
    res.json({ success: true, message: "Announcement retrieved.", data });
  } catch (error) {
    next(error);
  }
}

export async function saveAdminAnnouncement(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const adminId = (req as AuthenticatedRequest).authenticatedUserId?.toString();
    if (!adminId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    const data = await updatePlatformAnnouncement(adminId, req.body);
    res.json({ success: true, message: "Platform announcement updated.", data });
  } catch (error) {
    next(error);
  }
}

export async function getHomepageSettings(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getPublicHomepageSettings();
    res.json({ success: true, message: "Homepage settings retrieved successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function getHeroSettings(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getPublicHeroSettings();
    res.json({ success: true, message: "Homepage hero settings retrieved successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function saveHomepageContent(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateHomepageContent(req.body);
    res.json({ success: true, message: "Homepage content updated successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function getHeroImage(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const image = await readPublicHeroImage();
    res.setHeader("Content-Type", image.mimeType);
    res.setHeader("Content-Length", String(image.size));
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.send(image.buffer);
  } catch (error) {
    next(error);
  }
}

export async function getHomepagePromotionImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const image = await readPublicHomepagePromotion(req.params.slideId);
    res.setHeader("Content-Type", image.mimeType);
    res.setHeader("Content-Length", String(image.size));
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.send(image.buffer);
  } catch (error) {
    next(error);
  }
}

export async function getHomepageCategoryImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const image = await readPublicHomepageCategoryImage(req.params.imageId);
    res.setHeader("Content-Type", image.mimeType);
    res.setHeader("Content-Length", String(image.size));
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.send(image.buffer);
  } catch (error) {
    next(error);
  }
}

export async function getMarketingSlotMedia(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const media = await readPublicMarketingMedia(req.params.slotId);
    res.setHeader("Content-Type", media.mimeType);
    res.setHeader("Content-Length", String(media.size));
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.send(media.buffer);
  } catch (error) {
    next(error);
  }
}

export async function getHomepageAdVideo(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const video = await readPublicHomepageAdVideo(req.params.videoId);
    res.setHeader("Content-Type", video.mimeType);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");

    const range = req.headers.range;
    if (!range) {
      res.setHeader("Content-Length", String(video.size));
      res.send(video.buffer);
      return;
    }

    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || (!match[1] && !match[2])) {
      res.setHeader("Content-Range", `bytes */${video.size}`);
      res.status(416).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : Math.max(video.size - Number(match[2]), 0);
    const end = match[2] ? Math.min(Number(match[2]), video.size - 1) : video.size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= video.size) {
      res.setHeader("Content-Range", `bytes */${video.size}`);
      res.status(416).end();
      return;
    }

    res.status(206);
    res.setHeader("Content-Range", `bytes ${start}-${end}/${video.size}`);
    res.setHeader("Content-Length", String(end - start + 1));
    res.send(video.buffer.subarray(start, end + 1));
  } catch (error) {
    next(error);
  }
}

export async function createHomepagePromotion(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await addHomepagePromotion(req.body);
    res.status(201).json({ success: true, message: "Homepage promotion added successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function createHomepageAdVideo(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await addHomepageAdVideo(req.body);
    res.status(201).json({ success: true, message: "Homepage ad video uploaded successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function updateHomepageAdVideoVisibility(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateHomepageAdVideoEnabled(req.body);
    res.json({ success: true, message: "Homepage ad video visibility updated successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function deleteHomepageAdVideo(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await removeHomepageAdVideo(req.params.videoId);
    res.json({ success: true, message: "Homepage ad video removed successfully.", data: null });
  } catch (error) {
    next(error);
  }
}

export async function createHomepageCategoryImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await addHomepageCategoryImage(req.body);
    res.status(201).json({ success: true, message: "Homepage category image uploaded successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function deleteHomepagePromotion(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await removeHomepagePromotion(req.params.slideId);
    res.json({ success: true, message: "Homepage promotion removed successfully.", data: null });
  } catch (error) {
    next(error);
  }
}

export async function editHomepagePromotion(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateHomepagePromotion(req.params.slideId, req.body);
    res.json({ success: true, message: "Homepage promotion updated successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function updateHeroImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await updateHomepageHeroImage(req.body);
    res.json({ success: true, message: "Homepage hero image updated successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function getHeroShowcaseImage(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const image = await readPublicHeroShowcaseImage(req.params.imageId);
    res.setHeader("Content-Type", image.mimeType);
    res.setHeader("Content-Length", String(image.size));
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.send(image.buffer);
  } catch (error) {
    next(error);
  }
}

export async function getAdminHeroShowcaseController(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await getAdminHeroShowcaseSettings();
    res.json({ success: true, message: "Admin hero showcase retrieved successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function getAdminHeroShowcaseCatalogController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const data = await listAdminHeroShowcaseCatalog(search);
    res.json({ success: true, message: "Hero showcase catalog items retrieved successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function uploadAdminHeroShowcaseImageController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const data = await addHeroShowcaseImage(req.body);
    res.status(201).json({ success: true, message: "Hero showcase image uploaded successfully.", data });
  } catch (error) {
    next(error);
  }
}

export async function saveAdminHeroShowcaseController(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const adminId = (req as AuthenticatedRequest).authenticatedUserId?.toString();
    if (!adminId) throw new AuthError(401, "AUTHENTICATION_REQUIRED", "Authentication is required.");
    const data = await updateHeroShowcaseConfig(adminId, req.body);
    res.json({ success: true, message: "Homepage hero showcase saved successfully.", data });
  } catch (error) {
    next(error);
  }
}

import type { Request, Response } from "express";
import mongoose from "mongoose";
import { isApplicationShuttingDown } from "../services/serverLifecycle";
import { checkPrivateDocumentStorageAvailability } from "../utils/privateDocumentStorage";
import { getPublicPlatformFeatures } from "../services/platformFeatureService";

export function getHealth(_req: Request, res: Response) {
  res.json({ status: "ok", service: "food-delivery-api", time: new Date().toISOString() });
}

export function getLiveness(_req: Request, res: Response) {
  res.json({ status: "ok", service: "food-delivery-api", time: new Date().toISOString() });
}

export async function getReadiness(_req: Request, res: Response) {
  if (isApplicationShuttingDown() || mongoose.connection.readyState !== 1) {
    res.status(503).json({ status: "not_ready", service: "food-delivery-api" });
    return;
  }

  try {
    const database = mongoose.connection.db;
    if (!database) throw new Error("Database is unavailable.");
    await database.admin().ping();
    const storageProvider = await checkPrivateDocumentStorageAvailability();
    res.json({ status: "ready", service: "food-delivery-api", storageProvider });
  } catch {
    res.status(503).json({ status: "not_ready", service: "food-delivery-api" });
  }
}

export async function getAiAndFeatureHealth(_req: Request, res: Response) {
  try {
    const info = await getPublicPlatformFeatures();
    res.json({
      status: "ok",
      service: "food-delivery-api",
      ai: info.ai,
      features: info.features,
      time: new Date().toISOString()
    });
  } catch {
    res.status(503).json({ status: "unavailable", service: "food-delivery-api" });
  }
}

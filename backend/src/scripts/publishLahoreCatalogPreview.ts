import dotenv from "dotenv";
import mongoose from "mongoose";
import sharp from "sharp";
import fs from "node:fs/promises";
import path from "node:path";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";
import { storeMenuImage } from "../utils/menuImageStorage";

dotenv.config();

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "development") throw new Error("Preview publication refused: set NODE_ENV=development.");
  await connectDatabase();
  try {
    const host = mongoose.connection.host.toLowerCase();
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
      throw new Error("Preview publication requires local MongoDB.");
    }

    const restaurants = await Restaurant.find({ importKey: /^lahore-fixed-/ }).lean();
    if (restaurants.length !== 41) throw new Error(`Expected 41 fixed restaurants, found ${restaurants.length}.`);

    for (const restaurant of restaurants) {
      await Restaurant.updateOne(
        { _id: restaurant._id },
        { $set: { catalogPreviewEnabled: true, isAvailable: false, status: "PENDING", approvalStatus: "PENDING" } }
      );
    }

    const restaurantIds = restaurants.map((restaurant) => restaurant._id);
    const drafts = await MenuItem.find({
      restaurantId: { $in: restaurantIds },
      importKey: /^lahore-fixed-.*-suggested-/
    }).select("+image.storagePath").sort({ importKey: 1 }).lean();
    if (drafts.length !== 500) throw new Error(`Expected 500 drafts, found ${drafts.length}.`);

    let generatedImages = 0;
    let reusedImages = 0;
    for (const draft of drafts) {
      if (draft.image?.imageId && draft.image?.storagePath) {
        reusedImages++;
        continue;
      }

      const label = draft.name.length > 28 ? `${draft.name.slice(0, 25)}...` : draft.name;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
        <rect width="800" height="600" rx="32" fill="#f5efe4"/>
        <circle cx="400" cy="260" r="180" fill="#e8a64a"/>
        <circle cx="400" cy="260" r="145" fill="#fff7e8"/>
        <path d="M250 260c30-95 95-130 150-130s120 35 150 130c-30 95-95 130-150 130s-120-35-150-130z" fill="#bf5534"/>
        <circle cx="340" cy="220" r="24" fill="#5f8e48"/>
        <circle cx="430" cy="205" r="18" fill="#d4a72c"/>
        <circle cx="470" cy="300" r="28" fill="#8b3f2f"/>
        <rect x="0" y="470" width="800" height="130" fill="#2e4a42"/>
        <text x="400" y="530" text-anchor="middle" fill="#fff" font-family="Arial, sans-serif" font-size="38" font-weight="700">${escapeXml(label)}</text>
        <text x="400" y="570" text-anchor="middle" fill="#ffd88a" font-family="Arial, sans-serif" font-size="21">AI-SUGGESTED ILLUSTRATION</text>
      </svg>`;
      const png = await sharp(Buffer.from(svg)).png().toBuffer();
      const image = await storeMenuImage({
        fileName: `${draft.importKey ?? draft._id.toString()}.png`,
        mimeType: "image/png",
        base64: png.toString("base64")
      });

      await MenuItem.updateOne(
        { _id: draft._id },
        {
          $set: {
            catalogPreviewEnabled: true,
            isAvailable: false,
            stockQuantity: 0,
            approvalStatus: "PENDING",
            priceApprovalStatus: "PENDING",
            image,
            imageSourceType: "AI_GENERATED",
            imageSourceUrl: "Generated locally as an illustrative AI-style draft",
            imageLicense: "Locally generated illustrative SVG converted to PNG; not an official restaurant photograph.",
            imageAltText: `Illustrative AI-suggested image of ${draft.name}`
          }
        }
      );
      generatedImages++;
    }

    const referenced = new Set(
      (await MenuItem.find({ importKey: /^lahore-fixed-.*-suggested-/ }).select("+image.storagePath").lean())
        .map((draft) => draft.image?.storagePath)
        .filter((storagePath): storagePath is string => Boolean(storagePath))
    );
    const root = path.resolve(process.cwd(), "private", "menu-images");
    const files = await fs.readdir(root).catch(() => [] as string[]);
    let orphanedImagesRemoved = 0;
    for (const fileName of files) {
      if (!referenced.has(fileName)) {
        await fs.unlink(path.join(root, fileName)).catch(() => undefined);
        orphanedImagesRemoved++;
      }
    }

    console.log(JSON.stringify({
      restaurantsPreviewEnabled: restaurants.length,
      productsPreviewEnabled: drafts.length,
      imageFilesGenerated: generatedImages,
      imageFilesReused: reusedImages,
      storedImageCount: generatedImages + reusedImages,
      approvedRestaurantsChanged: 0,
      approvedProductsChanged: 0,
      orphanedImagesRemoved
    }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

main().catch((error: unknown) => {
  console.error("Lahore catalog preview publication failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});

import dotenv from "dotenv";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { Restaurant } from "../models/Restaurant";
import { storeRestaurantDocument } from "../utils/restaurantDocumentStorage";
import type { StoredRestaurantDocument } from "../utils/restaurantDocumentStorage";

dotenv.config();

const STOCK_PHOTOS = [
  {
    key: "restaurant-interior",
    fileUrl: "https://images.pexels.com/photos/12181619/pexels-photo-12181619.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/people-at-restaurant-12181619/",
    description: "Generic restaurant interior"
  },
  {
    key: "cafe-brunch",
    fileUrl: "https://images.pexels.com/photos/7973622/pexels-photo-7973622.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/breakfast-in-a-restaurant-7973622/",
    description: "Generic cafe brunch"
  },
  {
    key: "pizza-table",
    fileUrl: "https://images.pexels.com/photos/5903382/pexels-photo-5903382.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/pizza-and-kettle-on-wooden-table-5903382/",
    description: "Generic pizza stock photo"
  },
  {
    key: "pizza-boxes",
    fileUrl: "https://images.pexels.com/photos/36178132/pexels-photo-36178132/free-photo-of-assorted-pizza-selection-in-cardboard-boxes.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/assorted-pizza-selection-in-cardboard-boxes-36178132/",
    description: "Generic boxed pizza stock photo"
  },
  {
    key: "pizza-slice",
    fileUrl: "https://images.pexels.com/photos/31587831/pexels-photo-31587831/free-photo-of-delicious-pepperoni-pizza-slice-pulled-from-tray.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/delicious-pepperoni-pizza-slice-pulled-from-tray-31587831/",
    description: "Generic pizza slice stock photo"
  },
  {
    key: "burger-board",
    fileUrl: "https://images.pexels.com/photos/33502810/pexels-photo-33502810/free-photo-of-delicious-juicy-cheeseburgers-with-lettuce-and-tomato.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/delicious-juicy-cheeseburgers-with-lettuce-and-tomato-33502810/",
    description: "Generic cheeseburger stock photo"
  },
  {
    key: "burger-fries",
    fileUrl: "https://images.pexels.com/photos/35991523/pexels-photo-35991523/free-photo-of-juicy-cheeseburger-with-crispy-french-fries.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/juicy-cheeseburger-with-crispy-french-fries-35991523/",
    description: "Generic burger and fries stock photo"
  },
  {
    key: "fine-dining",
    fileUrl: "https://images.pexels.com/photos/37322902/pexels-photo-37322902/free-photo-of-elegant-fine-dining-with-gourmet-dishes.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/elegant-fine-dining-with-gourmet-dishes-37322902/",
    description: "Generic fine-dining stock photo"
  },
  {
    key: "dessert",
    fileUrl: "https://images.pexels.com/photos/18784859/pexels-photo-18784859/free-photo-of-chocolates-and-strawberries-on-plate.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/chocolates-and-strawberries-on-plate-18784859/",
    description: "Generic dessert stock photo"
  }
] as const;

const PEXELS_LICENSE = "Pexels License: https://www.pexels.com/license/";

function choosePhoto(cuisineCategory: string | null | undefined, index: number) {
  const cuisine = (cuisineCategory ?? "").toLowerCase();
  if (cuisine.includes("pizza")) {
    const photos = STOCK_PHOTOS.filter((photo) => photo.key.startsWith("pizza-"));
    return photos[index % photos.length];
  }
  if (cuisine.includes("burger")) {
    const photos = STOCK_PHOTOS.filter((photo) => photo.key.startsWith("burger-"));
    return photos[index % photos.length];
  }
  if (cuisine.includes("dessert") || cuisine.includes("cake") || cuisine.includes("bakery")) {
    return STOCK_PHOTOS.find((photo) => photo.key === "dessert")!;
  }
  if (cuisine.includes("fine dining")) {
    return STOCK_PHOTOS.find((photo) => photo.key === "fine-dining")!;
  }
  if (cuisine.includes("cafe") || cuisine.includes("coffee") || cuisine.includes("beverage")) {
    return STOCK_PHOTOS.find((photo) => photo.key === "cafe-brunch")!;
  }
  return STOCK_PHOTOS.find((photo) => photo.key === "restaurant-interior")!;
}

async function downloadAndStore(photo: typeof STOCK_PHOTOS[number]): Promise<StoredRestaurantDocument> {
  const response = await fetch(photo.fileUrl, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Pexels download failed for ${photo.key}: HTTP ${response.status}.`);
  const mimeType = response.headers.get("content-type")?.split(";")[0].trim();
  if (mimeType !== "image/jpeg") throw new Error(`Pexels returned an unexpected content type for ${photo.key}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > 10 * 1024 * 1024) throw new Error(`Pexels image size is invalid for ${photo.key}.`);
  return storeRestaurantDocument("COVER", {
    fileName: `pexels-${photo.key}.jpg`,
    mimeType,
    base64: bytes.toString("base64")
  });
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "development") throw new Error("Stock image import refused: set NODE_ENV=development.");
  await connectDatabase();
  try {
    const host = mongoose.connection.host.toLowerCase();
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
      throw new Error("Stock image import requires local MongoDB.");
    }

    const restaurants = await Restaurant.find({ importKey: /^lahore-fixed-/ })
      .select("_id name cuisineCategory status catalogPreviewEnabled catalogPreviewImage.documentId catalogPreviewImage.storagePath catalogPreviewImage.originalName catalogPreviewImage.mimeType catalogPreviewImage.size catalogPreviewImage.uploadedAt catalogPreviewImageSourceUrl")
      .sort({ importKey: 1 })
      .lean();
    if (restaurants.length !== 41) throw new Error(`Expected exactly 41 fixed Lahore branches, found ${restaurants.length}.`);
    if (restaurants.some((restaurant) => restaurant.status !== "PENDING" || restaurant.catalogPreviewEnabled !== true)) {
      throw new Error("All fixed branches must remain pending and preview-enabled before images are assigned.");
    }

    const imageBySource = new Map<string, StoredRestaurantDocument>();
    let imagesStored = 0;
    for (const photo of STOCK_PHOTOS) {
      const existing = restaurants.find((restaurant) =>
        restaurant.catalogPreviewImageSourceUrl === photo.sourceUrl &&
        restaurant.catalogPreviewImage?.documentId &&
        restaurant.catalogPreviewImage?.storagePath
      )?.catalogPreviewImage;
      if (existing) {
        imageBySource.set(photo.sourceUrl, existing as StoredRestaurantDocument);
      } else {
        imageBySource.set(photo.sourceUrl, await downloadAndStore(photo));
        imagesStored++;
      }
    }

    let assigned = 0;
    let reusedAssignments = 0;
    for (let index = 0; index < restaurants.length; index++) {
      const restaurant = restaurants[index];
      const photo = choosePhoto(restaurant.cuisineCategory, index);
      const image = imageBySource.get(photo.sourceUrl);
      if (!image) throw new Error(`Stored image was not found for ${photo.key}.`);
      if (restaurant.catalogPreviewImageSourceUrl === photo.sourceUrl) reusedAssignments++;
      const result = await Restaurant.updateOne(
        {
          _id: restaurant._id,
          importKey: /^lahore-fixed-/,
          status: "PENDING",
          catalogPreviewEnabled: true
        },
        {
          $set: {
            catalogPreviewImage: image,
            catalogPreviewImageSourceType: "LICENSED_STOCK",
            catalogPreviewImageSourceUrl: photo.sourceUrl,
            catalogPreviewImageLicense: PEXELS_LICENSE,
            catalogPreviewImageAltText: `${photo.description}; generic stock, not this restaurant branch`
          }
        }
      );
      if (result.matchedCount !== 1) throw new Error(`Branch changed during image assignment: ${restaurant.name}.`);
      assigned++;
    }

    console.log(JSON.stringify({
      restaurantRecords: restaurants.length,
      stockPhotoAssetsDownloaded: imagesStored,
      previewImagesAssigned: assigned,
      existingAssignmentsReused: reusedAssignments,
      sourceType: "LICENSED_STOCK",
      license: "Pexels License",
      productPhotoChanges: 0,
      restaurantApprovalChanges: 0,
      orderingAvailabilityChanges: 0
    }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

main().catch((error: unknown) => {
  console.error("Lahore stock restaurant image import failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});

import dotenv from "dotenv";
import mongoose from "mongoose";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { MenuItem } from "../models/MenuItem";
import { Restaurant } from "../models/Restaurant";
import { storeMenuImage } from "../utils/menuImageStorage";

dotenv.config();

const PEXELS_LICENSE = "Pexels License: https://www.pexels.com/license/";

const PRODUCT_PHOTOS = {
  "Chicken Karahi": {
    fileUrl: "https://images.pexels.com/photos/39378356/pexels-photo-39378356/free-photo-of-spicy-chicken-curry-in-traditional-karahi.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/spicy-chicken-curry-in-traditional-karahi-39378356/"
  },
  "Chicken Tikka Boti": {
    fileUrl: "https://images.pexels.com/photos/6522616/pexels-photo-6522616.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/chicken-tikka-on-a-silverware-6522616/"
  },
  "Chicken Biryani": {
    fileUrl: "https://images.pexels.com/photos/4224304/pexels-photo-4224304.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/chicken-biryani-on-black-plate-4224304/"
  },
  "Chicken Burger": {
    fileUrl: "https://images.pexels.com/photos/9207184/pexels-photo-9207184.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/people-holding-chicken-burgers-9207184/"
  },
  "Loaded Fries": {
    fileUrl: "https://images.pexels.com/photos/27758758/pexels-photo-27758758/free-photo-of-a-box-of-fries-with-sauce-on-top.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/a-box-of-fries-with-sauce-on-top-27758758/"
  },
  "Margherita Pizza": {
    fileUrl: "https://images.pexels.com/photos/31596394/pexels-photo-31596394/free-photo-of-delicious-margherita-pizza-with-fresh-toppings.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/delicious-margherita-pizza-with-fresh-toppings-31596394/"
  },
  "Chocolate Brownie": {
    fileUrl: "https://images.pexels.com/photos/33312981/pexels-photo-33312981/free-photo-of-delicious-chocolate-brownie-dessert-with-toppings.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/delicious-chocolate-brownie-dessert-with-toppings-33312981/"
  },
  "Fresh Lime Soda": {
    fileUrl: "https://images.pexels.com/photos/36268523/pexels-photo-36268523/free-photo-of-refreshing-lime-and-mint-sparkling-drink.jpeg?auto=compress&w=900",
    sourceUrl: "https://www.pexels.com/photo/refreshing-lime-and-mint-sparkling-drink-36268523/"
  }
} as const;

type ProductNameWithPhoto = keyof typeof PRODUCT_PHOTOS;
type StoredMenuImage = Awaited<ReturnType<typeof storeMenuImage>>;

async function downloadAndStore(name: ProductNameWithPhoto): Promise<StoredMenuImage> {
  const photo = PRODUCT_PHOTOS[name];
  const response = await fetch(photo.fileUrl, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Pexels download failed for ${name}: HTTP ${response.status}.`);
  const mimeType = response.headers.get("content-type")?.split(";")[0].trim();
  if (mimeType !== "image/jpeg") throw new Error(`Pexels returned an unexpected content type for ${name}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024) throw new Error(`Pexels image size is invalid for ${name}.`);
  return storeMenuImage({
    fileName: `pexels-${name.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}.jpg`,
    mimeType,
    base64: bytes.toString("base64")
  });
}

async function removeOldImage(storagePath: string): Promise<boolean> {
  if (!/^[a-f0-9]{32}\.(?:png|jpe?g|webp)$/i.test(storagePath)) {
    throw new Error("Refusing to remove an unexpected menu image path.");
  }
  const root = path.resolve(process.cwd(), "private", "menu-images");
  const resolved = path.resolve(root, storagePath);
  if (!resolved.startsWith(`${root}${path.sep}`)) throw new Error("Menu image path escaped its storage directory.");
  if (await MenuItem.countDocuments({ "image.storagePath": storagePath }) !== 0) return false;
  try {
    await unlink(resolved);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "development") throw new Error("Product image import refused: set NODE_ENV=development.");
  await connectDatabase();
  try {
    const host = mongoose.connection.host.toLowerCase();
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
      throw new Error("Product image import requires local MongoDB.");
    }

    const restaurants = await Restaurant.find({
      importKey: /^lahore-fixed-/,
      status: "PENDING",
      catalogPreviewEnabled: true
    }).select("_id").lean();
    if (restaurants.length !== 41) throw new Error(`Expected 41 pending preview branches, found ${restaurants.length}.`);

    const drafts = await MenuItem.find({
      restaurantId: { $in: restaurants.map((restaurant) => restaurant._id) },
      importKey: /^lahore-fixed-.*-suggested-/,
      isSuggested: true,
      catalogPreviewEnabled: true,
      approvalStatus: "PENDING",
      isAvailable: false
    }).select("+image.storagePath").sort({ importKey: 1 }).lean();
    if (drafts.length !== 500) throw new Error(`Expected 500 pending suggested products, found ${drafts.length}.`);

    const storedBySource = new Map<string, StoredMenuImage>();
    let imagesStored = 0;
    for (const [name, photo] of Object.entries(PRODUCT_PHOTOS) as Array<[ProductNameWithPhoto, typeof PRODUCT_PHOTOS[ProductNameWithPhoto]]>) {
      const existing = drafts.find((draft) =>
        draft.name === name &&
        draft.imageSourceType === "LICENSED" &&
        draft.imageSourceUrl === photo.sourceUrl &&
        draft.image?.imageId &&
        draft.image?.storagePath
      )?.image;
      if (existing) {
        storedBySource.set(photo.sourceUrl, existing);
      } else {
        storedBySource.set(photo.sourceUrl, await downloadAndStore(name));
        imagesStored++;
      }
    }

    const oldImagePaths = new Set<string>();
    let productsWithLicensedPhotos = 0;
    let productsWithoutExactPhoto = 0;
    for (const draft of drafts) {
      const productName = draft.name as ProductNameWithPhoto;
      const photo = Object.prototype.hasOwnProperty.call(PRODUCT_PHOTOS, productName)
        ? PRODUCT_PHOTOS[productName]
        : undefined;
      const previousStoragePath = draft.image?.storagePath;
      const update = photo
        ? {
          $set: {
            image: storedBySource.get(photo.sourceUrl),
            imageSourceType: "LICENSED" as const,
            imageSourceUrl: photo.sourceUrl,
            imageLicense: PEXELS_LICENSE,
            imageAltText: `Licensed stock photo illustrating ${draft.name}; generic reference only, not this restaurant's prepared product.`
          }
        }
        : {
          $set: {
            imageSourceType: "UNAVAILABLE" as const,
            imageSourceUrl: "",
            imageLicense: "No exact-dish reusable photo found; no image is shown.",
            imageAltText: "Authentic product photo unavailable."
          },
          $unset: { image: "" }
        };
      const result = await MenuItem.updateOne(
        {
          _id: draft._id,
          importKey: /^lahore-fixed-.*-suggested-/,
          isSuggested: true,
          approvalStatus: "PENDING",
          isAvailable: false
        },
        update
      );
      if (result.matchedCount !== 1) throw new Error(`Product changed during image assignment: ${draft.name}.`);

      const nextStoragePath = photo ? storedBySource.get(photo.sourceUrl)?.storagePath : undefined;
      if (previousStoragePath && previousStoragePath !== nextStoragePath) oldImagePaths.add(previousStoragePath);
      if (photo) productsWithLicensedPhotos++;
      else productsWithoutExactPhoto++;
    }

    let oldImagesRemoved = 0;
    for (const storagePath of oldImagePaths) {
      if (await removeOldImage(storagePath)) oldImagesRemoved++;
    }

    console.log(JSON.stringify({
      restaurantBranches: restaurants.length,
      suggestedProducts: drafts.length,
      exactDishStockPhotoTypes: Object.keys(PRODUCT_PHOTOS).length,
      productsWithLicensedStockPhotos: productsWithLicensedPhotos,
      productsWithoutVerifiedExactDishPhotos: productsWithoutExactPhoto,
      uniqueStockPhotoFilesDownloaded: imagesStored,
      previousGeneratedIllustrationFilesRemoved: oldImagesRemoved,
      verifiedRestaurantMenuClaims: 0,
      productApprovalsChanged: 0,
      orderAvailabilityChanged: 0
    }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

main().catch((error: unknown) => {
  console.error("Lahore suggested product image import failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});

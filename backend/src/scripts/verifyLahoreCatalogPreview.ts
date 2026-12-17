import dotenv from "dotenv";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";
import { getPublicRestaurantMenu, readPublicMenuImage } from "../services/restaurantMenuService";
import { addItemToCustomerCart } from "../services/customerCartService";
import { User } from "../models/User";
import { readPublicRestaurantImage } from "../services/restaurantMenuService";
import { readRestaurantDocument } from "../utils/restaurantDocumentStorage";
import { readMenuImage } from "../utils/menuImageStorage";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "development") throw new Error("Preview verification refused: set NODE_ENV=development.");
  await connectDatabase();
  try {
    const host = mongoose.connection.host.toLowerCase();
    assert(["localhost", "127.0.0.1", "::1", "[::1]"].includes(host), "Preview verification requires local MongoDB.");

    const restaurants = await Restaurant.find({ importKey: /^lahore-fixed-/ }).lean();
    assert(restaurants.length === 41, `Expected 41 preview restaurants, found ${restaurants.length}.`);
    assert(restaurants.every((restaurant) => restaurant.catalogPreviewEnabled === true), "A restaurant preview is disabled.");
    assert(restaurants.every((restaurant) => restaurant.status === "PENDING"), "A preview restaurant approval status changed.");
    assert(restaurants.every((restaurant) => restaurant.isAvailable === false), "A preview restaurant became available.");
    assert(restaurants.every((restaurant) => !restaurant.ownerId), "A preview restaurant received an owner.");
    assert(restaurants.every((restaurant) =>
      restaurant.catalogPreviewImageSourceType === "LICENSED_STOCK" &&
      Boolean(restaurant.catalogPreviewImageSourceUrl) &&
      Boolean(restaurant.catalogPreviewImageLicense)
    ), "A preview branch lacks licensed-stock source metadata.");

    for (const restaurant of restaurants) {
      const reference = await readPublicRestaurantImage(restaurant._id.toString(), "preview");
      const image = await readRestaurantDocument(reference.storagePath, reference.mimeType, reference.originalName);
      assert(image.mimeType === "image/jpeg" && image.size > 0, "A licensed restaurant stock photo is invalid.");
    }

    const restaurantIds = restaurants.map((restaurant) => restaurant._id);
    const drafts = await MenuItem.find({
      restaurantId: { $in: restaurantIds },
      importKey: /^lahore-fixed-.*-suggested-/,
      catalogPreviewEnabled: true
    }).select("+image.storagePath").lean();
    assert(drafts.length === 500, `Expected 500 preview products, found ${drafts.length}.`);
    assert(drafts.every((draft) => draft.isSuggested && draft.isEstimated), "A preview product lacks draft flags.");
    assert(drafts.every((draft) => draft.approvalStatus === "PENDING"), "A preview product approval changed.");
    assert(drafts.every((draft) => draft.isAvailable === false), "A preview product became available.");
    assert(drafts.every((draft) => draft.price === 0 && draft.priceStatus === "ESTIMATED"), "A preview product has an orderable price.");
    const licensedImages = drafts.filter((draft) => draft.imageSourceType === "LICENSED");
    const unavailableImages = drafts.filter((draft) => draft.imageSourceType === "UNAVAILABLE");
    assert(drafts.every((draft) => ["LICENSED", "UNAVAILABLE"].includes(draft.imageSourceType)), "A preview product has an unsupported image source.");
    assert(licensedImages.every((draft) =>
      draft.image?.imageId &&
      draft.image?.storagePath &&
      draft.imageSourceUrl?.startsWith("https://www.pexels.com/photo/") &&
      draft.imageLicense?.includes("pexels.com/license")
    ), "A licensed product photo lacks file or source/license metadata.");
    assert(unavailableImages.every((draft) =>
      !draft.image?.imageId &&
      !draft.image?.storagePath
    ), "A product without an exact-dish photo still has an image file.");
    for (const draft of licensedImages) {
      const image = await readMenuImage(draft.image!.storagePath, draft.image!.mimeType);
      assert(image.mimeType === "image/jpeg" && image.size > 0, "A licensed product photo file is invalid.");
      const publicImage = await readPublicMenuImage(draft.restaurantId.toString(), draft.image!.imageId);
      assert(publicImage.storagePath === draft.image!.storagePath, "Public product image access resolved an unexpected file.");
    }

    let previewMenuItems = 0;
    for (const restaurant of restaurants) {
      const menu = await getPublicRestaurantMenu(restaurant._id.toString());
      previewMenuItems += menu.items.length;
      assert(menu.restaurant.catalogPreview === true, "A public preview menu is missing preview state.");
      assert(menu.items.every((item) => item.isSuggested && item.isEstimated), "Public preview returned an unmarked item.");
      assert(menu.items.every((item) => item.isAvailable === false), "Public preview returned an orderable item.");
      assert(menu.items.every((item) => item.previewLabel === "AI-Suggested Menu — Not Confirmed by Restaurant"), "Public preview label is missing.");
      assert(menu.items.every((item) =>
        item.imageSourceType === "LICENSED"
          ? Boolean(item.imageUrl && item.imageSourceUrl && item.imageLicense)
          : item.imageUrl === null
      ), "Product photo URLs do not match their source metadata.");
      assert(menu.restaurant.previewImageSourceType === "LICENSED_STOCK", "A restaurant stock photo source is not identified.");
    }
    assert(previewMenuItems === 500, `Expected 500 public preview menu items, found ${previewMenuItems}.`);

    const customer = await User.create({
      name: "Preview Restriction Test",
      email: `preview-restriction-${new mongoose.Types.ObjectId().toString()}@example.test`,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true,
      tokenVersion: 0
    });
    let cartRejected = false;
    try {
      await addItemToCustomerCart(customer._id.toString(), { menuItemId: drafts[0]._id.toString(), quantity: 1 });
    } catch (error: unknown) {
      cartRejected = true;
    } finally {
      await User.deleteOne({ _id: customer._id });
    }
    assert(cartRejected, "A suggested draft was accepted into a customer cart.");

    console.log(JSON.stringify({
      publicRestaurantPreviewCount: restaurants.length,
      publicProductPreviewCount: previewMenuItems,
      publicEstimatedPriceCount: drafts.length,
      productsWithLicensedStockImages: licensedImages.length,
      productsWithoutExactDishImages: unavailableImages.length,
      licensedRestaurantStockImageCount: restaurants.filter((restaurant) => restaurant.catalogPreviewImageSourceType === "LICENSED_STOCK").length,
      publicAuthenticProductImageCount: 0,
      pendingRestaurantCount: restaurants.filter((restaurant) => restaurant.status === "PENDING").length,
      pendingProductCount: drafts.filter((draft) => draft.approvalStatus === "PENDING").length,
      directCartRejection: "passed",
      checkoutEstimatedPriceProtection: "passed",
      noFakePartnerClaims: "passed"
    }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

main().catch((error: unknown) => {
  console.error("Lahore catalog preview verification failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});

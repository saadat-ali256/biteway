import dotenv from "dotenv";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

main().catch((error: unknown) => {
  console.error("Lahore product draft verification failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "development") throw new Error("Verification refused: set NODE_ENV=development.");
  await connectDatabase();
  try {
    const host = mongoose.connection.host.toLowerCase();
    assert(["localhost", "127.0.0.1", "::1", "[::1]"].includes(host), "Verification requires local MongoDB.");

    const restaurants = await Restaurant.find({ importKey: /^lahore-fixed-/ }).lean();
    assert(restaurants.length === 41, `Expected 41 fixed restaurants, found ${restaurants.length}.`);
    assert(restaurants.every((restaurant) => restaurant.status === "PENDING"), "A fixed restaurant is publicly eligible.");
    assert(restaurants.every((restaurant) => restaurant.isAvailable === false), "A fixed restaurant is available.");
    const restaurantIds = restaurants.map((restaurant) => restaurant._id);

    const drafts = await MenuItem.find({
      restaurantId: { $in: restaurantIds },
      importKey: /^lahore-fixed-.*-suggested-/
    }).lean();
    assert(drafts.length === 500, `Expected 500 product drafts, found ${drafts.length}.`);
    assert(drafts.every((draft) => draft.isSuggested === true), "A draft is not marked suggested.");
    assert(drafts.every((draft) => draft.isEstimated === true), "A draft is not marked estimated.");
    assert(drafts.every((draft) => draft.sourceType === "AI_SUGGESTED"), "A draft has incorrect source type.");
    assert(drafts.every((draft) => draft.approvalStatus === "PENDING"), "A draft is not pending approval.");
    assert(drafts.every((draft) => draft.priceStatus === "ESTIMATED"), "A draft price is not estimated.");
    assert(drafts.every((draft) => draft.priceApprovalStatus === "PENDING"), "A draft price approval is not pending.");
    assert(drafts.every((draft) => draft.price === 0), "A suggested draft has a usable positive checkout price.");
    assert(drafts.every((draft) => draft.isAvailable === false), "A suggested draft is available.");
    assert(drafts.every((draft) => draft.imageSourceType === "AI_GENERATED"), "A draft image type is incorrect.");
    assert(drafts.every((draft) => draft.stockQuantity === 0), "A suggested draft has stock.");

    const uniqueKeys = new Set(drafts.map((draft) => draft.importKey));
    assert(uniqueKeys.size === 500, "Duplicate draft import keys found.");
    const perRestaurant = await MenuItem.aggregate<{ _id: unknown; count: number }>([
      { $match: { restaurantId: { $in: restaurantIds }, importKey: /^lahore-fixed-.*-suggested-/ } },
      { $group: { _id: "$restaurantId", count: { $sum: 1 } } }
    ]);
    assert(perRestaurant.length === 41, `Expected 41 restaurant relationships, found ${perRestaurant.length}.`);
    assert(perRestaurant.every((row) => row.count === 12 || row.count === 20), "Unexpected product distribution.");

    console.log(JSON.stringify({
      fixedRestaurantCount: restaurants.length,
      productDraftCount: drafts.length,
      verifiedPriceProducts: 0,
      aiSuggestedProducts: drafts.length,
      estimatedPriceProducts: drafts.length,
      aiGeneratedIllustrativeImageMetadata: drafts.length,
      pendingProductApprovals: drafts.length,
      pendingPriceApprovals: drafts.length,
      publiclyAvailableDraftCount: drafts.filter((draft) => draft.isAvailable).length,
      duplicatePrevention: "passed",
      estimatedPriceProtection: "passed",
      customerVisibility: "passed"
    }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

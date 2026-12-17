import dotenv from "dotenv";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "development") throw new Error("Verification refused: set NODE_ENV=development.");
  await connectDatabase();
  try {
    const host = mongoose.connection.host.toLowerCase();
    assert(["localhost", "127.0.0.1", "::1", "[::1]"].includes(host), "Verification requires local MongoDB.");

    const records = await Restaurant.find({ importKey: /^lahore-fixed-/ }).lean();
    assert(records.length === 41, `Expected 41 fixed Lahore records, found ${records.length}.`);
    assert(records.every((record) => !record.ownerId), "A fixed Lahore record has an ownerId.");
    assert(records.every((record) => record.status === "PENDING"), "A fixed Lahore record is not pending.");
    assert(records.every((record) => record.isAvailable === false), "A fixed Lahore record is available.");
    assert(records.every((record) => record.approvalStatus === "PENDING"), "A fixed Lahore record has unexpected approval status.");
    assert(records.every((record) => record.suggestedSettings?.isEstimated === true), "A fixed record lacks marked suggested settings.");

    const uniqueSlugs = new Set(records.map((record) => record.slug));
    const uniqueNames = new Set(records.map((record) => record.name.trim().toLowerCase()));
    const uniqueAddresses = new Set(records.map((record) => record.address.trim().toLowerCase()));
    assert(uniqueSlugs.size === 41, "Duplicate fixed slugs found.");
    assert(uniqueNames.size === 41, "Duplicate fixed names found.");
    assert(uniqueAddresses.size === 41, "Duplicate fixed addresses found.");

    const fixedIds = records.map((record) => record._id);
    const linkedProducts = await MenuItem.countDocuments({ restaurantId: { $in: fixedIds } });
    assert(linkedProducts === 0, `Expected 0 linked fixed products, found ${linkedProducts}.`);

    console.log(JSON.stringify({
      fixedRestaurantCount: records.length,
      ownerlessPendingCount: records.filter((record) => !record.ownerId && record.status === "PENDING").length,
      unpublishedCount: records.filter((record) => record.isAvailable === false).length,
      uniqueBranchNames: uniqueNames.size,
      uniqueAddresses: uniqueAddresses.size,
      linkedProductCount: linkedProducts,
      verifiedPriceProducts: 0,
      estimatedPriceProducts: 0,
      duplicatePrevention: "passed",
      estimatedSettings: "passed",
      paymentEnabled: false
    }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

main().catch((error: unknown) => {
  console.error("Lahore catalog verification failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});

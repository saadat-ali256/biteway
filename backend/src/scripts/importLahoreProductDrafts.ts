import dotenv from "dotenv";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";

dotenv.config();

const dishTemplates = [
  ["Chicken Karahi", "Main Course", "Karahi", 145000],
  ["Chicken Handi", "Main Course", "Handi", 135000],
  ["Mutton Seekh Kebab", "BBQ", "BBQ", 155000],
  ["Chicken Tikka Boti", "BBQ", "BBQ", 125000],
  ["Chicken Biryani", "Rice", "Biryani", 75000],
  ["Beef Pulao", "Rice", "Pulao", 85000],
  ["Chicken Burger", "Burgers", "Burger", 65000],
  ["Beef Smash Burger", "Burgers", "Burger", 85000],
  ["Chicken Fajita Pizza", "Pizza", "Pizza", 145000],
  ["Cheese Lover Pizza", "Pizza", "Pizza", 155000],
  ["Vegetable Chow Mein", "Chinese", "Chinese", 95000],
  ["Chicken Chili Dry", "Chinese", "Chinese", 125000],
  ["Club Sandwich", "Sandwiches", "Sandwich", 70000],
  ["Loaded Fries", "Sides", "Fries", 55000],
  ["Chicken Alfredo Pasta", "Pasta", "Pasta", 110000],
  ["Margherita Pizza", "Pizza", "Pizza", 120000],
  ["Chocolate Brownie", "Desserts", "Dessert", 45000],
  ["Fresh Lime Soda", "Beverages", "Drink", 30000],
  ["Mint Margarita", "Beverages", "Drink", 35000],
  ["Chicken Shawarma", "Wraps", "Shawarma", 55000]
] as const;

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "development") throw new Error("Product draft import refused: set NODE_ENV=development.");
  await connectDatabase();
  try {
    const host = mongoose.connection.host.toLowerCase();
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
      throw new Error("Product draft import requires local MongoDB.");
    }

    const restaurants = await Restaurant.find({ importKey: /^lahore-fixed-/ })
      .select("_id name importKey cuisineCategory sourceUrl")
      .sort({ importKey: 1 })
      .lean();
    if (restaurants.length !== 41) throw new Error(`Expected 41 fixed branches, found ${restaurants.length}.`);

    let created = 0;
    let updated = 0;
    let skipped = 0;
    for (const restaurant of restaurants) {
      for (let index = 0; index < 12; index++) {
        const template = dishTemplates[(Number(restaurant.importKey?.slice(-2) ?? "1") - 1 + index) % dishTemplates.length];
        const [name, category, cuisineTag, estimatedPriceCents] = template;
        const importKey = `${restaurant.importKey}-suggested-${String(index + 1).padStart(2, "0")}`;
        const existing = await MenuItem.findOne({
          $or: [{ importKey }, { restaurantId: restaurant._id, name }]
        });
        if (existing) {
          skipped++;
          continue;
        }

        await MenuItem.create({
          restaurantId: restaurant._id,
          importKey,
          name,
          description: "AI-suggested Lahore-market draft. This is not a confirmed restaurant menu offering.",
          category,
          cuisineTags: [cuisineTag],
          ingredients: [],
          allergens: [],
          dietaryTags: [],
          spiceLevel: "NONE",
          isSuggested: true,
          isEstimated: true,
          sourceType: "AI_SUGGESTED",
          approvalStatus: "PENDING",
          sourceUrl: restaurant.sourceUrl ?? undefined,
          verificationDate: new Date(),
          verificationStatus: "UNVERIFIED",
          priceStatus: "ESTIMATED",
          estimatedPriceCents,
          price: 0,
          priceSource: "Suggested Lahore-market category estimate; no reliable restaurant menu price was confirmed.",
          priceApprovalStatus: "PENDING",
          isAvailable: false,
          stockQuantity: 0,
          lowStockThreshold: 0,
          imageSourceUrl: undefined,
          imageSourceType: "AI_GENERATED",
          imageLicense: "Illustrative AI-generated draft; replace with an authentic or licensed image before approval.",
          imageAltText: `Illustrative draft image of ${name}`
        });
        created++;
      }
      if (restaurant.importKey === "lahore-fixed-41") {
        for (let index = 12; index < 20; index++) {
          const [name, category, cuisineTag, estimatedPriceCents] = dishTemplates[index];
          const importKey = `${restaurant.importKey}-suggested-${String(index + 1).padStart(2, "0")}`;
          if (await MenuItem.exists({ $or: [{ importKey }, { restaurantId: restaurant._id, name }] })) {
            skipped++;
            continue;
          }
          await MenuItem.create({
            restaurantId: restaurant._id,
            importKey,
            name,
            description: "AI-suggested Lahore-market draft. This is not a confirmed restaurant menu offering.",
            category,
            cuisineTags: [cuisineTag],
            isSuggested: true,
            isEstimated: true,
            sourceType: "AI_SUGGESTED",
            approvalStatus: "PENDING",
            sourceUrl: restaurant.sourceUrl ?? undefined,
            verificationStatus: "UNVERIFIED",
            priceStatus: "ESTIMATED",
            estimatedPriceCents,
            price: 0,
            priceSource: "Suggested Lahore-market category estimate; no reliable restaurant menu price was confirmed.",
            priceApprovalStatus: "PENDING",
            isAvailable: false,
            stockQuantity: 0,
            lowStockThreshold: 0,
            imageSourceType: "AI_GENERATED",
            imageLicense: "Illustrative AI-generated draft; replace with an authentic or licensed image before approval.",
            imageAltText: `Illustrative draft image of ${name}`
          });
          created++;
        }
      }
    }

    console.log(JSON.stringify({ mode: "import", restaurants: 41, created, updated, skipped }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

main().catch((error: unknown) => {
  console.error("Lahore product draft import failed:", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});

import dotenv from "dotenv";
import mongoose, { Types } from "mongoose";
import { connectDatabase, disconnectDatabase } from "../config/database";
import { MenuItem } from "../models/MenuItem";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { dollarsToCents } from "../utils/money";

dotenv.config();

const seedOwner = {
  _id: new Types.ObjectId("651000000000000000000001"),
  name: "BiteWay Development Seed Owner",
  email: "development-seed-owner@biteway.local",
  role: "RESTAURANT_OWNER" as const,
  status: "ACTIVE" as const
};

const restaurantSeeds = [
  {
    _id: new Types.ObjectId("651000000000000000000011"),
    name: "Cedar & Spice",
    description: "Slow-cooked comfort food with bright, fresh spices.",
    address: "120 Market Street, Portland, OR",
    status: "ACTIVE" as const,
    commissionRate: 5
  },
  {
    _id: new Types.ObjectId("651000000000000000000012"),
    name: "Little Napoli",
    description: "Hand-stretched pizza baked to order.",
    address: "48 River Avenue, Portland, OR",
    status: "ACTIVE" as const,
    commissionRate: 5
  },
  {
    _id: new Types.ObjectId("651000000000000000000013"),
    name: "Green Fork Kitchen",
    description: "Seasonal bowls and crisp, locally inspired salads.",
    address: "305 Oak Street, Portland, OR",
    status: "ACTIVE" as const,
    commissionRate: 5
  }
].map((restaurant) => ({ ...restaurant, ownerId: seedOwner._id }));

const menuItemSeeds = [
  { _id: "651000000000000000000101", restaurant: 0, name: "Smoky Chickpea Curry", category: "Curries", description: "Chickpeas simmered with tomato, ginger, and toasted spices.", priceDollars: 13.5 },
  { _id: "651000000000000000000102", restaurant: 0, name: "Crispy Cauliflower Wrap", category: "Wraps", description: "Spiced cauliflower, herbs, and lemon yogurt in a warm wrap.", priceDollars: 12.25 },
  { _id: "651000000000000000000103", restaurant: 1, name: "Margherita Pizza", category: "Pizza", description: "Tomato, mozzarella, basil, and olive oil.", priceDollars: 15.75 },
  { _id: "651000000000000000000104", restaurant: 1, name: "Roasted Mushroom Pizza", category: "Pizza", description: "Roasted mushrooms, mozzarella, and thyme.", priceDollars: 16.5 },
  { _id: "651000000000000000000105", restaurant: 2, name: "Harvest Grain Bowl", category: "Bowls", description: "Farro, roasted vegetables, greens, and tahini dressing.", priceDollars: 14.25 },
  { _id: "651000000000000000000106", restaurant: 2, name: "Citrus Garden Salad", category: "Salads", description: "Crisp greens, seasonal citrus, seeds, and herb vinaigrette.", priceDollars: 11.95 }
].map((item) => ({
  _id: new Types.ObjectId(item._id),
  restaurantId: restaurantSeeds[item.restaurant]._id,
  name: item.name,
  category: item.category,
  description: item.description,
  price: dollarsToCents(item.priceDollars),
  isAvailable: true
}));

function isLocalDatabase(): boolean {
  const host = mongoose.connection.host.toLowerCase();
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);
}

async function insertIfMissing<T>(
  label: string,
  findExisting: () => Promise<T | null>,
  matches: (existing: T) => boolean,
  create: () => Promise<unknown>
): Promise<boolean> {
  const existing = await findExisting();
  if (existing) {
    if (!matches(existing)) {
      throw new Error(`Seed identifier for ${label} is already used by a different record; no changes were made to it.`);
    }
    return false;
  }

  await create();
  return true;
}

async function seedData(): Promise<void> {
  const existingOwner = await User.findById(seedOwner._id).lean();
  if (existingOwner && (
    existingOwner.email !== seedOwner.email ||
    existingOwner.role !== seedOwner.role ||
    existingOwner.name !== seedOwner.name
  )) {
    throw new Error("The development seed owner identifier belongs to a different user.");
  }

  if (!existingOwner) {
    const emailOwner = await User.findOne({ email: seedOwner.email }).lean();
    if (emailOwner) {
      throw new Error("The development seed owner email already belongs to a different user.");
    }
  }

  const ownerCreated = await insertIfMissing(
    "development seed owner",
    () => User.findById(seedOwner._id).lean(),
    (existing) => existing.email === seedOwner.email && existing.role === seedOwner.role && existing.name === seedOwner.name,
    () => User.create(seedOwner)
  );

  let restaurantsCreated = 0;
  for (const restaurant of restaurantSeeds) {
    restaurantsCreated += Number(await insertIfMissing(
      restaurant.name,
      () => Restaurant.findById(restaurant._id).lean(),
      (existing) => existing.name === restaurant.name && Boolean(existing.ownerId) && existing.ownerId!.toString() === restaurant.ownerId.toString(),
      () => Restaurant.create(restaurant)
    ));
  }

  let menuItemsCreated = 0;
  for (const item of menuItemSeeds) {
    menuItemsCreated += Number(await insertIfMissing(
      item.name,
      () => MenuItem.findById(item._id).lean(),
      (existing) => existing.name === item.name && existing.restaurantId.toString() === item.restaurantId.toString(),
      () => MenuItem.create(item)
    ));
  }

  console.log(`Development seed complete: owner ${ownerCreated ? "created" : "already present"}, ${restaurantsCreated} restaurants and ${menuItemsCreated} menu items created.`);
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "development") {
    throw new Error("Seed refused: set NODE_ENV=development to run development seed data.");
  }

  await connectDatabase();
  try {
    if (!isLocalDatabase()) {
      throw new Error("Seed refused: development seed data is restricted to a local MongoDB instance.");
    }
    await seedData();
  } finally {
    await disconnectDatabase();
  }
}

main().catch((error: unknown) => {
  console.error("Development seed failed", error instanceof Error ? error.message : "Unknown error");
  process.exitCode = 1;
});

import dotenv from "dotenv";
import mongoose from "mongoose";
import { RiderProfile } from "../models/RiderProfile";

dotenv.config();

const requiredDatabasePrefix = "food_delivery_location_migration_test_";

function assertIsolatedLocalTarget(uri: string): void {
  const parsed = new URL(uri);
  const host = parsed.hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Location migration only accepts a loopback MongoDB host.");
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Location migration refuses production.");
  }
  const database = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  if (!database.startsWith(requiredDatabasePrefix)) {
    throw new Error(`Database name must start with ${requiredDatabasePrefix}.`);
  }
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  assertIsolatedLocalTarget(uri);
  const apply = process.argv.includes("--apply");
  await mongoose.connect(uri);

  try {
    const now = new Date();
    const freshSince = new Date(now.getTime() - 2 * 60 * 1000);
    const eligible = {
      availabilityStatus: "ONLINE" as const,
      locationSharingEnabled: true,
      locationSharingConsentAt: { $type: "date" as const },
      "currentLocation.updatedAt": { $gte: freshSince },
      availabilityLocation: { $exists: false }
    };
    const candidateCount = await RiderProfile.countDocuments(eligible);
    const ineligibleLegacyLocationCount = await RiderProfile.countDocuments({
      currentLocation: { $exists: true },
      $or: [
        { availabilityStatus: { $ne: "ONLINE" } },
        { locationSharingEnabled: { $ne: true } },
        { locationSharingConsentAt: { $not: { $type: "date" } } },
        { "currentLocation.updatedAt": { $lt: freshSince } },
        { availabilityLocation: { $exists: true } }
      ]
    });

    console.log(`Qualified legacy profile locations: ${candidateCount}`);
    console.log(`Legacy profile locations not eligible for backfill: ${ineligibleLegacyLocationCount}`);
    console.log("Order-scoped delivery locations backfilled: 0 (legacy profile points have no provable order ownership).");
    if (!apply) {
      console.log("Dry run only. Re-run with --apply against this isolated test database to write the additive availability fields.");
      return;
    }

    const candidates = await RiderProfile.find(eligible)
      .select("_id locationSharingEnabled locationSharingConsentAt +currentLocation")
      .lean();
    if (!candidates.length) {
      console.log("No qualified legacy locations required migration.");
      return;
    }
    const result = await RiderProfile.bulkWrite(candidates.map((profile) => ({
      updateOne: {
        filter: {
          _id: profile._id,
          availabilityStatus: "ONLINE",
          locationSharingEnabled: true,
          locationSharingConsentAt: profile.locationSharingConsentAt,
          "currentLocation.updatedAt": profile.currentLocation?.updatedAt,
          availabilityLocation: { $exists: false }
        },
        update: {
          $set: {
            availabilityLocationSharingEnabled: true,
            availabilityLocationConsentAt: profile.locationSharingConsentAt,
            availabilityLocation: profile.currentLocation
          }
        }
      }
    })));
    console.log(`Availability locations migrated: ${result.modifiedCount}`);
    if (result.modifiedCount !== candidates.length) {
      throw new Error("Some eligible locations changed during migration; inspect and rerun the dry run.");
    }
  } finally {
    await mongoose.disconnect();
  }
}

void run().catch(async (error: unknown) => {
  console.error("Rider location scope migration failed:", error instanceof Error ? error.message : "Unknown error.");
  await mongoose.disconnect();
  process.exitCode = 1;
});

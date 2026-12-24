import dotenv from "dotenv";
import http from "node:http";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import app from "../app";
import { createNotificationSocket, closeNotificationSocket } from "../services/notificationSocket";
import { createAssignmentPoller } from "../services/serverLifecycle";
import { processExpiredAssignments, processPendingAssignments } from "../services/assignmentOfferService";
import { User } from "../models/User";
import { Restaurant } from "../models/Restaurant";
import { MenuItem } from "../models/MenuItem";
import { CustomerAddress } from "../models/CustomerAddress";
import { RiderProfile } from "../models/RiderProfile";
import { PromotionalDeal } from "../models/PromotionalDeal";
import { SiteSettings } from "../models/SiteSettings";
import { hashPassword } from "../utils/password";

dotenv.config();

async function main() {
  const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27018/biteway_e2e";
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Refusing to start E2E test server on non-local MongoDB.");
  }
  console.error("[e2e-server] connecting to mongodb:", uri);
  const dbName = `biteway_e2e_${Date.now()}_${randomBytes(3).toString("hex")}`;
  await mongoose.connect(uri, { dbName });
  console.error("[e2e-server] connected, initializing indexes...");

  for (const [name, model] of [
    ["User", User],
    ["Restaurant", Restaurant],
    ["MenuItem", MenuItem],
    ["CustomerAddress", CustomerAddress],
    ["RiderProfile", RiderProfile],
    ["PromotionalDeal", PromotionalDeal],
    ["SiteSettings", SiteSettings]
  ] as const) {
    console.error(`[e2e-server] init ${name}...`);
    await model.init();
  }
  console.error("[e2e-server] indexes initialized, seeding users...");

  const passwordHash = await hashPassword("Password123!");
  console.error("[e2e-server] password hashed");
  await SiteSettings.updateOne(
    { key: "homepage" },
    {
      $set: {
        deliveryFeeCents: 150,
        platformFeePercent: 5,
        orderingEnabled: true
      }
    },
    { upsert: true }
  );

  const [customer, intruder, ownerNear, ownerBranch, ownerTight, ownerFar, riderUser, adminUser] = await Promise.all([
    User.create({
      name: "E2E Customer",
      email: "customer@e2e.test",
      phone: "+15552000001",
      passwordHash,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true
    }),
    User.create({
      name: "E2E Intruder",
      email: "intruder@e2e.test",
      phone: "+15552000002",
      passwordHash,
      role: "CUSTOMER",
      status: "ACTIVE",
      emailVerified: true
    }),
    User.create({
      name: "Near Owner",
      email: "owner.near@e2e.test",
      phone: "+15552000003",
      passwordHash,
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true
    }),
    User.create({
      name: "Branch Owner",
      email: "owner.branch@e2e.test",
      phone: "+15552000004",
      passwordHash,
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true
    }),
    User.create({
      name: "Tight Owner",
      email: "owner.tight@e2e.test",
      phone: "+15552000005",
      passwordHash,
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true
    }),
    User.create({
      name: "Far Owner",
      email: "owner.far@e2e.test",
      phone: "+15552000006",
      passwordHash,
      role: "RESTAURANT_OWNER",
      status: "ACTIVE",
      emailVerified: true
    }),
    User.create({
      name: "E2E Rider",
      email: "rider@e2e.test",
      phone: "+15552000007",
      passwordHash,
      role: "RIDER",
      status: "ACTIVE",
      emailVerified: true
    }),
    User.create({
      name: "E2E Admin",
      email: "admin@e2e.test",
      phone: "+15552000008",
      passwordHash,
      role: "SUPER_ADMIN",
      status: "ACTIVE",
      emailVerified: true
    })
  ]);

  const now = new Date();
  const riderDoc = (kind: "PROFILE_PHOTO" | "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION") => ({
    documentId: `${kind}-${randomBytes(4).toString("hex")}`,
    kind,
    storagePath: `/tmp/${kind}-${riderUser._id}.jpg`,
    originalName: `${kind}.jpg`,
    mimeType: "image/jpeg",
    size: 1024,
    uploadedAt: now
  });

  const riderProfile = await RiderProfile.create({
    userId: riderUser._id,
    name: riderUser.name,
    email: riderUser.email,
    phone: riderUser.phone ?? "+15552000007",
    status: "APPROVED",
    availabilityStatus: "ONLINE",
    vehicleType: "MOTORBIKE",
    vehicleMakeModel: "Honda CD 70",
    vehicleColor: "Red",
    vehicleRegistrationNumber: "LEH-4010",
    licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    profilePhoto: riderDoc("PROFILE_PHOTO"),
    cnicFront: riderDoc("CNIC_FRONT"),
    cnicBack: riderDoc("CNIC_BACK"),
    drivingLicenseImage: riderDoc("LICENSE"),
    vehicleRegistrationDocument: riderDoc("VEHICLE_REGISTRATION"),
    availabilityUpdatedAt: now
  });

  // 1. Inside 5 km of Gulberg (31.5204, 74.3587) -> ~1.4 km away
  const restNear = await Restaurant.create({
    ownerId: ownerNear._id,
    name: "Near Bistro E2E",
    address: "Main Boulevard Gulberg, Lahore",
    cuisineCategory: "Burgers",
    status: "ACTIVE",
    isAvailable: true,
    deliveryCoverageKm: 5,
    deliveryArea: "Gulberg",
    defaultPrepMinutes: 20,
    location: { type: "Point", coordinates: [74.371, 31.528] }
  });

  // 2. Parent far (~10.7 km from Gulberg), active branch at Muslim Town (31.4975, 74.3096) with 3 km radius
  const restBranch = await Restaurant.create({
    ownerId: ownerBranch._id,
    name: "Muslim Town Kitchen E2E",
    address: "Johar Town, Lahore",
    cuisineCategory: "Pizza",
    status: "ACTIVE",
    isAvailable: true,
    deliveryCoverageKm: 5,
    deliveryArea: "Muslim Town",
    location: { type: "Point", coordinates: [74.27, 31.46] },
    branches: [
      {
        name: "Muslim Town Branch",
        address: "Wahdat Road, Muslim Town, Lahore",
        phone: "+923001112233",
        deliveryRadiusKm: 3,
        isActive: true,
        location: { type: "Point", coordinates: [74.3096, 31.4975] }
      }
    ]
  });

  // 3. Inside 5 km (~3.5 km from Gulberg), but restaurant configured radius = 2 km -> MUST be excluded from Gulberg
  const restTight = await Restaurant.create({
    ownerId: ownerTight._id,
    name: "Tight Radius Cafe E2E",
    address: "Model Town Link Road, Lahore",
    cuisineCategory: "Wraps",
    status: "ACTIVE",
    isAvailable: true,
    deliveryCoverageKm: 2,
    deliveryArea: "Model Town",
    location: { type: "Point", coordinates: [74.33, 31.5] }
  });

  // 4. Completely outside 5 km (Islamabad)
  const restFar = await Restaurant.create({
    ownerId: ownerFar._id,
    name: "Islamabad Grill E2E",
    address: "F-7 Markaz, Islamabad",
    cuisineCategory: "BBQ",
    status: "ACTIVE",
    isAvailable: true,
    deliveryCoverageKm: 5,
    deliveryArea: "F-7 Islamabad",
    location: { type: "Point", coordinates: [73.0479, 33.6844] }
  });

  const [nearItem, branchItem, tightItem, farItem] = await Promise.all([
    MenuItem.create({ restaurantId: restNear._id, name: "Near Smash Burger", price: 1200, category: "Burgers", isAvailable: true, approvalStatus: "APPROVED", priceStatus: "VERIFIED" }),
    MenuItem.create({ restaurantId: restBranch._id, name: "Muslim Town Woodfire Pizza", price: 1600, category: "Pizza", isAvailable: true, approvalStatus: "APPROVED", priceStatus: "VERIFIED" }),
    MenuItem.create({ restaurantId: restTight._id, name: "Tight Club Wrap", price: 900, category: "Wraps", isAvailable: true, approvalStatus: "APPROVED", priceStatus: "VERIFIED" }),
    MenuItem.create({ restaurantId: restFar._id, name: "Far Seekh Platter", price: 2100, category: "BBQ", isAvailable: true, approvalStatus: "APPROVED", priceStatus: "VERIFIED" })
  ]);

  await PromotionalDeal.create([
    {
      restaurantId: restNear._id,
      title: "Near Bistro Lunch Deal",
      description: "20% off Gulberg burgers",
      badgeText: "20% OFF",
      discountPercent: 20,
      budgetCents: 10000,
      status: "ACTIVE",
      paymentStatus: "PAID",
      startsAt: new Date(Date.now() - 3600_000),
      endsAt: new Date(Date.now() + 7 * 24 * 3600_000)
    },
    {
      restaurantId: restBranch._id,
      title: "Muslim Town Pizza Deal",
      description: "15% off Muslim Town pizzas",
      badgeText: "15% OFF",
      discountPercent: 15,
      budgetCents: 10000,
      status: "ACTIVE",
      paymentStatus: "PAID",
      startsAt: new Date(Date.now() - 3600_000),
      endsAt: new Date(Date.now() + 7 * 24 * 3600_000)
    },
    {
      restaurantId: restFar._id,
      title: "Far Islamabad BBQ Deal",
      description: "50% off faraway Islamabad BBQ",
      badgeText: "50% OFF",
      discountPercent: 50,
      budgetCents: 10000,
      status: "ACTIVE",
      paymentStatus: "PAID",
      startsAt: new Date(Date.now() - 3600_000),
      endsAt: new Date(Date.now() + 7 * 24 * 3600_000)
    }
  ]);

  const savedAddress = await CustomerAddress.create({
    customerId: customer._id,
    label: "HOME",
    recipientName: customer.name,
    phone: customer.phone ?? "+15552000001",
    streetAddress: "Street 12, Gulberg III",
    area: "Gulberg",
    city: "Lahore",
    deliveryInstructions: "Call on arrival at main gate",
    location: { type: "Point", coordinates: [74.3587, 31.5204] },
    locationConfirmedAt: now,
    isDefault: true
  });

  const server = http.createServer(app);
  createNotificationSocket(server);
  const poller = createAssignmentPoller(
    async () => {
      await processExpiredAssignments();
      await processPendingAssignments();
    },
    (err) => {
      console.error("E2E assignment poll error:", err);
    }
  );
  const port = Number(process.env.PORT ?? 4010);

  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));

  const payload = {
    apiUrl: `http://localhost:${port}`,
    dbName,
    password: "Password123!",
    users: {
      customer: { id: customer.id, email: customer.email },
      intruder: { id: intruder.id, email: intruder.email },
      ownerNear: { id: ownerNear.id, email: ownerNear.email },
      ownerBranch: { id: ownerBranch.id, email: ownerBranch.email },
      ownerTight: { id: ownerTight.id, email: ownerTight.email },
      ownerFar: { id: ownerFar.id, email: ownerFar.email },
      rider: { id: riderUser.id, profileId: riderProfile.id, email: riderUser.email },
      admin: { id: adminUser.id, email: adminUser.email }
    },
    restaurants: {
      near: { id: restNear.id, name: restNear.name, itemId: nearItem.id },
      branch: { id: restBranch.id, name: restBranch.name, branchId: restBranch.branches[0]._id.toString(), itemId: branchItem.id },
      tight: { id: restTight.id, name: restTight.name, itemId: tightItem.id },
      far: { id: restFar.id, name: restFar.name, itemId: farItem.id }
    },
    savedAddressId: savedAddress.id
  };

  console.log(`E2E_READY:${JSON.stringify(payload)}`);

  const shutdown = async () => {
    await poller.stop();
    await closeNotificationSocket().catch(() => undefined);
    server.close();
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.dropDatabase().catch(() => undefined);
      await mongoose.disconnect().catch(() => undefined);
    }
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  console.error("Failed to start E2E server:", err);
  process.exit(1);
});

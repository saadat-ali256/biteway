import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { ASSIGNMENT_STATUS, DELIVERY_STATUS } from "../constants/deliveryStatus";
import { CustomerAddress } from "../models/CustomerAddress";
import { CustomerCart } from "../models/CustomerCart";
import { Delivery } from "../models/Delivery";
import { LocationAuditLog } from "../models/LocationAuditLog";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { RiderProfile } from "../models/RiderProfile";
import { User } from "../models/User";
import { addRestaurantBranch, updateRestaurantBranch } from "../services/restaurantBranchService";
import { listRestaurants, getPublicMarketplaceHighlights } from "../services/restaurantService";
import { searchPublicMenuItems } from "../services/restaurantMenuService";
import { executeGlobalSearch } from "../services/globalSearchService";
import { createCustomerAddress, updateCustomerAddress } from "../services/customerAddressService";
import { createOwnedCustomerOrder } from "../services/customerOrderCreationService";
import { updateOwnedRestaurantOrderStatus } from "../services/restaurantOrderService";
import { acceptAssignment, rejectAssignment } from "../services/assignmentOfferService";
import { pickupDelivery, startDelivery, completeDelivery } from "../services/deliveryExecutionService";
import { setRiderDeliveryLocationConsent, updateRiderDeliveryLocation } from "../services/riderLocationService";
import { getCustomerOrderTracking } from "../services/customerTrackingService";
import { confirmCodCollection } from "../services/paymentService";
import { getAdminLocationMonitoring, inspectRestaurantLocationEligibility } from "../services/adminLocationMonitoringService";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(op: Promise<unknown>, message: string): Promise<void> {
  try {
    await op;
  } catch {
    return;
  }
  throw new Error(message);
}

async function createUser(role: "CUSTOMER" | "RESTAURANT_OWNER" | "RIDER" | "SUPER_ADMIN", label: string) {
  const suffix = randomBytes(4).toString("hex");
  return User.create({
    name: `${label} ${suffix}`,
    email: `${label.toLowerCase()}-${suffix}@example.com`,
    phone: `+1555${Math.floor(1000000 + Math.random() * 8999999)}`,
    passwordHash: "Password123!",
    role,
    status: "ACTIVE",
    emailVerified: true
  });
}

type RiderDocKind = "CNIC_FRONT" | "CNIC_BACK" | "LICENSE" | "VEHICLE_REGISTRATION" | "PROFILE_PHOTO" | "INSURANCE";

async function createApprovedRider(label: string) {
  const user = await createUser("RIDER", label);
  const now = new Date();
  const doc = (kind: RiderDocKind) => ({
    documentId: `${kind}-${randomBytes(4).toString("hex")}`,
    kind,
    storagePath: `/tmp/${kind}-${user._id}.jpg`,
    originalName: `${kind}.jpg`,
    mimeType: "image/jpeg",
    size: 1024,
    uploadedAt: now
  });
  const profile = await RiderProfile.create({
    userId: user._id,
    name: user.name,
    email: user.email,
    phone: user.phone ?? "+15550000000",
    status: "APPROVED",
    availabilityStatus: "ONLINE",
    vehicleType: "MOTORBIKE",
    vehicleRegistrationNumber: `BIKE-${randomBytes(2).toString("hex")}`,
    licenseExpiryDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    profilePhoto: doc("PROFILE_PHOTO"),
    cnicFront: doc("CNIC_FRONT"),
    cnicBack: doc("CNIC_BACK"),
    drivingLicenseImage: doc("LICENSE"),
    vehicleRegistrationDocument: doc("VEHICLE_REGISTRATION"),
    availabilityUpdatedAt: now
  });
  return { user, profile };
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/biteway";
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Location tracking integration test requires a local MongoDB URI.");
  }
  const dbName = `biteway_location_test_${Date.now()}_${randomBytes(3).toString("hex")}`;
  await mongoose.connect(uri, { dbName });

  try {
    await Promise.all([
      Restaurant.init(),
      CustomerAddress.init(),
      CustomerCart.init(),
      Order.init(),
      Delivery.init(),
      MenuItem.init(),
      RiderProfile.init(),
      LocationAuditLog.init()
    ]);

    const customer = await createUser("CUSTOMER", "Customer");
    const ownerNear = await createUser("RESTAURANT_OWNER", "OwnerNear");
    const ownerFar = await createUser("RESTAURANT_OWNER", "OwnerFar");
    const ownerTight = await createUser("RESTAURANT_OWNER", "OwnerTight");

    // Customer confirmed location: Gulberg III Lahore (31.5204, 74.3587)
    const customerPoint = { latitude: 31.5204, longitude: 74.3587 };

    // 1. Restaurant within 1.5 km -> Eligible
    const restNear = await Restaurant.create({
      ownerId: ownerNear._id,
      name: "Near Bistro",
      address: "Main Boulevard Gulberg",
      status: "ACTIVE",
      isAvailable: true,
      deliveryCoverageKm: 5,
      location: { type: "Point", coordinates: [74.371, 31.528] } // ~1.44 km away
    });

    // 2. Restaurant ~8.5 km away (parent far), with active branch 1.2 km away!
    const restFarParent = await Restaurant.create({
      ownerId: ownerFar._id,
      name: "Far Flagship",
      address: "Johar Town",
      status: "ACTIVE",
      isAvailable: true,
      deliveryCoverageKm: 5,
      location: { type: "Point", coordinates: [74.27, 31.46] } // ~10.7 km away
    });

    // 3. Restaurant at ~3.2 km away with strict 2 km radius -> Out of range
    const restTightRadius = await Restaurant.create({
      ownerId: ownerTight._id,
      name: "Tight Radius Cafe",
      address: "Model Town",
      status: "ACTIVE",
      isAvailable: true,
      deliveryCoverageKm: 2,
      location: { type: "Point", coordinates: [74.33, 31.50] } // ~3.5 km away
    });

    const [nearBurger, farPizza, tightWrap] = await Promise.all([
      MenuItem.create({ restaurantId: restNear._id, name: "Near Smash Burger", price: 1200, category: "Burgers", isAvailable: true }),
      MenuItem.create({ restaurantId: restFarParent._id, name: "Branch Special Pizza", price: 1800, category: "Pizza", isAvailable: true }),
      MenuItem.create({ restaurantId: restTightRadius._id, name: "Tight Wrap", price: 900, category: "Wraps", isAvailable: true })
    ]);

    // Check discovery BEFORE adding close branch to restFarParent
    const page1 = await listRestaurants({ page: 1, limit: 20, status: "ACTIVE", sortBy: "distance", sortOrder: "asc", ...customerPoint });
    assert(page1.restaurants.length === 1 && page1.restaurants[0]._id === restNear.id, "Strict 5 km filter failed: expected only Near Bistro.");
    assert(typeof page1.restaurants[0].distanceKm === "number" && page1.restaurants[0].distanceKm < 5, "Distance badge missing.");

    // Check far empty location
    const emptyPage = await listRestaurants({ page: 1, limit: 20, status: "ACTIVE", sortBy: "distance", sortOrder: "asc", latitude: 33.6844, longitude: 73.0479 });
    assert(emptyPage.restaurants.length === 0, "Expected 0 restaurants in Islamabad for Lahore restaurants.");

    // Add independent close branch to restFarParent + test LocationAuditLog + discovery refresh
    const branch = await addRestaurantBranch(ownerFar.id, {
      name: "Gulberg Express Branch",
      address: "Liberty Market, Gulberg",
      latitude: 31.511,
      longitude: 74.345,
      deliveryRadiusKm: 3.5
    });
    assert(branch.deliveryRadiusKm === 3.5, "Branch deliveryRadiusKm was not persisted.");
    assert(await LocationAuditLog.exists({ restaurantId: restFarParent._id, action: "BRANCH_CREATED" }), "Branch creation was not audited.");

    await updateRestaurantBranch(ownerFar.id, branch.id, {
      latitude: 31.512,
      longitude: 74.346,
      deliveryRadiusKm: 4
    });
    assert(await LocationAuditLog.exists({ restaurantId: restFarParent._id, action: "BRANCH_LOCATION_UPDATE" }), "Branch update was not audited.");

    // Unauthorized branch edit by another owner must fail
    await expectReject(
      updateRestaurantBranch(ownerNear.id, branch.id, { latitude: 31.5, longitude: 74.3 }),
      "Another owner was able to update someone else's branch."
    );

    const pageAfterBranch = await listRestaurants({ page: 1, limit: 20, status: "ACTIVE", sortBy: "distance", sortOrder: "asc", ...customerPoint });
    assert(pageAfterBranch.restaurants.length === 2, "Close active branch did not make Far Flagship discoverable.");
    const matchedFar = pageAfterBranch.restaurants.find((r) => r._id === restFarParent.id)!;
    assert(matchedFar.matchedBranch?.id === branch.id && matchedFar.matchedBranch?.name === "Gulberg Express Branch", "Matched branch mismatch.");

    // Check highlights, menu catalog, global search enforce 5km filter
    const highlights = await getPublicMarketplaceHighlights(customerPoint);
    assert(highlights.recommendedRestaurants.every((r) => r._id !== restTightRadius.id), "Highlights included out-of-radius Tight Radius Cafe.");
    const menuCatalog = await searchPublicMenuItems({ ...customerPoint });
    assert(menuCatalog.items.every((entry) => entry.restaurant.id !== restTightRadius.id), "Menu catalog included out-of-radius dish.");
    const searchRes = await executeGlobalSearch({ q: "Pizza", ...customerPoint });
    assert(searchRes.results.dishes.some((d: any) => d.item.id === farPizza.id), "Global search missed nearby branch dish.");
    const searchFar = await executeGlobalSearch({ q: "Wrap", ...customerPoint });
    assert(searchFar.results.dishes.length === 0, "Global search leaked out-of-radius restaurant dish.");

    // Checkout validation: out-of-radius Tight Radius Cafe MUST reject order
    const savedAddress = await createCustomerAddress(customer.id, {
      label: "HOME",
      recipientName: customer.name,
      phone: customer.phone,
      streetAddress: "Street 12, Gulberg III",
      area: "Gulberg",
      city: "Lahore",
      deliveryInstructions: "Ring bell twice",
      latitude: customerPoint.latitude,
      longitude: customerPoint.longitude,
      isDefault: true
    });
    assert((savedAddress as any).location?.coordinates?.[1] === customerPoint.latitude, "CustomerAddress did not persist GeoJSON location.");

    await CustomerCart.create({
      customerId: customer._id,
      restaurantId: restTightRadius._id,
      items: [{ menuItemId: tightWrap._id, itemName: tightWrap.name, unitPrice: tightWrap.price, quantity: 1 }]
    });
    await expectReject(
      createOwnedCustomerOrder(customer.id, {
        type: "DELIVERY",
        addressId: savedAddress.id,
        deliveryLocation: customerPoint,
        paymentMethod: "COD",
        idempotencyKey: `tight-radius-reject-${Date.now()}`
      }),
      "Backend allowed checkout outside restaurant's configured delivery radius."
    );

    // Checkout valid order at Far Flagship (should auto-select Gulberg Express Branch & snapshot coordinates)
    await CustomerCart.deleteMany({ customerId: customer._id });
    await CustomerCart.create({
      customerId: customer._id,
      restaurantId: restFarParent._id,
      items: [{ menuItemId: farPizza._id, itemName: farPizza.name, unitPrice: farPizza.price, quantity: 1 }]
    });
    const order = await createOwnedCustomerOrder(customer.id, {
      type: "DELIVERY",
      addressId: savedAddress.id,
      deliveryLocation: customerPoint,
      paymentMethod: "COD",
      idempotencyKey: `valid-branch-order-${Date.now()}`
    });
    const dbOrder = await Order.findById(order.id).lean();
    assert(dbOrder?.branchId?.toString() === branch.id, "Order did not snapshot nearest eligible branch.");
    assert(dbOrder?.deliveryAddressSnapshot?.latitude === customerPoint.latitude, "Order snapshot missing immutable latitude.");
    assert(dbOrder?.deliveryAddressSnapshot?.longitude === customerPoint.longitude, "Order snapshot missing immutable longitude.");

    // Verify updating customer's saved address does NOT alter existing order snapshot
    await updateCustomerAddress(customer.id, savedAddress.id, {
      label: "HOME",
      recipientName: customer.name,
      phone: customer.phone,
      streetAddress: "Changed Street 99",
      latitude: 33.6,
      longitude: 73.1,
      isDefault: true
    });
    const orderAfterAddrChange = await Order.findById(order.id).lean();
    assert(orderAfterAddrChange?.deliveryAddressSnapshot?.streetAddress === "Street 12, Gulberg III", "Saved address edit mutated existing order snapshot!");
    assert(orderAfterAddrChange?.deliveryAddressSnapshot?.latitude === customerPoint.latitude, "Saved address edit mutated order coordinates!");

    // Automatic rider assignment on restaurant acceptance
    const rider1 = await createApprovedRider("RiderOne");
    const rider2 = await createApprovedRider("RiderTwo");

    await updateOwnedRestaurantOrderStatus(ownerFar.id, order.id, "ACCEPTED", 20);
    const deliveryAfterAccept: any = await Delivery.findOne({ orderId: order.id }).lean();
    assert(deliveryAfterAccept && deliveryAfterAccept.assignmentStatus === ASSIGNMENT_STATUS.OFFERED, "Restaurant acceptance did not automatically trigger rider offer.");

    // Reject by first offered rider -> auto offers to second rider
    const firstOfferedRiderId = deliveryAfterAccept.assignedRiderId.toString();
    const firstRider = firstOfferedRiderId === rider1.profile.id ? rider1 : rider2;
    const secondRider = firstOfferedRiderId === rider1.profile.id ? rider2 : rider1;
    const { AssignmentHistory } = await import("../models/AssignmentHistory");
    const offeredHist = await AssignmentHistory.findOne({ deliveryId: deliveryAfterAccept._id, status: ASSIGNMENT_STATUS.OFFERED }).lean();
    assert(offeredHist, "AssignmentHistory offer record missing.");
    await rejectAssignment(firstRider.user.id, offeredHist._id.toString(), "Busy in traffic nearby");

    const reassignedDelivery: any = await Delivery.findOne({ orderId: order.id }).lean();
    assert(reassignedDelivery && reassignedDelivery.assignedRiderId?.toString() === secondRider.profile.id, "Rejection did not automatically offer to next rider.");
    const secondHist = await AssignmentHistory.findOne({ deliveryId: deliveryAfterAccept._id, riderId: secondRider.profile._id, status: ASSIGNMENT_STATUS.OFFERED }).lean();
    assert(secondHist, "Second rider assignment history missing.");

    // Accept offer by second rider -> Stage A
    await acceptAssignment(secondRider.user.id, secondHist._id.toString());
    await expectReject(
      acceptAssignment(firstRider.user.id, secondHist._id.toString()),
      "Unauthorized rider accepted someone else's offer."
    );

    await setRiderDeliveryLocationConsent(secondRider.user.id, reassignedDelivery._id.toString(), true);
    await expectReject(
      updateRiderDeliveryLocation(secondRider.user.id, reassignedDelivery._id.toString(), { latitude: 31.515, longitude: 74.35, accuracy: 9999 }),
      "Unreasonably inaccurate GPS was accepted."
    );
    await updateRiderDeliveryLocation(secondRider.user.id, reassignedDelivery._id.toString(), {
      latitude: 31.514,
      longitude: 74.349,
      accuracy: 12,
      recordedAt: new Date().toISOString()
    });

    const stageATracking = await getCustomerOrderTracking(customer.id, order.id);
    assert(stageATracking.trackingStage === "STAGE_A_TO_RESTAURANT", "Expected STAGE_A_TO_RESTAURANT before pickup.");
    assert(stageATracking.riderLocation?.accuracy === 12, "Customer tracking missing validated GPS accuracy.");

    // Stage B -> pickup + out for delivery
    await pickupDelivery(secondRider.user.id, reassignedDelivery._id.toString());
    const stageBTracking = await getCustomerOrderTracking(customer.id, order.id);
    assert(stageBTracking.trackingStage === "STAGE_B_TO_CUSTOMER", "Expected STAGE_B_TO_CUSTOMER after pickup.");
    await startDelivery(secondRider.user.id, reassignedDelivery._id.toString());

    // Admin Location Monitoring check
    const adminMonitor = await getAdminLocationMonitoring();
    assert(adminMonitor.activeOrders.some((o) => o.orderId === order.id && o.trackingStage === "STAGE_B_TO_CUSTOMER"), "Admin monitoring missing Stage B order.");
    const eligibilityReport = await inspectRestaurantLocationEligibility(restFarParent.id, customerPoint.latitude, customerPoint.longitude);
    assert(eligibilityReport.overallEligibility.eligible && eligibilityReport.overallEligibility.matchedBranchName === "Gulberg Express Branch", "Admin eligibility inspector returned wrong branch.");

    // Stage C -> record COD collection + complete delivery & clear live tracking while keeping immutable snapshot
    await confirmCodCollection(secondRider.user.id, reassignedDelivery._id.toString(), { collectedAmount: order.total });
    await completeDelivery(secondRider.user.id, reassignedDelivery._id.toString(), { note: "Handed to customer" });
    const stageCTracking = await getCustomerOrderTracking(customer.id, order.id);
    assert(stageCTracking.trackingStage === "STAGE_C_COMPLETED" && stageCTracking.riderLocation === null && stageCTracking.deliveryLocation === null, "Stage C did not clear live coordinates.");

    console.log("ALL LOCATION & TWO-STAGE LIVE TRACKING SYSTEM TESTS PASSED.");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((err) => {
  console.error("Location tracking integration test failed:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});

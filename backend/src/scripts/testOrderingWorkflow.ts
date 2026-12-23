import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { CustomerAddress } from "../models/CustomerAddress";
import { CustomerCart } from "../models/CustomerCart";
import { CustomerDeliveryLocation } from "../models/CustomerDeliveryLocation";
import { Delivery } from "../models/Delivery";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { addItemToCustomerCart, clearCustomerCart, getCustomerCart, removeCustomerCartItem, updateCustomerCartItem } from "../services/customerCartService";
import { createOwnedCustomerOrder, getOwnedCustomerOrder } from "../services/customerOrderCreationService";
import { listRestaurants } from "../services/restaurantService";
import { getPublicRestaurantMenu, createOwnedMenuItem, updateOwnedMenuItem, deactivateOwnedMenuItem } from "../services/restaurantMenuService";
import { updateOwnedRestaurantOrderStatus } from "../services/restaurantOrderService";
import { initiateAssignment } from "../services/assignmentOfferService";
import { parseRestaurantDiscoveryQuery, RestaurantQueryValidationError } from "../utils/restaurantQuery";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(operation: Promise<unknown>, message: string): Promise<void> {
  try { await operation; } catch { return; }
  throw new Error(message);
}

function expectValidationError(operation: () => unknown, message: string): void {
  try {
    operation();
  } catch (error) {
    if (error instanceof RestaurantQueryValidationError) return;
    throw error;
  }
  throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Ordering workflow tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  process.env.STRIPE_SECRET_KEY = "sk_test_synthetic_workflow_key";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_synthetic_workflow_secret";
  const dbName = `food_delivery_ordering_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([CustomerAddress.init(), CustomerCart.init(), CustomerDeliveryLocation.init(), Delivery.init(), MenuItem.init(), Order.init()]);
    const suffix = randomBytes(5).toString("hex");
    const customer = await User.create({ name: "Workflow Customer", email: `workflow-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const otherCustomer = await User.create({ name: "Other Workflow Customer", email: `workflow-other-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const owner = await User.create({ name: "Workflow Owner", email: `workflow-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true });
    const otherOwner = await User.create({ name: "Other Workflow Owner", email: `workflow-other-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true });
    const restaurant = await Restaurant.create({ ownerId: owner._id, name: "Workflow Kitchen", address: "100 Menu Street", status: "APPROVED", cuisineCategory: "Test cuisine" });
    const otherRestaurant = await Restaurant.create({ ownerId: otherOwner._id, name: "Other Kitchen", address: "200 Menu Street", status: "ACTIVE" });
    const unapproved = await Restaurant.create({ ownerId: otherOwner._id, name: "Pending Kitchen", address: "300 Menu Street", status: "PENDING" });

    const discovery = await listRestaurants(parseRestaurantDiscoveryQuery({}));
    assert(discovery.restaurants.some((entry) => entry._id === restaurant.id), "Approved restaurant was hidden from discovery.");
    assert(!discovery.restaurants.some((entry) => entry._id === unapproved.id), "Unapproved restaurant was publicly visible.");
    const cuisineQuery = parseRestaurantDiscoveryQuery({ cuisineCategory: "  TEST cuisine " });
    assert(cuisineQuery.cuisineCategory === "TEST cuisine", "Cuisine filter was not trimmed before querying.");
    const cuisineDiscovery = await listRestaurants(cuisineQuery);
    assert(cuisineDiscovery.restaurants.length === 1 && cuisineDiscovery.restaurants[0]._id === restaurant.id, "Cuisine filter did not scope discovery to matching restaurants.");
    const escapedCuisineDiscovery = await listRestaurants(parseRestaurantDiscoveryQuery({ cuisineCategory: ".*" }));
    assert(escapedCuisineDiscovery.pagination.total === 0, "Cuisine filter treated user input as a regular expression.");
    expectValidationError(() => parseRestaurantDiscoveryQuery({ cuisineCategory: "" }), "Empty cuisine filter was accepted.");
    expectValidationError(() => parseRestaurantDiscoveryQuery({ cuisineCategory: "x".repeat(101) }), "Overlong cuisine filter was accepted.");
    expectValidationError(() => parseRestaurantDiscoveryQuery({ cuisineCategory: ["Test cuisine"] }), "Repeated cuisine filter values were accepted.");
    const menuItem = await createOwnedMenuItem(owner.id, { name: "Original meal", description: "Menu snapshot test", category: "Meals", price: 1250, isAvailable: true });
    const unavailableItem = await createOwnedMenuItem(owner.id, { name: "Seasonal meal", category: "Meals", price: 950, isAvailable: false });
    const publicMenu = await getPublicRestaurantMenu(restaurant.id);
    assert(publicMenu.items.some((entry) => entry.id === menuItem.id), "Public menu omitted an available item.");
    assert(publicMenu.items.some((entry) => entry.id === unavailableItem.id && !entry.isAvailable), "Public menu did not report unavailable item state.");
    await expectReject(createOwnedMenuItem(owner.id, { name: "Invalid price", price: 12.5 }), "Invalid fractional-cent menu price was accepted.");
    await expectReject(updateOwnedMenuItem(owner.id, otherRestaurant.id, { price: 500 }), "Restaurant owner modified an item using another restaurant ID.");
    await expectReject(updateOwnedMenuItem(otherOwner.id, menuItem.id, { price: 500 }), "Different restaurant owner modified a menu item.");
    await expectReject(deactivateOwnedMenuItem(otherOwner.id, menuItem.id), "Different restaurant owner deactivated a menu item.");

    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { isAvailable: false } });
    assert((await getPublicRestaurantMenu(restaurant.id)).restaurant.isAvailable === false, "Public restaurant menu did not reflect the closed state.");
    await expectReject(addItemToCustomerCart(customer.id, { menuItemId: menuItem.id, quantity: 1 }), "Closed restaurant accepted a new cart item.");
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { isAvailable: true } });

    await addItemToCustomerCart(customer.id, { menuItemId: menuItem.id, quantity: 2 });
    const persistedCart = await getCustomerCart(customer.id);
    assert(persistedCart.items.length === 1 && persistedCart.items[0].quantity === 2, "Cart did not persist for the authenticated customer.");
    assert(persistedCart.subtotal === 2500 && persistedCart.total === 2500 && persistedCart.deliveryFee === 0, "Cart totals were not calculated from menu prices.");
    await expectReject(addItemToCustomerCart(customer.id, { menuItemId: unavailableItem.id, quantity: 1 }), "Unavailable item was added to cart.");
    await expectReject(addItemToCustomerCart(customer.id, { menuItemId: menuItem.id, quantity: 101 }), "Invalid cart quantity was accepted.");
    const otherItem = await MenuItem.create({ restaurantId: otherRestaurant._id, name: "Other restaurant meal", price: 500, isAvailable: true });
    await expectReject(addItemToCustomerCart(customer.id, { menuItemId: otherItem.id, quantity: 1 }), "Cart accepted items from multiple restaurants.");
    await expectReject(updateCustomerCartItem(customer.id, menuItem.id, { quantity: 0 }), "Zero cart quantity was accepted.");
    await updateCustomerCartItem(customer.id, menuItem.id, { quantity: 3 });
    assert((await getCustomerCart(customer.id)).subtotal === 3750, "Cart quantity update did not recalculate totals.");
    await removeCustomerCartItem(customer.id, menuItem.id);
    assert((await getCustomerCart(customer.id)).items.length === 0, "Cart item removal failed.");

    await addItemToCustomerCart(customer.id, { menuItemId: menuItem.id, quantity: 2 });
    await updateOwnedMenuItem(owner.id, menuItem.id, { price: 1400 });
    const address = await CustomerAddress.create({
      customerId: customer._id, label: "HOME", recipientName: "Workflow Recipient", phone: "+15550001234",
      country: "United States", city: "Test City", streetAddress: "1 Delivery Road", isDefault: true
    });
    const foreignAddress = await CustomerAddress.create({
      customerId: otherCustomer._id, label: "HOME", recipientName: "Other Recipient", phone: "+15550009999",
      country: "United States", city: "Other City", streetAddress: "9 Other Road", isDefault: true
    });
    await expectReject(createOwnedCustomerOrder(customer.id, { type: "DELIVERY", addressId: foreignAddress.id, paymentMethod: "COD", idempotencyKey: `workflow-foreign-address-${suffix}` }), "Order used another customer's saved address.");
    const key = `workflow-order-${suffix}-delivery`;
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { isAvailable: false } });
    assert(!(await getCustomerCart(customer.id)).isValid, "Cart remained valid while its restaurant was closed.");
    await expectReject(createOwnedCustomerOrder(customer.id, { type: "DELIVERY", addressId: address.id, paymentMethod: "COD", idempotencyKey: key }), "Checkout accepted an order while the restaurant was closed.");
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { isAvailable: true } });
    const customerCoordinates = { latitude: 40.7128, longitude: -74.006 };
    const order = await createOwnedCustomerOrder(customer.id, { type: "DELIVERY", addressId: address.id, deliveryLocation: customerCoordinates, paymentMethod: "COD", idempotencyKey: key });
    assert(order.subtotal === 2800 && order.deliveryFee === 0 && order.total === 2800, "Checkout did not use the current server-side menu price.");
    const storedOrder = await Order.findById(order.id).lean();
    assert(storedOrder?.items[0]?.itemName === "Original meal" && storedOrder.items[0]?.unitPrice === 1400 && storedOrder.items[0]?.quantity === 2 && storedOrder.items[0]?.lineTotal === 2800, "Order purchase snapshot is incorrect.");
    assert(storedOrder?.deliveryAddressSnapshot?.streetAddress === "1 Delivery Road", "Order did not snapshot the owned address.");
    const storedLocation = await CustomerDeliveryLocation.findOne({ orderId: order.id }).select("+location").lean();
    assert(storedLocation?.location.coordinates[0] === customerCoordinates.longitude && storedLocation.location.coordinates[1] === customerCoordinates.latitude, "Explicitly shared customer coordinates were not stored correctly.");
    assert(await Delivery.countDocuments({ orderId: order.id }) === 1, "Delivery order did not create exactly one delivery record.");
    const delivery = await Delivery.findOne({ orderId: order.id });
    assert(delivery, "Delivery record was not created.");
    await expectReject(initiateAssignment(delivery.id), "Rider assignment started before the restaurant marked the order ready.");
    await expectReject(Order.updateOne({ _id: order.id }, { $set: { items: [{ itemName: "Tampered", unitPrice: 1, quantity: 1 }] } }), "Purchased item snapshots were mutable.");
    await updateOwnedMenuItem(owner.id, menuItem.id, { name: "Renamed meal", price: 2000 });
    assert((await Order.findById(order.id).lean())?.items[0]?.itemName === "Original meal", "Menu changes modified the historical order item.");
    const retry = await createOwnedCustomerOrder(customer.id, { type: "DELIVERY", addressId: address.id, deliveryLocation: customerCoordinates, paymentMethod: "COD", idempotencyKey: key });
    assert(retry.id === order.id && await Order.countDocuments({ customerId: customer.id }) === 1, "Idempotent retry created a duplicate order.");
    assert(await CustomerDeliveryLocation.countDocuments({ orderId: order.id }) === 1, "Idempotent order retry duplicated customer location.");
    await addItemToCustomerCart(customer.id, { menuItemId: menuItem.id, quantity: 3 });
    await expectReject(createOwnedCustomerOrder(customer.id, { type: "DELIVERY", addressId: address.id, paymentMethod: "COD", idempotencyKey: key }), "An idempotency key was reused for a different cart.");
    await clearCustomerCart(customer.id);
    assert((await getOwnedCustomerOrder(customer.id, order.id)).orderReference === order.orderReference, "Customer could not retrieve their own order.");
    await expectReject(getOwnedCustomerOrder(otherCustomer.id, order.id), "Another customer accessed this order.");
    await expectReject(createOwnedCustomerOrder(customer.id, { type: "DELIVERY", addressId: address.id, paymentMethod: "COD", idempotencyKey: `workflow-tamper-${suffix}`, items: [{ itemName: "Tampered", unitPrice: 1, quantity: 1 }] }), "Client-supplied prices were accepted.");
    await expectReject(createOwnedCustomerOrder(customer.id, { type: "DELIVERY", addressId: address.id, paymentMethod: "INVALID", idempotencyKey: `workflow-payment-${suffix}` }), "Unsupported payment method was accepted.");
    await expectReject(updateOwnedRestaurantOrderStatus(otherOwner.id, order.id, "ACCEPTED"), "Another restaurant owner updated this order.");

    await expectReject(updateOwnedRestaurantOrderStatus(owner.id, order.id, "READY"), "Order skipped required restaurant lifecycle states.");
    await updateOwnedRestaurantOrderStatus(owner.id, order.id, "ACCEPTED");
    await updateOwnedRestaurantOrderStatus(owner.id, order.id, "PREPARING");
    const ready = await updateOwnedRestaurantOrderStatus(owner.id, order.id, "READY");
    assert(ready.status === "READY", "Restaurant could not advance its order to READY.");
    const lifecycleOrder = await Order.findById(order.id).lean();
    assert(lifecycleOrder?.statusHistory?.length === 3, "Restaurant lifecycle history was not recorded for all accepted, preparing, and ready transitions.");
    assert(lifecycleOrder?.statusHistory?.every((event: any) => event.at instanceof Date), "A restaurant lifecycle transition lacked a server timestamp.");
    await expectReject(updateOwnedRestaurantOrderStatus(owner.id, order.id, "PREPARING"), "A backward restaurant status transition was accepted.");
    assert((await Delivery.findOne({ orderId: order.id }).lean())?.assignmentStatus === "PENDING", "Rider assignment started before a rider was available or order was ready.");

    await CustomerCart.create({ customerId: customer.id, restaurantId: restaurant._id, items: [{ menuItemId: menuItem.id, quantity: 1 }] });
    await expectReject(createOwnedCustomerOrder(customer.id, { type: "PICKUP", paymentMethod: "COD", idempotencyKey: `workflow-order-${suffix}-pickup-cod` }), "Pickup checkout accepted COD.");
    const pickup = await createOwnedCustomerOrder(customer.id, { type: "PICKUP", paymentMethod: "STRIPE", idempotencyKey: `workflow-order-${suffix}-pickup` });
    assert(pickup.deliveryAddressSnapshot === null && await Delivery.countDocuments({ orderId: pickup.id }) === 0, "Pickup order incorrectly created a delivery record or address.");
    await expectReject(createOwnedCustomerOrder(customer.id, { type: "PICKUP", deliveryLocation: customerCoordinates, paymentMethod: "STRIPE", idempotencyKey: `workflow-pickup-location-${suffix}` }), "Pickup checkout accepted delivery coordinates.");

    await clearCustomerCart(customer.id);
    await CustomerCart.create({ customerId: customer.id, restaurantId: restaurant._id, items: [{ menuItemId: unavailableItem.id, quantity: 1 }] });
    await expectReject(createOwnedCustomerOrder(customer.id, { type: "PICKUP", paymentMethod: "STRIPE", idempotencyKey: `workflow-order-${suffix}-unavailable` }), "Checkout accepted an unavailable menu item.");
    await clearCustomerCart(customer.id);
    await expectReject(createOwnedCustomerOrder(customer.id, { type: "PICKUP", paymentMethod: "STRIPE", idempotencyKey: `workflow-order-${suffix}-empty` }), "Checkout accepted an empty cart.");

    console.log("Ordering workflow checks passed: approved and cuisine-filtered discovery, owner-scoped menu, availability, persistent single-restaurant cart, server pricing, address ownership/snapshot, idempotency, pickup/delivery separation, customer privacy, and READY-gated assignment.");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Ordering workflow checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

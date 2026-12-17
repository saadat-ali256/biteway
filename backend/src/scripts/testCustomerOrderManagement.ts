import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { CustomerCart } from "../models/CustomerCart";
import { Delivery } from "../models/Delivery";
import { DeliveryHistory } from "../models/DeliveryHistory";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { getCustomerCart } from "../services/customerCartService";
import {
  getCustomerOrderDetails,
  getCustomerOrderSummary,
  getCustomerOrderTimeline,
  listCustomerOrders,
  reorderCustomerOrder
} from "../services/customerOrderManagementService";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(operation: Promise<unknown>, message: string): Promise<void> {
  try { await operation; } catch { return; }
  throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Customer order management tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  const dbName = `food_delivery_order_management_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([CustomerCart.init(), Delivery.init(), DeliveryHistory.init(), MenuItem.init(), Order.init()]);
    const suffix = randomBytes(5).toString("hex");
    const [customer, otherCustomer, owner] = await Promise.all([
      User.create({ name: "Order History Customer", email: `order-history-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Other Order History Customer", email: `order-history-other-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true }),
      User.create({ name: "Order History Owner", email: `order-history-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true })
    ]);
    const restaurant = await Restaurant.create({ ownerId: owner._id, name: "History Kitchen", address: "History Street", status: "APPROVED" });
    const item = await MenuItem.create({ restaurantId: restaurant._id, name: "Current recipe", price: 950, isAvailable: true, discountPercent: 30 });
    const unavailableItem = await MenuItem.create({ restaurantId: restaurant._id, name: "Retired recipe", price: 700, isAvailable: false });

    const first = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "DELIVERY",
      status: "READY",
      items: [
        { menuItemId: item._id, itemName: "Original recipe", unitPrice: 500, discountPercent: 30, quantity: 2, lineTotal: 1000 },
        { menuItemId: unavailableItem._id, itemName: "Retired recipe", unitPrice: 700, quantity: 1, lineTotal: 700 }
      ],
      subtotal: 1700,
      deliveryFee: 0,
      paymentMethod: "COD",
      paymentStatus: "PENDING",
      deliveryAddressSnapshot: { label: "HOME", recipientName: "History Customer", city: "Test", streetAddress: "1 Order Road" }
    });
    await Delivery.create({
      orderId: first._id,
      restaurantId: restaurant._id,
      customerId: customer._id,
      deliveryStatus: "OUT_FOR_DELIVERY",
      assignmentStatus: "PENDING",
      isActive: true,
      deliveryAddressSnapshot: { label: "HOME", recipientName: "History Customer", city: "Test", streetAddress: "1 Order Road" }
    });
    const delivery = await Delivery.findOne({ orderId: first._id });
    assert(delivery, "Delivery record was not created for history test.");
    await DeliveryHistory.create({
      deliveryId: delivery._id,
      orderId: first._id,
      previousStatus: "PICKED_UP",
      newStatus: "OUT_FOR_DELIVERY",
      actorId: customer._id,
      actorRole: "SYSTEM",
      at: new Date("2026-01-02T03:04:05.000Z")
    });

    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await Order.create({
      customerId: customer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "PLACED",
      items: [{ menuItemId: item._id, itemName: "Current recipe", unitPrice: 950, quantity: 1, lineTotal: 950 }],
      subtotal: 950,
      deliveryFee: 0,
      paymentMethod: "COD",
      paymentStatus: "PENDING"
    });
    await Order.create({
      customerId: otherCustomer._id,
      restaurantId: restaurant._id,
      type: "PICKUP",
      status: "PLACED",
      items: [{ menuItemId: item._id, itemName: "Current recipe", unitPrice: 950, quantity: 1, lineTotal: 950 }],
      subtotal: 950,
      deliveryFee: 0,
      paymentMethod: "COD"
    });

    const firstPage = await listCustomerOrders(customer.id, { page: "1", limit: "1" });
    assert(firstPage.orders.length === 1 && firstPage.orders[0].id === second.id, "History did not return newest orders first.");
    assert(firstPage.pagination.total === 2 && firstPage.pagination.hasNextPage, "History pagination metadata is incorrect.");
    const deliveredFilter = await listCustomerOrders(customer.id, { page: "1", limit: "10", type: "DELIVERY" });
    assert(deliveredFilter.orders.length === 1 && deliveredFilter.orders[0].delivery?.status === "OUT_FOR_DELIVERY", "Order type filtering or delivery summary failed.");
    assert((await listCustomerOrders(otherCustomer.id, { page: "1", limit: "10" })).orders.length === 1, "Order history was not scoped to its customer.");
    assert((await listCustomerOrders(owner.id, { page: "1", limit: "10" })).orders.length === 0, "A non-customer received another user's order history.");
    assert((await getCustomerOrderSummary(customer.id)).counts.active === 2, "Customer dashboard active-order summary is incorrect.");
    assert((await listCustomerOrders(new mongoose.Types.ObjectId().toString(), {})).orders.length === 0, "Empty order history was not supported.");
    await expectReject(listCustomerOrders(customer.id, { page: "0" }), "Invalid page number was accepted.");
    await expectReject(getCustomerOrderDetails(customer.id, "invalid-order-id"), "Invalid order ID was accepted.");
    await expectReject(getCustomerOrderDetails(otherCustomer.id, first.id), "Cross-customer order detail access was accepted.");

    const detail = await getCustomerOrderDetails(customer.id, first.id);
    assert(detail.deliveryAddressSnapshot?.streetAddress === "1 Order Road", "Customer order details omitted its own address snapshot.");
    assert(detail.paymentStatus === "PENDING" && detail.items[0].unitPrice === 500 && detail.items[0].discountPercent === 30, "Order details did not return payment and immutable item snapshots.");
    assert(detail.timeline.some((event) => event.key === "PLACED" && event.at), "Order placed timestamp was omitted.");
    const onTheWay = detail.timeline.find((event) => event.key === "OUT_FOR_DELIVERY");
    assert(onTheWay?.state === "CURRENT" && onTheWay.at?.toISOString() === "2026-01-02T03:04:05.000Z", "Recorded delivery timeline event was omitted or changed.");
    assert(detail.timeline.some((event) => event.key === "READY" && event.at === null), "An unrecorded restaurant-stage timestamp was fabricated.");
    assert(detail.timeline.some((event) => event.key === "DELIVERED" && event.state === "UPCOMING" && event.at === null), "Future delivery progress was not represented without a fabricated timestamp.");
    assert(detail.delivery?.rider === null, "Rider data was exposed before assignment.");
    await expectReject(getCustomerOrderTimeline(otherCustomer.id, first.id), "Cross-customer timeline access was accepted.");

    const reorder = await reorderCustomerOrder(customer.id, first.id);
    assert(reorder.addedItems.length === 1 && reorder.addedItems[0].name === "Current recipe", "Reorder did not add the currently available menu item.");
    assert(reorder.unavailableItems.length === 1 && reorder.unavailableItems[0].itemName === "Retired recipe", "Unavailable historical item was not reported.");
    const cart = await getCustomerCart(customer.id);
    assert(
      cart.items.length === 1 &&
      cart.items[0].originalUnitPrice === 950 &&
      cart.items[0].unitPrice === 665 &&
      cart.items[0].itemDiscountCents === 570 &&
      cart.items[0].quantity === 2 &&
      cart.items[0].discountPercent === 30,
      "Reorder did not use today's price, preserve original quantity, and apply the configured 30% item discount."
    );
    await expectReject(reorderCustomerOrder(otherCustomer.id, first.id), "Another customer reordered this order.");

    const otherRestaurant = await Restaurant.create({ ownerId: owner._id, name: "Second Kitchen", address: "Other Street", status: "ACTIVE" });
    const otherItem = await MenuItem.create({ restaurantId: otherRestaurant._id, name: "Other recipe", price: 400, isAvailable: true });
    await CustomerCart.updateOne({ customerId: customer._id }, { $set: { restaurantId: otherRestaurant._id, items: [{ menuItemId: otherItem._id, quantity: 1 }] } });
    await expectReject(reorderCustomerOrder(customer.id, first.id), "Reorder mixed a different restaurant into the existing cart.");
    const unchangedCart = await CustomerCart.findOne({ customerId: customer._id }).lean();
    assert(unchangedCart && unchangedCart.restaurantId?.toString() === otherRestaurant.id && unchangedCart.items.length === 1, "Rejected cross-restaurant reorder mutated the cart.");

    console.log("Customer order management checks passed: ownership, newest-first pagination/filtering, empty history, dashboard counts, detail privacy, recorded timeline, current-price reorder, unavailable items, and single-restaurant cart protection.");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Customer order management checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

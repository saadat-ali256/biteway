import dotenv from "dotenv";
import mongoose from "mongoose";
import { randomBytes } from "node:crypto";
import { CustomerAddress } from "../models/CustomerAddress";
import { CustomerCart } from "../models/CustomerCart";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { Delivery } from "../models/Delivery";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import {
  createCustomerAddress,
  deleteCustomerAddress,
  setDefaultCustomerAddress,
  updateCustomerAddress
} from "../services/customerAddressService";
import { createOwnedCustomerOrder } from "../services/customerOrderCreationService";
import { getCustomerOrderTracking } from "../services/customerTrackingService";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectReject(operation: Promise<unknown>, message: string): Promise<void> {
  try {
    await operation;
  } catch {
    return;
  }
  throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Customer address tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) throw new Error("Local MongoDB required.");

  const dbName = `food_delivery_address_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  try {
    await mongoose.connect(uri, { dbName });
    await Promise.all([CustomerAddress.init(), CustomerCart.init(), MenuItem.init(), Order.init(), Delivery.init()]);
    const suffix = randomBytes(5).toString("hex");
    const customer = await User.create({ name: "Address Test Customer", email: `address-customer-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const other = await User.create({ name: "Address Test Other", email: `address-other-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true });
    const owner = await User.create({ name: "Address Test Owner", email: `address-owner-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true });
    const restaurant = await Restaurant.create({ ownerId: owner._id, name: "Address Test Kitchen", address: "100 Restaurant Street", status: "ACTIVE" });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: "Address Test Meal",
      price: 2500,
      isAvailable: true,
      approvalStatus: "APPROVED",
      priceStatus: "VERIFIED",
      priceApprovalStatus: "APPROVED"
    });

    const addressBody = {
      label: "HOME",
      recipientName: "Address Test Recipient",
      phone: "+15550001234",
      country: "United States",
      city: "Test City",
      area: "Test Area",
      streetAddress: "200 Delivery Street",
      building: "Building 10",
      apartment: "Apt 20",
      postalCode: "10001",
      deliveryInstructions: "Leave with reception.",
      isDefault: true
    };
    const address = await createCustomerAddress(customer.id, addressBody);
    assert(address.isDefault && address.customerId.toString() === customer.id, "Address creation or ownership failed.");
    const second = await createCustomerAddress(customer.id, { ...addressBody, label: "WORK", isDefault: true });
    assert(!(await CustomerAddress.findById(address.id))?.isDefault || (await CustomerAddress.findById(second.id))?.isDefault, "Default address transition was incorrect.");
    const addressWithoutCityCountry = await createCustomerAddress(customer.id, {
      ...addressBody,
      label: "CUSTOM",
      customLabel: "Parents",
      city: "",
      country: "",
      isDefault: false
    });
    assert(!addressWithoutCityCountry.city && !addressWithoutCityCountry.country, "Optional city or country was stored as a required value.");
    await createCustomerAddress(customer.id, { ...addressBody, label: "CUSTOM", customLabel: "Office", isDefault: false });
    await createCustomerAddress(customer.id, { ...addressBody, label: "CUSTOM", customLabel: "Other", isDefault: false });
    await expectReject(
      createCustomerAddress(customer.id, { ...addressBody, label: "CUSTOM", customLabel: "Sixth", isDefault: false }),
      "A sixth saved address was accepted."
    );

    await expectReject(
      updateCustomerAddress(other.id, address.id, { ...addressBody, city: "Unauthorized" }),
      "Customer updated another customer's address."
    );
    await expectReject(
      createCustomerAddress(customer.id, { ...addressBody, phone: "1" }),
      "Invalid address data was accepted."
    );

    const updated = await updateCustomerAddress(customer.id, address.id, { ...addressBody, city: "Updated City", isDefault: false });
    assert(updated.city === "Updated City", "Address update did not persist.");
    await setDefaultCustomerAddress(customer.id, address.id);
    assert((await CustomerAddress.findById(address.id))?.isDefault, "Default address selection failed.");

    await CustomerCart.create({ customerId: customer.id, restaurantId: restaurant._id, items: [{ menuItemId: menuItem._id, quantity: 1 }] });
    const orderResult = await createOwnedCustomerOrder(customer.id, {
      addressId: address.id,
      type: "DELIVERY",
      paymentMethod: "COD",
      idempotencyKey: `address-order-${suffix}-delivery`
    });
    const order = await Order.findById(orderResult.id);
    const delivery = await Delivery.findOne({ orderId: order!._id });
    assert(order?.deliveryAddressSnapshot?.recipientName === "Address Test Recipient", "Order address snapshot was not created.");
    assert(delivery?.deliveryAddressSnapshot?.streetAddress === "200 Delivery Street", "Delivery address snapshot was not created.");

    await updateCustomerAddress(customer.id, address.id, { ...addressBody, streetAddress: "999 Changed Street", city: "Changed City", isDefault: true });
    await deleteCustomerAddress(customer.id, address.id);
    const unchangedOrder = await Order.findById(orderResult.id).lean();
    const unchangedDelivery = await Delivery.findOne({ orderId: orderResult.id }).lean();
    assert(unchangedOrder?.deliveryAddressSnapshot?.streetAddress === "200 Delivery Street", "Saved address modification changed an order snapshot.");
    assert(unchangedDelivery?.deliveryAddressSnapshot?.streetAddress === "200 Delivery Street", "Saved address modification changed a delivery snapshot.");
    assert(await CustomerAddress.findById(address.id) === null, "Address deletion failed.");

    await expectReject(
      Order.updateOne({ _id: orderResult.id }, { $set: { deliveryAddressSnapshot: { streetAddress: "Direct Mutation Attempt" } } }),
      "Direct order snapshot update was allowed."
    );

    await expectReject(
      CustomerCart.create({ customerId: customer.id, restaurantId: restaurant._id, items: [{ menuItemId: menuItem._id, quantity: 1 }] }).then(() =>
      createOwnedCustomerOrder(customer.id, {
        addressId: address.id,
        type: "DELIVERY",
        paymentMethod: "COD",
        idempotencyKey: `address-order-${suffix}-deleted`
      })),
      "Deleted address was accepted for order creation."
    );
    await CustomerCart.deleteOne({ customerId: customer.id });
    await expectReject(
      getCustomerOrderTracking(other.id, orderResult.id),
      "Customer accessed another customer's order tracking."
    );
    const tracking = await getCustomerOrderTracking(customer.id, orderResult.id);
    assert(tracking.deliveryAddress?.streetAddress === "200 Delivery Street", "Customer tracking did not return the owned immutable snapshot.");

    await CustomerCart.create({ customerId: customer.id, restaurantId: restaurant._id, items: [{ menuItemId: menuItem._id, quantity: 2 }] });
    await expectReject(
      createOwnedCustomerOrder(customer.id, {
        type: "PICKUP",
        paymentMethod: "COD",
        idempotencyKey: `address-order-${suffix}-pickup-cod`
      }),
      "Pickup checkout accepted COD instead of advance card payment."
    );
    process.env.STRIPE_SECRET_KEY = "sk_test_synthetic_address_key";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_synthetic_address_secret";
    const pickupOrder = await createOwnedCustomerOrder(customer.id, {
      type: "PICKUP",
      paymentMethod: "STRIPE",
      idempotencyKey: `address-order-${suffix}-pickup`
    });
    const pickupOrderRecord = await Order.findById(pickupOrder.id).lean() as any;
    assert(!pickupOrderRecord?.deliveryAddressSnapshot || Object.keys(pickupOrderRecord.deliveryAddressSnapshot).length === 0, "Pickup order received a delivery address snapshot.");
    await expectReject(
      getCustomerOrderTracking(other.id, pickupOrder.id),
      "Customer accessed another customer's pickup order."
    );

    console.log("Customer address integration checks passed: CRUD, ownership, default selection, order snapshots, immutability, pickup isolation, and customer tracking.");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
    }
  }
}

run().catch((error: unknown) => {
  console.error("Customer address integration checks failed:", error instanceof Error ? error.message : "Unknown error.");
  process.exitCode = 1;
});

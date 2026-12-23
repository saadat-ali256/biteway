import dotenv from "dotenv";
import mongoose from "mongoose";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import app from "../app";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { Coupon } from "../models/Coupon";
import { CustomerAddress } from "../models/CustomerAddress";
import { MenuItem } from "../models/MenuItem";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { ACCESS_COOKIE, CSRF_COOKIE } from "../utils/authCookies";
import { createAccessToken } from "../utils/authTokens";

dotenv.config();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function run(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is required.");
  if (process.env.NODE_ENV === "production") throw new Error("Customization tests refuse production.");
  const host = new URL(uri).hostname.toLowerCase();
  if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
    throw new Error("Customization tests require local MongoDB.");
  }

  process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(48).toString("base64url");
  process.env.OTP_HASH_SECRET = process.env.OTP_HASH_SECRET || randomBytes(48).toString("base64url");
  const dbName = `food_delivery_customization_test_${process.pid}_${randomBytes(6).toString("hex")}`;
  let httpServer: Server | undefined;

  try {
    await mongoose.connect(uri, { dbName });
    const suffix = randomBytes(4).toString("hex");
    const [owner1, owner2, customer, admin] = await Promise.all([
      User.create({ name: "Owner One", email: `cust-o1-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Owner Two", email: `cust-o2-${suffix}@example.test`, role: "RESTAURANT_OWNER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Burger Lover", email: `cust-c-${suffix}@example.test`, role: "CUSTOMER", status: "ACTIVE", emailVerified: true, tokenVersion: 0 }),
      User.create({ name: "Super Admin", email: `cust-a-${suffix}@example.test`, role: "SUPER_ADMIN", status: "ACTIVE", emailVerified: true, tokenVersion: 0 })
    ]);

    const [rest1, rest2] = await Promise.all([
      Restaurant.create({
        ownerId: owner1._id,
        name: "Teal Grill House",
        address: "100 Main Blvd",
        status: "APPROVED",
        isAvailable: true,
        location: { type: "Point", coordinates: [74.35, 31.52] }
      }),
      Restaurant.create({
        ownerId: owner2._id,
        name: "Competitor Diner",
        address: "200 Oak St",
        status: "APPROVED",
        isAvailable: true,
        location: { type: "Point", coordinates: [74.36, 31.53] }
      })
    ]);

    const [burger, fries, otherRestBurger] = await Promise.all([
      MenuItem.create({
        restaurantId: rest1._id,
        name: "Zinger Burger",
        description: "Crispy chicken fillet",
        category: "Burgers",
        price: 650,
        isAvailable: true,
        stockQuantity: 20,
        isSuggested: false,
        approvalStatus: "APPROVED",
        priceStatus: "VERIFIED",
        priceApprovalStatus: "APPROVED"
      }),
      MenuItem.create({
        restaurantId: rest1._id,
        name: "Loaded Fries",
        category: "Sides",
        price: 300,
        isAvailable: true,
        isSuggested: false,
        approvalStatus: "APPROVED",
        priceStatus: "VERIFIED",
        priceApprovalStatus: "APPROVED"
      }),
      MenuItem.create({
        restaurantId: rest2._id,
        name: "Other Burger",
        category: "Burgers",
        price: 700,
        isAvailable: true,
        isSuggested: false,
        approvalStatus: "APPROVED",
        priceStatus: "VERIFIED",
        priceApprovalStatus: "APPROVED"
      })
    ]);

    const address = await CustomerAddress.create({
      customerId: customer._id,
      label: "HOME",
      recipientName: "Burger Lover",
      phone: "+923001234567",
      country: "Pakistan",
      city: "Lahore",
      area: "Gulberg",
      streetAddress: "12 Canal Bank",
      isDefault: true
    });

    await Coupon.create({
      code: `SAVE10-${suffix.toUpperCase()}`,
      title: "10% Off All Items",
      discountType: "PERCENT",
      discountValue: 10,
      restaurantId: rest1._id,
      isActive: true,
      reviewStatus: "APPROVED",
      startsAt: new Date(Date.now() - 60_000),
      expiresAt: new Date(Date.now() + 86_400_000)
    });

    httpServer = createServer(app);
    await new Promise<void>((resolve) => httpServer!.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;

    const headersFor = (user: any) => {
      const token = createAccessToken(user.id, user.tokenVersion ?? 0);
      const csrf = randomBytes(16).toString("hex");
      return {
        "Content-Type": "application/json",
        "x-csrf-token": csrf,
        Cookie: `${ACCESS_COOKIE}=${token}; ${CSRF_COOKIE}=${csrf}`
      };
    };

    // 1. Restaurant Owner creates Size (Required SINGLE), Extra Toppings (MULTI, max 2), Sauces (Free option)
    const sizeRes = await fetch(`${baseUrl}/api/restaurant-owner/customizations`, {
      method: "POST",
      headers: headersFor(owner1),
      body: JSON.stringify({
        name: "Choose Size",
        categoryType: "SIZE_VARIANT",
        selectionType: "SINGLE",
        isRequired: true,
        minSelections: 1,
        maxSelections: 1,
        displayOrder: 1,
        isActive: true,
        menuItemIds: [burger._id.toString()],
        options: [
          { name: "Regular", priceCents: 0, isDefault: true, isAvailable: true, isActive: true },
          { name: "Large", priceCents: 100, isDefault: false, isAvailable: true, isActive: true }
        ]
      })
    });
    assert(sizeRes.status === 201, `Create Size group expected 201, got ${sizeRes.status}`);
    const sizeGroup = ((await sizeRes.json()) as any).data;
    const regularOptId = sizeGroup.options.find((o: any) => o.name === "Regular").id;
    const largeOptId = sizeGroup.options.find((o: any) => o.name === "Large").id;

    const toppingsRes = await fetch(`${baseUrl}/api/restaurant-owner/customizations`, {
      method: "POST",
      headers: headersFor(owner1),
      body: JSON.stringify({
        name: "Extra Toppings",
        categoryType: "TOPPING",
        selectionType: "MULTI",
        isRequired: false,
        minSelections: 0,
        maxSelections: 2,
        displayOrder: 2,
        isActive: true,
        menuItemIds: [burger._id.toString(), fries._id.toString()],
        options: [
          { name: "Extra Cheese", priceCents: 80, isDefault: false, isAvailable: true, isActive: true },
          { name: "Extra Patty", priceCents: 180, isDefault: false, isAvailable: true, isActive: true },
          { name: "Jalapeños", priceCents: 40, isDefault: false, isAvailable: true, isActive: true },
          { name: "Out Of Stock Bacon", priceCents: 200, isDefault: false, isAvailable: false, isActive: true }
        ]
      })
    });
    assert(toppingsRes.status === 201, "Create Extra Toppings expected 201");
    const toppingsGroup = ((await toppingsRes.json()) as any).data;
    const cheeseOptId = toppingsGroup.options.find((o: any) => o.name === "Extra Cheese").id;
    const pattyOptId = toppingsGroup.options.find((o: any) => o.name === "Extra Patty").id;
    const jalapenosOptId = toppingsGroup.options.find((o: any) => o.name === "Jalapeños").id;
    const oosOptId = toppingsGroup.options.find((o: any) => o.name === "Out Of Stock Bacon").id;

    const sauceRes = await fetch(`${baseUrl}/api/restaurant-owner/customizations`, {
      method: "POST",
      headers: headersFor(owner1),
      body: JSON.stringify({
        name: "Sauces",
        categoryType: "SAUCE",
        selectionType: "MULTI",
        isRequired: false,
        minSelections: 0,
        maxSelections: 2,
        displayOrder: 3,
        isActive: true,
        menuItemIds: [burger._id.toString()],
        options: [
          { name: "Garlic Mayo", priceCents: 0, isDefault: false, isAvailable: true, isActive: true }
        ]
      })
    });
    assert(sauceRes.status === 201, "Create Sauces expected 201");
    const sauceGroup = ((await sauceRes.json()) as any).data;
    const garlicMayoOptId = sauceGroup.options[0].id;

    // 2. Cross-owner authorization check
    const crossEdit = await fetch(`${baseUrl}/api/restaurant-owner/customizations/${sizeGroup.id}`, {
      method: "PATCH",
      headers: headersFor(owner2),
      body: JSON.stringify({ name: "Hijacked" })
    });
    assert(crossEdit.status === 404 || crossEdit.status === 403, `Cross-owner edit must be rejected, got ${crossEdit.status}`);

    const crossAttach = await fetch(`${baseUrl}/api/restaurant-owner/menu/${otherRestBurger._id.toString()}`, {
      method: "PATCH",
      headers: headersFor(owner2),
      body: JSON.stringify({ customizationGroupIds: [sizeGroup.id] })
    });
    assert(crossAttach.status === 403, `Attaching another restaurant's group must return 403, got ${crossAttach.status}`);

    // 3. Public Menu DTO check
    const pubMenu = await (await fetch(`${baseUrl}/api/restaurants/${rest1._id}/menu`)).json() as any;
    const pubBurger = pubMenu.data.items.find((i: any) => i.id === burger._id.toString());
    assert(pubBurger.isCustomizable === true && pubBurger.hasVariableVariantPricing === true && pubBurger.startingPriceCents === 650, "Public burger must expose startingPriceCents=650 & hasVariableVariantPricing=true");
    assert(pubBurger.customizationGroups.length === 3, "Public burger should list 3 attached groups");

    // 4. Reject invalid selections & price tampering attempts
    const missingRequired = await fetch(`${baseUrl}/api/customer/cart/items`, {
      method: "POST",
      headers: headersFor(customer),
      body: JSON.stringify({
        menuItemId: burger._id.toString(),
        quantity: 1,
        selections: [{ groupId: toppingsGroup.id, optionId: cheeseOptId }]
      })
    });
    assert(missingRequired.status === 400, "Missing required Size must return 400");

    const maxExceeded = await fetch(`${baseUrl}/api/customer/cart/items`, {
      method: "POST",
      headers: headersFor(customer),
      body: JSON.stringify({
        menuItemId: burger._id.toString(),
        quantity: 1,
        selections: [
          { groupId: sizeGroup.id, optionId: regularOptId },
          { groupId: toppingsGroup.id, optionId: cheeseOptId },
          { groupId: toppingsGroup.id, optionId: pattyOptId },
          { groupId: toppingsGroup.id, optionId: jalapenosOptId }
        ]
      })
    });
    assert(maxExceeded.status === 400, "Exceeding maxSelections must return 400");

    const oosRejected = await fetch(`${baseUrl}/api/customer/cart/items`, {
      method: "POST",
      headers: headersFor(customer),
      body: JSON.stringify({
        menuItemId: burger._id.toString(),
        quantity: 1,
        selections: [
          { groupId: sizeGroup.id, optionId: regularOptId },
          { groupId: toppingsGroup.id, optionId: oosOptId }
        ]
      })
    });
    assert(oosRejected.status === 409, "Out-of-stock option must return 409");

    // 5. Smart Cart merging identical configs vs keeping different configs separate
    const addLarge1 = await fetch(`${baseUrl}/api/customer/cart/items`, {
      method: "POST",
      headers: headersFor(customer),
      body: JSON.stringify({
        menuItemId: burger._id.toString(),
        quantity: 1,
        selections: [
          { groupId: sizeGroup.id, optionId: largeOptId },
          { groupId: toppingsGroup.id, optionId: cheeseOptId },
          { groupId: toppingsGroup.id, optionId: pattyOptId },
          { groupId: sauceGroup.id, optionId: garlicMayoOptId }
        ],
        specialInstructions: "Extra crispy"
      })
    });
    assert(addLarge1.status === 200, "First customized burger add should succeed");
    const cart1 = ((await addLarge1.json()) as any).data;
    assert(cart1.items.length === 1 && cart1.items[0].unitPrice === 1010, `Expected 650+100+80+180+0 = 1010, got ${cart1.items[0].unitPrice}`);

    const addLargeDuplicate = await fetch(`${baseUrl}/api/customer/cart/items`, {
      method: "POST",
      headers: headersFor(customer),
      body: JSON.stringify({
        menuItemId: burger._id.toString(),
        quantity: 1,
        selections: [
          { groupId: sauceGroup.id, optionId: garlicMayoOptId },
          { groupId: toppingsGroup.id, optionId: pattyOptId },
          { groupId: sizeGroup.id, optionId: largeOptId },
          { groupId: toppingsGroup.id, optionId: cheeseOptId }
        ],
        specialInstructions: "Extra crispy"
      })
    });
    const cart2 = ((await addLargeDuplicate.json()) as any).data;
    assert(cart2.items.length === 1 && cart2.items[0].quantity === 2, "Identical customization config must merge into 1 cart line with qty=2");

    const addRegularDifferent = await fetch(`${baseUrl}/api/customer/cart/items`, {
      method: "POST",
      headers: headersFor(customer),
      body: JSON.stringify({
        menuItemId: burger._id.toString(),
        quantity: 1,
        selections: [{ groupId: sizeGroup.id, optionId: regularOptId }]
      })
    });
    const cart3 = ((await addRegularDifferent.json()) as any).data;
    assert(cart3.items.length === 2, "Different customization config on same menuItemId must remain separate cart line");
    const regLineId = cart3.items[1].lineId;

    // 6. Edit customization in cart
    const editReg = await fetch(`${baseUrl}/api/customer/cart/items/${regLineId}`, {
      method: "PATCH",
      headers: headersFor(customer),
      body: JSON.stringify({
        quantity: 1,
        selections: [
          { groupId: sizeGroup.id, optionId: regularOptId },
          { groupId: toppingsGroup.id, optionId: jalapenosOptId }
        ]
      })
    });
    assert(editReg.status === 200, "Edit cart customization expected 200");
    const cartEdited = ((await editReg.json()) as any).data;
    assert(cartEdited.items.find((i: any) => i.lineId === regLineId).unitPrice === 690, "Edited line unit total should be 650+40=690");

    // 7. Stale price protection when restaurant updates option price before order confirmation
    const hikeRes = await fetch(`${baseUrl}/api/restaurant-owner/customizations/${toppingsGroup.id}`, {
      method: "PATCH",
      headers: headersFor(owner1),
      body: JSON.stringify({
        options: toppingsGroup.options.map((o: any) => ({
          id: o.id,
          name: o.name,
          priceCents: o.name === "Extra Cheese" ? 120 : o.priceCents,
          isDefault: o.isDefault,
          isAvailable: o.isAvailable,
          isActive: o.isActive
        }))
      })
    });
    assert(hikeRes.status === 200, "Price update expected 200");

    const staleCart = ((await (await fetch(`${baseUrl}/api/customer/cart`, { headers: headersFor(customer) })).json()) as any).data;
    assert(staleCart.hasPriceChanges === true && staleCart.priceChanges.length === 1, "Cart must detect price change from 1010 to 1050");

    const unconfirmedOrder = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: headersFor(customer),
      body: JSON.stringify({
        type: "DELIVERY",
        addressId: address._id.toString(),
        paymentMethod: "COD",
        confirmUpdatedPrices: false,
        idempotencyKey: `cust-stale-${suffix}`
      })
    });
    assert(unconfirmedOrder.status === 409, "Order placement must reject stale unconfirmed prices with 409");

    const confirmRes = await fetch(`${baseUrl}/api/customer/cart/confirm-prices`, {
      method: "POST",
      headers: headersFor(customer),
      body: "{}"
    });
    assert(confirmRes.status === 200, "Confirm updated prices should succeed");

    // 8. Place Order with coupon and verify authoritative snapshot
    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: headersFor(customer),
      body: JSON.stringify({
        type: "DELIVERY",
        addressId: address._id.toString(),
        paymentMethod: "COD",
        couponCode: `SAVE10-${suffix.toUpperCase()}`,
        confirmUpdatedPrices: true,
        idempotencyKey: `cust-order-${suffix}`
      })
    });
    assert(orderRes.status === 201, `Order placement expected 201, got ${orderRes.status}`);
    const order = ((await orderRes.json()) as any).data;
    // Subtotal = 2 * 1050 + 1 * 690 = 2100 + 690 = 2790; 10% coupon = 279; total = 2511
    assert(order.subtotal === 2790, `Expected subtotal 2790, got ${order.subtotal}`);
    assert(order.discountCents === 279, `Expected 10% discount 279, got ${order.discountCents}`);
    assert(order.total === 2511, `Expected total 2511, got ${order.total}`);
    assert(order.items[0].basePriceCents === 650 && order.items[0].customizationTotalCents === 400, "Order item 0 snapshot must record basePriceCents & customizationTotalCents");

    // 9. Future menu price hike does NOT mutate historical order snapshot across Customer / Restaurant / Admin
    await MenuItem.updateOne({ _id: burger._id }, { $set: { price: 999 } });
    const [custOrdJson, ownerOrdersJson, adminOrdJson] = await Promise.all([
      fetch(`${baseUrl}/api/orders/${order.id}`, { headers: headersFor(customer) }).then((r) => r.json()) as Promise<any>,
      fetch(`${baseUrl}/api/restaurant-owner/orders`, { headers: headersFor(owner1) }).then((r) => r.json()) as Promise<any>,
      fetch(`${baseUrl}/api/admin/orders/${order.id}`, { headers: headersFor(admin) }).then((r) => r.json()) as Promise<any>
    ]);
    assert(custOrdJson.data.subtotal === 2790 && custOrdJson.data.items[0].basePriceCents === 650, "Customer historical order must remain immutable");
    const ownerOrd = ownerOrdersJson.data.find((o: any) => o.id === order.id);
    assert(ownerOrd?.subtotal === 2790 && ownerOrd.items[0].selectedOptions.length === 4, "Restaurant order must match exact historical snapshot");
    assert(adminOrdJson.data.subtotal === 2790 && adminOrdJson.data.items[0].customizationTotalCents === 400, "Admin order must match exact historical snapshot");

    // 10. Super Admin customization oversight & moderation
    const adminCustList = await (await fetch(`${baseUrl}/api/admin/customizations?search=Extra`, { headers: headersFor(admin) })).json() as any;
    assert(adminCustList.data.groups.some((g: any) => g.id === toppingsGroup.id && g.pricingHistory.length >= 2), "Admin oversight must list customization group & pricing history");

    const disableOptRes = await fetch(`${baseUrl}/api/admin/customizations/${toppingsGroup.id}/options/${jalapenosOptId}/status`, {
      method: "PATCH",
      headers: headersFor(admin),
      body: JSON.stringify({ disabled: true, reason: "Ingredient recalled by supplier" })
    });
    assert(disableOptRes.status === 200, "Admin option disable must return 200");
    const auditEntry = await AdminAuditLog.findOne({ entityType: "CUSTOMIZATION_GROUP", entityId: toppingsGroup.id }).lean();
    assert(Boolean(auditEntry), "Admin option moderation must record AdminAuditLog");

    // Customer cannot add admin-disabled option
    const addDisabledOpt = await fetch(`${baseUrl}/api/customer/cart/items`, {
      method: "POST",
      headers: headersFor(customer),
      body: JSON.stringify({
        menuItemId: burger._id.toString(),
        quantity: 1,
        selections: [
          { groupId: sizeGroup.id, optionId: regularOptId },
          { groupId: toppingsGroup.id, optionId: jalapenosOptId }
        ]
      })
    });
    assert(addDisabledOpt.status === 409, `Admin-disabled option must return 409 when ordered, got ${addDisabledOpt.status}`);

    // Prevent unused Order lint warning
    assert(await Order.countDocuments({ _id: order.id }) === 1, "Order persisted cleanly");

    console.log("PASS: Full product customization, pricing, security, smart cart, immutable snapshots, coupon, and Super Admin moderation workflow succeeded.");
  } finally {
    if (httpServer) await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect().catch(() => undefined);
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});

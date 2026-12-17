import type { QueryFilter, Types } from "mongoose";
import { AdminAuditLog } from "../models/AdminAuditLog";
import { CustomerAddress } from "../models/CustomerAddress";
import { Delivery } from "../models/Delivery";
import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";
import { AdminCustomerError } from "../utils/adminCustomerErrors";
import { payableAmount } from "./paymentService";
import { disconnectNotificationUser } from "./notificationSocket";
import type { AdminCustomerListQuery, CustomerAccountStatus, CustomerStatusTransition } from "../validation/adminCustomerValidation";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pagination(page: number, limit: number, total: number) {
  const totalPages = Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1
  };
}

export async function listAdminCustomers(input: AdminCustomerListQuery) {
  const filter: QueryFilter<unknown> = { role: "CUSTOMER" };
  if (input.status) filter.status = input.status;
  if (input.emailVerified !== undefined) filter.emailVerified = input.emailVerified;
  if (input.fromDate || input.toDateExclusive) {
    filter.createdAt = {
      ...(input.fromDate ? { $gte: input.fromDate } : {}),
      ...(input.toDateExclusive ? { $lt: input.toDateExclusive } : {})
    };
  }
  if (input.search) {
    const expression = new RegExp(escapeRegex(input.search), "i");
    filter.$or = [{ name: expression }, { email: expression }, { phone: expression }];
  }

  const sortDirection = input.sortOrder === "asc" ? 1 : -1;
  const sort = { [input.sortBy]: sortDirection, _id: sortDirection } as Record<string, 1 | -1>;
  const [customers, total, totalCustomers, verifiedCustomers, activeCustomers, suspendedCustomers, recentCustomers] = await Promise.all([
    User.find(filter)
      .select("name email phone status emailVerified createdAt")
      .sort(sort)
      .skip((input.page - 1) * input.limit)
      .limit(input.limit)
      .lean(),
    User.countDocuments(filter),
    User.countDocuments({ role: "CUSTOMER" }),
    User.countDocuments({ role: "CUSTOMER", emailVerified: true }),
    User.countDocuments({ role: "CUSTOMER", status: "ACTIVE" }),
    User.countDocuments({ role: "CUSTOMER", status: "SUSPENDED" }),
    User.countDocuments({ role: "CUSTOMER", createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } })
  ]);
  const customerIds = customers.map((customer) => customer._id);
  const orderTotals = customerIds.length ? await Order.aggregate([
    { $match: { customerId: { $in: customerIds } } },
    { $group: {
      _id: "$customerId",
      orderCount: { $sum: 1 },
      totalOrderValueCents: { $sum: { $add: ["$subtotal", { $ifNull: ["$deliveryFee", 0] }] } }
    } }
  ]) : [];
  const totalsByCustomer = new Map(orderTotals.map((item) => [item._id.toString(), item]));
  return {
    customers: customers.map((customer) => {
      const totals = totalsByCustomer.get(customer._id.toString());
      return {
        id: customer._id.toString(),
        name: customer.name,
        email: customer.email,
        phone: customer.phone ?? null,
        status: customer.status as CustomerAccountStatus,
        emailVerified: customer.emailVerified,
        createdAt: customer.createdAt,
        orderCount: totals?.orderCount ?? 0,
        totalOrderValueCents: totals?.totalOrderValueCents ?? 0
      };
    }),
    pagination: pagination(input.page, input.limit, total),
    summary: {
      total: totalCustomers,
      verified: verifiedCustomers,
      unverified: totalCustomers - verifiedCustomers,
      active: activeCustomers,
      suspended: suspendedCustomers,
      recentlyRegistered: recentCustomers
    }
  };
}

export async function getAdminCustomerDetails(customerId: string) {
  const customer = await User.findOne({ _id: customerId, role: "CUSTOMER" })
    .select("name email phone status emailVerified createdAt")
    .lean();
  if (!customer) throw new AdminCustomerError(404, "NOT_FOUND", "Customer was not found.");

  const [addresses, orderSummary, recentActivity] = await Promise.all([
    CustomerAddress.find({ customerId: customer._id })
      .select("label customLabel recipientName country city area streetAddress building apartment postalCode isDefault createdAt")
      .sort({ isDefault: -1, createdAt: -1 })
      .lean(),
    Order.aggregate([
      { $match: { customerId: customer._id } },
      { $group: {
        _id: null,
        orderCount: { $sum: 1 },
        totalOrderValueCents: { $sum: { $add: ["$subtotal", { $ifNull: ["$deliveryFee", 0] }] } }
      } }
    ]),
    AdminAuditLog.find({ entityType: "CUSTOMER", entityId: customer._id.toString() })
      .select("action at reason")
      .sort({ at: -1 })
      .limit(10)
      .lean()
  ]);

  const totals = orderSummary[0];
  return {
    customer: {
      id: customer._id.toString(),
      name: customer.name,
      email: customer.email,
      phone: customer.phone ?? null,
      status: customer.status as CustomerAccountStatus,
      emailVerified: customer.emailVerified,
      createdAt: customer.createdAt
    },
    addresses: addresses.map((address) => ({
      id: address._id.toString(),
      label: address.label,
      customLabel: address.customLabel ?? null,
      recipientName: address.recipientName,
      country: address.country,
      city: address.city,
      area: address.area ?? null,
      streetAddress: address.streetAddress,
      building: address.building ?? null,
      apartment: address.apartment ?? null,
      postalCode: address.postalCode ?? null,
      isDefault: address.isDefault,
      createdAt: address.createdAt
    })),
    orderSummary: {
      orderCount: totals?.orderCount ?? 0,
      totalOrderValueCents: totals?.totalOrderValueCents ?? 0
    },
    recentActivity: recentActivity.map((entry) => ({
      action: entry.action,
      at: entry.at,
      reason: entry.reason ?? null
    }))
  };
}

export async function listAdminCustomerOrders(customerId: string, page: number, limit: number) {
  const customerExists = await User.exists({ _id: customerId, role: "CUSTOMER" });
  if (!customerExists) throw new AdminCustomerError(404, "NOT_FOUND", "Customer was not found.");

  const [orders, total] = await Promise.all([
    Order.find({ customerId })
      .select("restaurantId status type paymentStatus paymentMethod subtotal deliveryFee platformFeeCents taxCents discountCents createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Order.countDocuments({ customerId })
  ]);
  const orderIds = orders.map((order) => order._id);
  const restaurantIds = orders.map((order) => order.restaurantId);
  const [restaurants, deliveries] = await Promise.all([
    restaurantIds.length ? Restaurant.find({ _id: { $in: restaurantIds } }).select("name").lean() : [],
    orderIds.length ? Delivery.find({ orderId: { $in: orderIds }, isActive: true }).select("orderId deliveryStatus").lean() : []
  ]);
  const restaurantNames = new Map(restaurants.map((restaurant) => [restaurant._id.toString(), restaurant.name]));
  const deliveryStatuses = new Map(deliveries.map((delivery) => [delivery.orderId.toString(), delivery.deliveryStatus]));
  return {
    orders: orders.map((order) => ({
      id: order._id.toString(),
      orderReference: order._id.toString().slice(-8).toUpperCase(),
      restaurantName: restaurantNames.get(order.restaurantId.toString()) ?? "Restaurant unavailable",
      status: order.status,
      type: order.type,
      paymentStatus: order.paymentStatus ?? "PENDING",
      paymentMethod: order.paymentMethod,
      totalCents: payableAmount(order),
      deliveryStatus: deliveryStatuses.get(order._id.toString()) ?? null,
      createdAt: order.createdAt
    })),
    pagination: pagination(page, limit, total)
  };
}

export async function updateAdminCustomerStatus(
  customerId: string,
  administratorId: Types.ObjectId,
  status: CustomerStatusTransition,
  reason?: string
) {
  const customer = await User.findOne({ _id: customerId, role: "CUSTOMER" }).select("+tokenVersion status").lean();
  if (!customer) throw new AdminCustomerError(404, "NOT_FOUND", "Customer was not found.");
  if (customer.status === status) {
    throw new AdminCustomerError(409, "INVALID_STATUS_TRANSITION", `Customer is already ${status.toLowerCase()}.`, ["status"]);
  }
  if (customer.status !== "ACTIVE" && customer.status !== "SUSPENDED") {
    throw new AdminCustomerError(409, "INVALID_STATUS_TRANSITION", "Customer account cannot be changed from its current status.", ["status"]);
  }

  const at = new Date();
  const action = status === "SUSPENDED" ? "CUSTOMER_SUSPEND" : "CUSTOMER_REACTIVATE";
  const audit = await AdminAuditLog.create({
    administratorId,
    action,
    entityType: "CUSTOMER",
    entityId: customer._id.toString(),
    at,
    ...(reason ? { reason } : {}),
    metadata: { previousStatus: customer.status, status }
  });
  let updated: {
    _id: Types.ObjectId;
    name: string;
    email: string;
    phone?: string | null;
    status: string;
    emailVerified: boolean;
    createdAt: Date;
  } | null;
  try {
    updated = await User.findOneAndUpdate(
      { _id: customer._id, role: "CUSTOMER", status: customer.status, tokenVersion: customer.tokenVersion },
      { $set: { status }, ...(status === "SUSPENDED" ? { $inc: { tokenVersion: 1 } } : {}) },
      { new: true, runValidators: true }
    ).select("name email phone status emailVerified createdAt").lean();
  } catch (error) {
    await AdminAuditLog.deleteOne({ _id: audit._id });
    throw error;
  }
  if (!updated) {
    await AdminAuditLog.deleteOne({ _id: audit._id });
    throw new AdminCustomerError(409, "INVALID_STATUS_TRANSITION", "Customer status changed during this request.", ["status"]);
  }
  if (status === "SUSPENDED") disconnectNotificationUser(customer._id.toString());
  return {
    id: updated._id.toString(),
    name: updated.name,
    email: updated.email,
    phone: updated.phone ?? null,
    status: updated.status,
    emailVerified: updated.emailVerified,
    createdAt: updated.createdAt,
  };
}

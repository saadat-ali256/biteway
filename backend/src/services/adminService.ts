import { Order } from "../models/Order";
import { Restaurant } from "../models/Restaurant";
import { User } from "../models/User";

export interface AdminRecentActivity {
  id: string;
  type: "ORDER";
  status: string;
  orderType: "DELIVERY" | "PICKUP";
  createdAt: Date;
}

export interface AdminDashboardSummary {
  totalCustomers: number;
  totalRestaurantOwners: number;
  totalRiders: number;
  totalRestaurants: number;
  activeRestaurants: number;
  pendingRestaurants: number;
  totalOrders: number;
  recentActivity: AdminRecentActivity[];
}

export async function getDashboardSummary(): Promise<AdminDashboardSummary> {
  const [
    totalCustomers,
    totalRestaurantOwners,
    totalRiders,
    totalRestaurants,
    activeRestaurants,
    pendingRestaurants,
    totalOrders,
    recentOrders
  ] = await Promise.all([
    User.countDocuments({ role: "CUSTOMER" }),
    User.countDocuments({ role: "RESTAURANT_OWNER" }),
    User.countDocuments({ role: "RIDER" }),
    Restaurant.countDocuments(),
    Restaurant.countDocuments({ status: { $in: ["ACTIVE", "APPROVED"] } }),
    Restaurant.countDocuments({ status: "PENDING" }),
    Order.countDocuments(),
    Order.find().select("status type createdAt").sort({ createdAt: -1 }).limit(5).lean()
  ]);

  return {
    totalCustomers,
    totalRestaurantOwners,
    totalRiders,
    totalRestaurants,
    activeRestaurants,
    pendingRestaurants,
    totalOrders,
    recentActivity: recentOrders.map((order) => ({
      id: String(order._id),
      type: "ORDER",
      status: order.status,
      orderType: order.type,
      createdAt: order.createdAt
    }))
  };
}

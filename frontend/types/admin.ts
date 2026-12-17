export interface AdminRecentActivity {
  id: string;
  type: "ORDER";
  status: string;
  orderType: "DELIVERY" | "PICKUP";
  createdAt: string;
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

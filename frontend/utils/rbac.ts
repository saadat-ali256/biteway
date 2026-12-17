import type { AuthUser, UserRole } from "@/types/auth";

export type RbacRole = "CUSTOMER" | "RESTAURANT" | "RIDER" | "ADMIN" | "SUPER_ADMIN";

export type Permission =
  | "platform.dashboard"
  | "platform.reporting"
  | "platform.settings"
  | "customers.manage"
  | "restaurants.manage"
  | "restaurants.approve"
  | "riders.manage"
  | "riders.approve"
  | "accounts.suspend"
  | "support.manage"
  | "audit.view"
  | "restaurants.view"
  | "menus.view"
  | "profile.manage"
  | "addresses.manage"
  | "orders.create"
  | "orders.view_own"
  | "orders.cancel_own"
  | "reviews.manage_own"
  | "support.manage_own"
  | "restaurant.profile.manage"
  | "restaurant.menu.manage"
  | "restaurant.orders.manage"
  | "restaurant.earnings.view"
  | "rider.availability.manage"
  | "rider.deliveries.manage"
  | "rider.earnings.view";

export function canonicalRole(role: UserRole): RbacRole {
  return role === "RESTAURANT_OWNER" || role === "RESTAURANT" ? "RESTAURANT" : role;
}

export function hasRole(user: AuthUser | null, ...roles: RbacRole[]): boolean {
  return Boolean(user && roles.includes(canonicalRole(user.role)));
}

export function isAdmin(user: AuthUser | null): boolean {
  return hasRole(user, "SUPER_ADMIN", "ADMIN");
}

export function isCustomer(user: AuthUser | null): boolean {
  return hasRole(user, "CUSTOMER");
}

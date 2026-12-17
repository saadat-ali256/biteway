import type { RbacRole, UserRole } from "../types/auth";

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
  | "restaurant.payout.manage"
  | "rider.availability.manage"
  | "rider.deliveries.manage"
  | "rider.cash.manage"
  | "rider.earnings.view";

export const RBAC_ROLE_MAP: Record<UserRole, RbacRole> = {
  CUSTOMER: "CUSTOMER",
  RESTAURANT: "RESTAURANT",
  RESTAURANT_OWNER: "RESTAURANT",
  RIDER: "RIDER",
  ADMIN: "ADMIN",
  SUPER_ADMIN: "SUPER_ADMIN"
};

const CUSTOMER_ORDERING_PERMISSIONS: Permission[] = [
  "restaurants.view", "menus.view", "addresses.manage",
  "orders.create", "orders.view_own", "orders.cancel_own", "reviews.manage_own"
];

const CUSTOMER_PERMISSIONS: Permission[] = [
  ...CUSTOMER_ORDERING_PERMISSIONS,
  "profile.manage",
  "support.manage_own"
];

const RESTAURANT_PERMISSIONS: Permission[] = [
  ...CUSTOMER_ORDERING_PERMISSIONS,
  "restaurant.profile.manage", "restaurant.menu.manage", "restaurant.orders.manage",
  "restaurant.earnings.view", "restaurant.payout.manage", "profile.manage", "support.manage_own"
];

const RIDER_PERMISSIONS: Permission[] = [
  ...CUSTOMER_ORDERING_PERMISSIONS,
  "profile.manage", "rider.availability.manage", "rider.deliveries.manage",
  "rider.cash.manage", "rider.earnings.view", "support.manage_own"
];

const SUPER_ADMIN_PERMISSIONS: Permission[] = [
  ...CUSTOMER_ORDERING_PERMISSIONS,
  "platform.dashboard", "platform.reporting", "platform.settings",
  "customers.manage", "restaurants.manage", "restaurants.approve",
  "riders.manage", "riders.approve", "accounts.suspend", "support.manage",
  "audit.view", "profile.manage"
];

const ADMIN_DEFAULT_PERMISSIONS: Permission[] = [
  ...CUSTOMER_ORDERING_PERMISSIONS,
  "platform.dashboard", "platform.reporting", "customers.manage",
  "restaurants.manage", "riders.manage", "support.manage", "profile.manage"
];

export const ROLE_PERMISSIONS: Record<RbacRole, readonly Permission[]> = {
  CUSTOMER: CUSTOMER_PERMISSIONS,
  RESTAURANT: RESTAURANT_PERMISSIONS,
  RIDER: RIDER_PERMISSIONS,
  ADMIN: ADMIN_DEFAULT_PERMISSIONS,
  SUPER_ADMIN: SUPER_ADMIN_PERMISSIONS
};

export function canonicalRole(role: UserRole): RbacRole {
  return RBAC_ROLE_MAP[role];
}

export function hasPermission(role: UserRole, permission: Permission, customPermissions?: string[]): boolean {
  if (role === "ADMIN" && Array.isArray(customPermissions)) {
    return customPermissions.includes(permission);
  }
  return ROLE_PERMISSIONS[canonicalRole(role)].includes(permission);
}

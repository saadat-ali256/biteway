import type { PaginationMetadata } from "@/types/api";

export type CustomerAccountStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";
export type CustomerStatusTransition = "ACTIVE" | "SUSPENDED";

export interface AdminCustomerRecord {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: CustomerAccountStatus;
  emailVerified: boolean;
  createdAt: string;
  orderCount: number;
  totalOrderValueCents: number;
}

export interface AdminCustomerSummary {
  total: number;
  verified: number;
  unverified: number;
  active: number;
  suspended: number;
  recentlyRegistered: number;
}

export interface AdminCustomerAddress {
  id: string;
  label: string;
  customLabel: string | null;
  recipientName: string;
  country?: string;
  city?: string;
  area: string | null;
  streetAddress: string;
  building: string | null;
  apartment: string | null;
  postalCode: string | null;
  isDefault: boolean;
  createdAt: string;
}

export interface AdminCustomerActivity {
  action: string;
  at: string;
  reason: string | null;
}

export interface AdminCustomerDetails {
  customer: Omit<AdminCustomerRecord, "orderCount" | "totalOrderValueCents">;
  addresses: AdminCustomerAddress[];
  orderSummary: { orderCount: number; totalOrderValueCents: number };
  recentActivity: AdminCustomerActivity[];
}

export interface AdminCustomerOrder {
  id: string;
  orderReference: string;
  restaurantName: string;
  status: string;
  type: "DELIVERY" | "PICKUP";
  paymentStatus: string;
  paymentMethod: string;
  totalCents: number;
  deliveryStatus: string | null;
  createdAt: string;
}

export interface AdminCustomerListResult {
  customers: AdminCustomerRecord[];
  pagination: PaginationMetadata;
  summary: AdminCustomerSummary;
}

export interface AdminCustomerOrdersResult {
  orders: AdminCustomerOrder[];
  pagination: PaginationMetadata;
}

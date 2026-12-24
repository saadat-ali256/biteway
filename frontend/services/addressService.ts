import { apiClient } from "@/services/apiClient";

export interface CustomerAddress {
  id: string;
  label: "HOME" | "WORK" | "CUSTOM";
  customLabel?: string;
  recipientName: string;
  phone: string;
  country?: string;
  city?: string;
  area?: string;
  streetAddress: string;
  building?: string;
  apartment?: string;
  postalCode?: string;
  deliveryInstructions?: string;
  location?: { type: "Point"; coordinates: [number, number] };
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CustomerAddressInput = Omit<CustomerAddress, "id" | "createdAt" | "updatedAt" | "location"> & {
  latitude?: number;
  longitude?: number;
};

export async function listAddresses(): Promise<CustomerAddress[]> {
  const response = await apiClient.get<{ success: boolean; data: CustomerAddress[] }>("/api/customer/addresses");
  return response.data;
}

export async function createAddress(input: CustomerAddressInput): Promise<CustomerAddress> {
  const response = await apiClient.post<{ success: boolean; data: CustomerAddress }>("/api/customer/addresses", input);
  return response.data;
}

export async function updateAddress(id: string, input: CustomerAddressInput): Promise<CustomerAddress> {
  const response = await apiClient.patch<{ success: boolean; data: CustomerAddress }>(`/api/customer/addresses/${encodeURIComponent(id)}`, input);
  return response.data;
}

export async function setDefaultAddress(id: string): Promise<CustomerAddress> {
  const response = await apiClient.patch<{ success: boolean; data: CustomerAddress }>(`/api/customer/addresses/${encodeURIComponent(id)}/default`, {});
  return response.data;
}

export async function deleteAddress(id: string): Promise<void> {
  await apiClient.delete<{ success: boolean }>(`/api/customer/addresses/${encodeURIComponent(id)}`);
}

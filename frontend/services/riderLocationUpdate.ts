export function isNewerRiderLocation(currentUpdatedAt: string | null, incomingUpdatedAt: string): boolean {
  const incomingTimestamp = Date.parse(incomingUpdatedAt);
  if (!Number.isFinite(incomingTimestamp)) return false;
  if (currentUpdatedAt === null) return true;
  const currentTimestamp = Date.parse(currentUpdatedAt);
  return !Number.isFinite(currentTimestamp) || incomingTimestamp > currentTimestamp;
}

export interface DeliveryDestinationSnapshot {
  orderId: string;
  destinationLocation?: { latitude: number; longitude: number } | null;
}

export function clearCustomerDestination<T extends DeliveryDestinationSnapshot>(
  current: T | null,
  orderId: string
): T | (T & { destinationLocation: null }) | null {
  if (!current || current.orderId !== orderId) return current;
  return Object.assign({}, current, { destinationLocation: null });
}

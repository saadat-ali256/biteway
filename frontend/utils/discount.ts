export type MenuPriceDeal = {
  discountType: "PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE";
  discountValue: number;
};

export function calculateConfiguredDiscountCents(
  amountCents: number,
  discountPercent: number | null | undefined
): number {
  if (
    !Number.isSafeInteger(amountCents) ||
    amountCents <= 0 ||
    !Number.isSafeInteger(discountPercent) ||
    !discountPercent ||
    discountPercent <= 0 ||
    discountPercent > 90
  ) {
    return 0;
  }
  return Math.min(amountCents, Math.round(amountCents * discountPercent / 100));
}

export function calculateMenuPriceBreakdown(
  originalPriceCents: number,
  discountPercent?: number | null,
  deal?: MenuPriceDeal | null
) {
  const itemDiscountCents = calculateConfiguredDiscountCents(originalPriceCents, discountPercent);
  const itemDiscountedPriceCents = originalPriceCents - itemDiscountCents;
  const dealDiscountCents = deal?.discountType === "PERCENT"
    ? calculateConfiguredDiscountCents(itemDiscountedPriceCents, deal.discountValue)
    : deal?.discountType === "FIXED_CENTS" && Number.isSafeInteger(deal.discountValue) && deal.discountValue > 0
      ? Math.min(itemDiscountedPriceCents, deal.discountValue)
      : 0;

  return {
    originalPriceCents,
    itemDiscountCents,
    itemDiscountedPriceCents,
    dealDiscountCents,
    finalPriceCents: itemDiscountedPriceCents - dealDiscountCents
  };
}

export function formatConfiguredDiscountPercent(discountPercent: number | null | undefined): string | null {
  if (!Number.isFinite(discountPercent) || !discountPercent || discountPercent <= 0) return null;
  return `${discountPercent}% OFF`;
}

export function summarizeConfiguredDiscounts(discountPercents: Array<number | null | undefined>): string | null {
  const labels = [...new Set(discountPercents
    .map((discountPercent) => formatConfiguredDiscountPercent(discountPercent))
    .filter((label): label is string => label !== null))];
  return labels.length ? labels.join(", ") : null;
}

export function formatPercentOff(discountCents: number, originalCents: number): string | null {
  if (!Number.isFinite(discountCents) || !Number.isFinite(originalCents) || discountCents <= 0 || originalCents <= 0) {
    return null;
  }

  const percentage = Math.min(100, Math.round((discountCents / originalCents) * 1000) / 10);
  return `${Number.isInteger(percentage) ? percentage : percentage.toFixed(1)}% off`;
}

export type OrderDiscountItemSnapshot = {
  menuItemId?: string | null;
  quantity: number;
  unitPrice: number;
  originalUnitPrice?: number;
  itemDiscountCents?: number | null;
  itemDiscountCentsRecorded?: boolean;
  discountPercent?: number;
  lineTotal: number;
};

export type OrderOfferSnapshotSummary = {
  items: Array<{ menuItemId: string; originalLineTotalCents?: number }>;
};

export function computeOrderItemConfiguredDiscountCents(
  item: OrderDiscountItemSnapshot,
  offerContainsItem = false
): number {
  if (typeof item.itemDiscountCents === "number" && item.itemDiscountCents > 0) {
    return item.itemDiscountCents;
  }
  if (item.itemDiscountCentsRecorded === false || item.itemDiscountCents == null) {
    if (offerContainsItem) return 0;
    const originalLineTotal = (item.originalUnitPrice ?? item.unitPrice) * item.quantity;
    const diff = Math.max(0, originalLineTotal - item.lineTotal);
    if (diff > 0) return diff;
  } else {
    const originalLineTotal = (item.originalUnitPrice ?? item.unitPrice) * item.quantity;
    const diff = Math.max(0, originalLineTotal - item.lineTotal);
    if (diff > 0) return diff;
  }
  const pct = item.discountPercent ?? 0;
  if (pct > 0 && pct <= 90 && item.lineTotal > 0) {
    const impliedOriginal = Math.round((item.lineTotal * 100) / (100 - pct));
    return Math.max(0, impliedOriginal - item.lineTotal);
  }
  return 0;
}

export function computeOrderConfiguredItemSavings(
  items: OrderDiscountItemSnapshot[],
  offerSnapshots: OrderOfferSnapshotSummary[] = []
): number {
  return items.reduce((total, item) => {
    const offerContainsItem = offerSnapshots.some((offer) =>
      offer.items.some((offerItem) => offerItem.menuItemId === item.menuItemId)
    );
    return total + computeOrderItemConfiguredDiscountCents(item, offerContainsItem);
  }, 0);
}

export function formatDiscountWithAmount(
  discountCents: number,
  percentLabel: string | null | undefined,
  formatMoney: (cents: number) => string
): string {
  const safeSavings = Number.isFinite(discountCents) && discountCents > 0 ? discountCents : 0;
  const parts: string[] = [];
  if (percentLabel) parts.push(percentLabel);
  if (safeSavings > 0) parts.push(`-${formatMoney(safeSavings)} saved`);
  else if (parts.length > 0) parts.push(formatMoney(0));
  return parts.join(" · ");
}

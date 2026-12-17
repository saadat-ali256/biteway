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

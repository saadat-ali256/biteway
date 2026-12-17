export const USD_CURRENCY = "USD" as const;

const CENTS_PER_DOLLAR = 100;

export function dollarsToCents(dollars: number): number {
  if (!Number.isFinite(dollars)) {
    throw new RangeError("Dollar amount must be finite.");
  }

  const cents = Math.round((dollars + Math.sign(dollars) * Number.EPSILON) * CENTS_PER_DOLLAR);
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError("Dollar amount is outside the safe cents range.");
  }

  return cents;
}

export function centsToDollars(cents: number): number {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError("Cents must be a safe integer.");
  }

  return cents / CENTS_PER_DOLLAR;
}

export function isValidCents(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function calculateDiscountedUnitPriceCents(
  unitPriceCents: number,
  discountPercent: number
): { discountedUnitPriceCents: number; discountCents: number } {
  if (!isValidCents(unitPriceCents)) {
    throw new RangeError("Unit price must be a non-negative safe integer in cents.");
  }
  if (!Number.isSafeInteger(discountPercent) || discountPercent < 0 || discountPercent > 90) {
    throw new RangeError("Discount percentage must be an integer between 0 and 90.");
  }

  const discountCents = Math.min(unitPriceCents, Math.round(unitPriceCents * discountPercent / 100));
  return {
    discountedUnitPriceCents: unitPriceCents - discountCents,
    discountCents
  };
}

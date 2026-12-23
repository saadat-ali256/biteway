export function resolveAdminItemSavings(input: {
  recorded: boolean;
  itemDiscountCents?: number | null;
  originalLineTotalCents: number;
  finalLineTotalCents: number;
  includedInOfferSnapshot: boolean;
}): number | null {
  if (input.recorded) return Math.max(0, input.itemDiscountCents ?? 0);
  if (input.includedInOfferSnapshot) return null;
  return Math.max(0, input.originalLineTotalCents - input.finalLineTotalCents);
}

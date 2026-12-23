"use client";

import "@/components/restaurant/customization-ui.css";

type OptionEntry = {
  name: string;
  value: string;
  additionalPrice: number;
};

type Props = {
  basePriceCents?: number | null;
  selectedOptions?: OptionEntry[];
  specialInstructions?: string;
  quantity: number;
  unitPriceCents: number;
};

function money(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function OrderItemSnapshotBreakdown({
  basePriceCents,
  selectedOptions = [],
  specialInstructions,
  quantity,
  unitPriceCents
}: Props) {
  const hasOptions = selectedOptions.length > 0;
  const hasNote = Boolean(specialInstructions?.trim());
  const computedBase = typeof basePriceCents === "number"
    ? basePriceCents
    : Math.max(0, unitPriceCents - selectedOptions.reduce((sum, opt) => sum + (opt.additionalPrice ?? 0), 0));

  if (!hasOptions && !hasNote) return null;

  return (
    <div>
      {hasOptions && (
        <ul className="bw-item-breakdown-list" aria-label="Item customization breakdown">
          <li>
            <span>Base item price</span>
            <span>{money(computedBase)}</span>
          </li>
          {selectedOptions.map((option, idx) => (
            <li key={`${option.name}-${option.value}-${idx}`}>
              <span>{option.name}: {option.value}</span>
              <span>{option.additionalPrice > 0 ? `+${money(option.additionalPrice)}` : "Free"}</span>
            </li>
          ))}
          <li>
            <span>Configured unit × {quantity}</span>
            <span>{money(unitPriceCents)} × {quantity}</span>
          </li>
        </ul>
      )}
      {hasNote && (
        <p className="bw-item-breakdown-note">Note: {specialInstructions}</p>
      )}
    </div>
  );
}

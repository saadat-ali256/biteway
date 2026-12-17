import { CommissionLedger } from "../models/CommissionLedger";
import { Order } from "../models/Order";
import { PaymentHistory } from "../models/PaymentHistory";
import { Restaurant } from "../models/Restaurant";

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, "\"\"")}"`;
}

function toCsv(headers: string[], rows: unknown[][]): string {
  return [
    headers.map(csvCell).join(","),
    ...rows.map((row) => row.map(csvCell).join(","))
  ].join("\n");
}

export async function exportOrdersCsv(): Promise<string> {
  const orders = await Order.find().sort({ createdAt: -1 }).limit(1000).lean();
  const restaurants = orders.length
    ? await Restaurant.find({ _id: { $in: orders.map((o) => o.restaurantId) } }).select("name").lean()
    : [];
  const restMap = new Map(restaurants.map((r) => [r._id.toString(), r.name]));
  return toCsv(
    ["OrderRef", "Restaurant", "Type", "Status", "PaymentMethod", "PaymentStatus", "SubtotalCents", "DeliveryFeeCents", "PlatformFeeCents", "TaxCents", "DiscountCents", "CreatedAt"],
    orders.map((o) => [
      o._id.toString().slice(-8).toUpperCase(),
      restMap.get(o.restaurantId.toString()) ?? "",
      o.type,
      o.status,
      o.paymentMethod,
      o.paymentStatus ?? "PENDING",
      o.subtotal,
      o.deliveryFee ?? 0,
      o.platformFeeCents ?? 0,
      o.taxCents ?? 0,
      o.discountCents ?? 0,
      o.createdAt?.toISOString?.() ?? ""
    ])
  );
}

export async function exportPaymentsCsv(): Promise<string> {
  const events = await PaymentHistory.find().sort({ occurredAt: -1 }).limit(2000).lean();
  return toCsv(
    ["OrderRef", "EventType", "PaymentMethod", "PreviousStatus", "NewStatus", "AmountCents", "Currency", "ActorRole", "ProviderReference", "OccurredAt"],
    events.map((e) => [
      e.orderReference,
      e.eventType,
      e.paymentMethod,
      e.previousStatus ?? "",
      e.newStatus,
      e.amount,
      e.currency,
      e.actorRole,
      e.providerReference ?? "",
      e.occurredAt?.toISOString?.() ?? ""
    ])
  );
}

export async function exportCommissionsCsv(): Promise<string> {
  const entries = await CommissionLedger.find().sort({ occurredAt: -1 }).limit(2000).lean();
  return toCsv(
    ["OrderRef", "EventType", "EligibleSubtotalCents", "CommissionRatePercent", "CommissionCents", "RefundAmountCents", "PaymentMethod", "OccurredAt"],
    entries.map((e) => [
      e.orderReference,
      e.eventType,
      e.eligibleSubtotalCents,
      e.commissionRatePercent,
      e.commissionCents,
      e.refundAmountCents ?? 0,
      e.paymentMethod,
      e.occurredAt?.toISOString?.() ?? ""
    ])
  );
}

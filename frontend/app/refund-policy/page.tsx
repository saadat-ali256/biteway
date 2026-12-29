import type { Metadata } from "next";
import Link from "next/link";
import { TrustPolicyShell } from "@/components/layout/TrustPolicyShell";

export const metadata: Metadata = {
  title: "Refund Policy | BiteWay",
  description: "Clear rules on automatic Stripe cancellation refunds, admin-reviewed refund requests, and COD cancellations."
};

export default function RefundPolicyPage() {
  return (
    <TrustPolicyShell
      eyebrow="CUSTOMER TRUST"
      title="Refund Policy"
      intro="BiteWay processes refunds transparently based on payment method and order stage."
      sections={[
        {
          heading: "Cancelled paid online orders (Stripe)",
          body: [
            "When a paid online order is cancelled before restaurant acceptance or cancelled with an eligible refund authorization, BiteWay issues the refund back to the original Stripe payment method. Bank or card posting times depend on your card issuer."
          ]
        },
        {
          heading: "Cash on Delivery (COD) orders",
          body: [
            "If a COD order is cancelled before cash collection, no cash payment is due and no refund transfer is required."
          ]
        },
        {
          heading: "Post-delivery issues & admin review",
          body: [
            "If there is a verified issue with a completed order (missing items, order failure, or dispute), contact Support with your Order ID. Refund requests are reviewed by Super Admin before provider payout or ledger reversal, and you can view the live status of each refund request inside your Order Details page."
          ]
        }
      ]}
      actions={
        <>
          <Link className="commerce-action" href="/orders">View my orders</Link>
          <Link className="commerce-action secondary" href="/support">Open Support</Link>
        </>
      }
    />
  );
}

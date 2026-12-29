import type { Metadata } from "next";
import Link from "next/link";
import { TrustPolicyShell } from "@/components/layout/TrustPolicyShell";

export const metadata: Metadata = {
  title: "Delivery Policy | BiteWay",
  description: "How BiteWay validates delivery zones, displays delivery fees, and tracks active deliveries."
};

export default function DeliveryPolicyPage() {
  return (
    <TrustPolicyShell
      eyebrow="CUSTOMER TRUST"
      title="Delivery Policy"
      intro="How delivery eligibility, fees, ETAs, and live rider tracking work across BiteWay."
      sections={[
        {
          heading: "Delivery radius validation",
          body: [
            "BiteWay checks your confirmed map location against each restaurant's configured delivery radius (and active branch locations). Restaurants outside your coverage radius cannot be delivered to your selected pin."
          ]
        },
        {
          heading: "Delivery & platform fees",
          body: [
            "Any applicable delivery fee and platform fee are shown clearly on the Cart and Checkout summary before you confirm your order."
          ]
        },
        {
          heading: "Live tracking & rider privacy",
          body: [
            "Estimated delivery windows reflect kitchen preparation settings and active road routing when a rider is assigned. Real-time GPS coordinates are only displayed when a rider actively shares location during delivery, and are never simulated."
          ]
        },
        {
          heading: "Pickup orders",
          body: [
            "When you choose Pickup at checkout, no delivery fee is charged and advance online card payment via Stripe is required before collecting from the restaurant counter."
          ]
        }
      ]}
      actions={
        <>
          <Link className="commerce-action" href="/restaurants">Find nearby restaurants</Link>
          <Link className="commerce-action secondary" href="/support">Support &amp; Help</Link>
        </>
      }
    />
  );
}

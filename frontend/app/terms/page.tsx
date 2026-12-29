import type { Metadata } from "next";
import Link from "next/link";
import { TrustPolicyShell } from "@/components/layout/TrustPolicyShell";

export const metadata: Metadata = {
  title: "Terms and Conditions | BiteWay",
  description: "Platform terms governing BiteWay customer accounts, ordering, pricing, cancellations, and partner conduct."
};

export default function TermsPage() {
  return (
    <TrustPolicyShell
      eyebrow="LEGAL & TERMS"
      title="Terms and Conditions"
      intro="By registering or placing an order on BiteWay, you agree to the platform rules below."
      sections={[
        {
          heading: "Accounts & security",
          body: [
            "You are responsible for maintaining the accuracy of your contact information and keeping your account credentials secure. Privileged partner and admin roles are assigned strictly through approved onboarding and verification workflows."
          ]
        },
        {
          heading: "Orders, pricing & coupons",
          body: [
            "All item prices, customization surcharges, delivery fees, platform fees, and coupon discounts are calculated and verified authoritatively on the server at checkout. If menu prices change before checkout completes, you will be asked to confirm updated prices before placing your order."
          ]
        },
        {
          heading: "Payments",
          body: [
            "Delivery orders support Cash on Delivery or online card payment (Stripe) where enabled. Pickup orders require advance online card payment before collection."
          ]
        },
        {
          heading: "Cancellations, refunds & acceptable use",
          body: [
            "Cancellations and refunds are governed by BiteWay's Cancellation Policy and Refund Policy. Abuse, fraudulent chargebacks, or harassment in chat or reviews may result in account suspension."
          ]
        }
      ]}
      actions={
        <>
          <Link className="commerce-action" href="/privacy">Privacy Policy</Link>
          <Link className="commerce-action secondary" href="/refund-policy">Refund Policy</Link>
        </>
      }
    />
  );
}

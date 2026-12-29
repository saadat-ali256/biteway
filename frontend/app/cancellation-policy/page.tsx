import type { Metadata } from "next";
import Link from "next/link";
import { TrustPolicyShell } from "@/components/layout/TrustPolicyShell";

export const metadata: Metadata = {
  title: "Cancellation Policy | BiteWay",
  description: "When customers can cancel orders directly vs when restaurant or admin review is required."
};

export default function CancellationPolicyPage() {
  return (
    <TrustPolicyShell
      eyebrow="CUSTOMER TRUST"
      title="Cancellation Policy"
      intro="Understanding when self-service order cancellation is available on BiteWay."
      sections={[
        {
          heading: "Self-service cancellation (PLACED stage)",
          body: [
            "Customers can cancel an order directly from My Orders or Order Details while its status is still PLACED—before the restaurant accepts the order."
          ]
        },
        {
          heading: "After restaurant acceptance",
          body: [
            "Once the restaurant accepts an order (ACCEPTED, PREPARING, READY, or handed to a rider), self-service cancellation is locked because food preparation or dispatch has begun. Please reach out to Support or open Live Chat with the restaurant/support team if an urgent change is required."
          ]
        },
        {
          heading: "Restaurant or platform cancellations",
          body: [
            "If a restaurant or platform administrator cancels an order due to unavailability or operational issues, you receive an instant notification and any online card payment enters refund processing."
          ]
        }
      ]}
      actions={
        <>
          <Link className="commerce-action" href="/orders">Check order status</Link>
          <Link className="commerce-action secondary" href="/refund-policy">Refund Policy</Link>
        </>
      }
    />
  );
}

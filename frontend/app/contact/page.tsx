import type { Metadata } from "next";
import Link from "next/link";
import { TrustPolicyShell } from "@/components/layout/TrustPolicyShell";

export const metadata: Metadata = {
  title: "Contact BiteWay Support",
  description: "Reach BiteWay customer, restaurant partner, and rider support through authenticated support tickets and live chat."
};

export default function ContactPage() {
  return (
    <TrustPolicyShell
      eyebrow="CONTACT & SUPPORT"
      title="Get help with your BiteWay account or order"
      intro="All support requests are tracked directly inside your BiteWay account with ticket reference numbers and order context so our team can verify records accurately."
      sections={[
        {
          heading: "In-app Support Tickets & AI Help Desk",
          body: [
            "Visit the Support page to open a ticket linked to your order ID or account issue. Every ticket receives a tracking reference and can be escalated to the Admin Support Team if automated order checks cannot resolve your question."
          ]
        },
        {
          heading: "Real-Time Live Support Chat",
          body: [
            "Signed-in customers, restaurant owners, and riders can open Live Chat threads directly from an order page or from the Chat inbox to speak with support staff, restaurants, or assigned riders."
          ]
        },
        {
          heading: "Restaurant & Rider Onboarding Inquiries",
          body: [
            "Use the dedicated Restaurant Registration and Rider Registration portals to submit application documents and track verification status directly inside your dashboard."
          ]
        }
      ]}
      actions={
        <>
          <Link className="commerce-action" href="/support">Open Support Tickets</Link>
          <Link className="commerce-action secondary" href="/chat">Open Live Chat</Link>
        </>
      }
    />
  );
}

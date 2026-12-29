import type { Metadata } from "next";
import Link from "next/link";
import { TrustPolicyShell } from "@/components/layout/TrustPolicyShell";

export const metadata: Metadata = {
  title: "Privacy Policy | BiteWay",
  description: "How BiteWay handles account details, location pins, order history, payment security, and personalization preferences."
};

export default function PrivacyPolicyPage() {
  return (
    <TrustPolicyShell
      eyebrow="LEGAL & PRIVACY"
      title="Privacy Policy"
      intro="BiteWay collects only the information needed to authenticate your account, validate delivery eligibility, process orders, and coordinate live deliveries."
      sections={[
        {
          heading: "Account & order records",
          body: [
            "We store your name, email, phone number, role permissions, saved delivery addresses, and order history so restaurants and riders can fulfill orders accurately."
          ]
        },
        {
          heading: "Location & live GPS boundaries",
          body: [
            "Your confirmed delivery pin is used to match eligible restaurants and calculate exact delivery coordinates stored with your order snapshot. Customer and rider live locations are cleared automatically when a delivery completes, fails, or is cancelled."
          ]
        },
        {
          heading: "Payment card privacy",
          body: [
            "Online card payments are processed via Stripe. BiteWay never stores raw card numbers or CVV/CVC security codes on our servers."
          ]
        },
        {
          heading: "Your personalization & history controls",
          body: [
            "Inside My Account under Taste, Favorites & Discovery, you can turn off recently viewed tracking, clear your recently viewed history, and opt out of personalized dish recommendations or promotional emails at any time."
          ]
        }
      ]}
      actions={
        <>
          <Link className="commerce-action" href="/account">Manage privacy preferences</Link>
          <Link className="commerce-action secondary" href="/terms">View Terms &amp; Conditions</Link>
        </>
      }
    />
  );
}

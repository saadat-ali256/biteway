import type { Metadata } from "next";
import Link from "next/link";
import { TrustPolicyShell } from "@/components/layout/TrustPolicyShell";

export const metadata: Metadata = {
  title: "About BiteWay",
  description: "Learn how BiteWay connects local restaurants, riders, and customers with verified delivery zones and real-time order tracking."
};

export default function AboutPage() {
  return (
    <TrustPolicyShell
      eyebrow="ABOUT BITEWAY"
      title="Built for honest local food delivery"
      intro="BiteWay is a local food delivery marketplace connecting verified restaurants, independent delivery riders, and customers with transparent pricing and live order visibility."
      sections={[
        {
          heading: "Verified restaurants and real menus",
          body: [
            "Every restaurant listing on BiteWay goes through platform review before appearing publicly. Menu items, prices, customization options, and availability are managed directly by restaurant teams and checked server-side at checkout."
          ]
        },
        {
          heading: "Location-aware delivery coverage",
          body: [
            "When you pin your delivery address on the BiteWay map, discovery filters restaurants to those whose active main location or branch radius covers your pin."
          ]
        },
        {
          heading: "Partner with BiteWay",
          body: [
            "Local restaurant owners can apply to list their kitchen, manage branches, hours, customizations, and track commissions in real time. Delivery riders can apply online and manage live delivery offers and earnings."
          ]
        }
      ]}
      actions={
        <>
          <Link className="commerce-action" href="/restaurants">Browse restaurants</Link>
          <Link className="commerce-action secondary" href="/restaurant/register">Become a restaurant partner</Link>
          <Link className="commerce-action secondary" href="/rider/register">Become a rider</Link>
        </>
      }
    />
  );
}

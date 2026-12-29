import Link from "next/link";
import type { ReactNode } from "react";
import { Header } from "@/components/layout/Header";

export interface PolicySection {
  heading: string;
  body: string[];
}

export function TrustPolicyShell({
  eyebrow,
  title,
  intro,
  sections,
  actions
}: {
  eyebrow: string;
  title: string;
  intro: string;
  sections: PolicySection[];
  actions?: ReactNode;
}) {
  return (
    <main className="commerce-page">
      <Header />
      <section className="commerce-shell customer-orders-shell">
        <Link className="commerce-back" href="/">← Back to BiteWay</Link>
        <span className="commerce-eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{intro}</p>

        <nav className="menu-catalog-categories customer-orders-filter-pills bw-mt-md" aria-label="BiteWay company and policy pages">
          <Link href="/about">About BiteWay</Link>
          <Link href="/contact">Contact</Link>
          <Link href="/refund-policy">Refund Policy</Link>
          <Link href="/cancellation-policy">Cancellation Policy</Link>
          <Link href="/delivery-policy">Delivery Policy</Link>
          <Link href="/privacy">Privacy Policy</Link>
          <Link href="/terms">Terms &amp; Conditions</Link>
        </nav>

        <div className="customer-order-panel bw-mt-md">
          <div className="customer-order-item-list">
            {sections.map((section) => (
              <article key={section.heading}>
                <div>
                  <h2>{section.heading}</h2>
                  {section.body.map((paragraph, idx) => (
                    <p key={`${section.heading}-${idx}`}>{paragraph}</p>
                  ))}
                </div>
              </article>
            ))}
          </div>
          {actions && <div className="bw-row-gap-md bw-mt-lg">{actions}</div>}
        </div>
      </section>
    </main>
  );
}

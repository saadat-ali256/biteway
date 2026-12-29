import Link from "next/link";
import { Header } from "@/components/layout/Header";

export default function NotFoundPage() {
  return (
    <main className="commerce-page">
      <Header />
      <section className="commerce-shell">
        <div className="commerce-empty-card">
          <span className="commerce-eyebrow">404 · PAGE NOT FOUND</span>
          <h1>We could not find that page</h1>
          <p>The link may have expired or moved. Browse local restaurants, active deals, or return to the homepage.</p>
          <div className="bw-row-gap">
            <Link className="commerce-action" href="/">Back to homepage</Link>
            <Link className="commerce-action secondary" href="/restaurants">Browse restaurants</Link>
            <Link className="commerce-action secondary" href="/support">Support</Link>
          </div>
        </div>
      </section>
    </main>
  );
}

import Link from "next/link";
import { Header } from "@/components/layout/Header";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";

export function CustomerPageLoading({
  title,
  description,
  backHref,
  backLabel
}: {
  title: string;
  description: string;
  backHref: string;
  backLabel: string;
}) {
  return (
    <main className="tracking-page bw-page-loading" aria-busy="true">
      <Header />
      <section className="bw-page-loading-content">
        <Link className="checkout-back-link bw-page-loading-back" href={backHref}>
          ← {backLabel}
        </Link>
        <div className="bw-page-loading-card" role="status">
          <BiteWayLoading variant="inline" className="bw-loading--dark" message="Loading your page" />
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
      </section>
    </main>
  );
}

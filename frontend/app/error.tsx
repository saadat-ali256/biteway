"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Header } from "@/components/layout/Header";

export default function RootError({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (error) {
      // Keep error boundary telemetry clean in development/diagnostics.
      console.error("BiteWay route error boundary caught:", error);
    }
  }, [error]);

  return (
    <main className="commerce-page">
      <Header />
      <section className="commerce-shell">
        <div className="commerce-empty-card" role="alert">
          <span className="commerce-eyebrow">SOMETHING WENT WRONG</span>
          <h1>Unable to display this view</h1>
          <p>{error?.message || "An unexpected error occurred while rendering this page."}</p>
          <div className="bw-row-gap">
            <button type="button" className="commerce-action" onClick={() => reset()}>
              Try again
            </button>
            <Link className="commerce-action secondary" href="/">
              Return home
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}

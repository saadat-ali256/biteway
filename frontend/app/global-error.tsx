"use client";

import "./globals.css";
import "./customer-pages.css";

export default function GlobalError({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <main className="commerce-page">
          <section className="commerce-shell">
            <div className="commerce-empty-card" role="alert">
              <span className="commerce-eyebrow">BITEWAY</span>
              <h1>Application error</h1>
              <p>{error?.message || "An unexpected error interrupted this page. Please retry."}</p>
              <button type="button" className="commerce-action" onClick={() => reset()}>
                Reload page
              </button>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}

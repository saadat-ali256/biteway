"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { logout } from "@/services/authService";
import {
  listAdminReviews,
  listAdminSupportTickets,
  replyAdminSupportTicket,
  updateAdminReviewStatus,
  type CustomerReview,
  type SupportTicket
} from "@/services/marketplaceService";

export default function AdminReviewsAndSupportPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [reviews, setReviews] = useState<CustomerReview[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login?next=%2Fadmin%2Freviews"); return; }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return;
    setError("");
    Promise.all([listAdminReviews(), listAdminSupportTickets()])
      .then(([r, t]) => { setReviews(r); setTickets(t); })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load reviews & support."));
  }, [retryCount, router, sessionLoading, user]);

  if (sessionLoading || !user) return <AdminSessionLoading />;
  if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;

  async function signOut() {
    setLoggingOut(true);
    try { await logout(); clearUser(); router.replace("/login"); } finally { setLoggingOut(false); }
  }

  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="reviews" />
    <div className="admin-main">
      <AdminHeader user={user} section="Reviews & Support" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((o) => !o)} />
      <main className="admin-content bw-dash-view">
        <section className="admin-page-heading">
          <div><span className="admin-eyebrow">MODERATION &amp; HELP DESK</span><h1>Reviews &amp; Support</h1><p>Moderate customer reviews and resolve escalated support tickets.</p></div>
        </section>
        <section className="bw-kpi-grid" aria-label="Moderation queue summary">
          <article className="bw-kpi-card"><span>Total Tickets</span><strong>{tickets.length}</strong><small>{tickets.filter((t) => t.status !== "RESOLVED").length} awaiting reply</small></article>
          <article className="bw-kpi-card"><span>Customer Reviews</span><strong>{reviews.length}</strong><small>{reviews.filter((r) => r.status === "VISIBLE").length} visible</small></article>
        </section>
        {error && (
          <div className="admin-error" role="alert">
            <div><strong>Action failed</strong><span>{error}</span></div>
            <button type="button" onClick={() => setRetryCount((c) => c + 1)}>Try again</button>
          </div>
        )}

        <section className="admin-activity">
          <div className="admin-section-heading"><div><span className="admin-eyebrow">SUPPORT QUEUE</span><h2>Support tickets ({tickets.length})</h2></div></div>
          <div className="admin-activity-list">
            {tickets.length === 0 ? <p>No support tickets submitted.</p> : tickets.map((ticket) => (
              <article className="admin-ticket-card" key={ticket.id}>
                <div className="admin-ticket-head">
                  <strong>{ticket.subject} · {ticket.status}</strong>
                  <small>{ticket.userName || ticket.userRole}{ticket.orderReference ? ` · Order #${ticket.orderReference}` : ""}</small>
                </div>
                {ticket.messages.slice(-2).map((m, i) => (
                  <small className="admin-ticket-msg" key={i}><strong>{m.senderRole}:</strong> {m.content}</small>
                ))}
                {ticket.status !== "RESOLVED" && (
                  <form className="admin-ticket-reply" onSubmit={async (e: FormEvent) => {
                    e.preventDefault();
                    const text = (replyDrafts[ticket.id] ?? "").trim();
                    if (text.length < 2) return;
                    setBusy(true);
                    try {
                      const updated = await replyAdminSupportTicket(ticket.id, text, true);
                      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
                      setReplyDrafts((prev) => ({ ...prev, [ticket.id]: "" }));
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Unable to reply to ticket.");
                    } finally { setBusy(false); }
                  }}>
                    <input
                      value={replyDrafts[ticket.id] ?? ""}
                      onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [ticket.id]: e.target.value }))}
                      placeholder="Reply & resolve ticket…"
                      className="admin-ticket-input"
                    />
                    <button type="submit" className="admin-primary-button admin-promo-btn" disabled={busy}>Reply &amp; Resolve</button>
                  </form>
                )}
              </article>
            ))}
          </div>
        </section>

        <section className="admin-activity">
          <div className="admin-section-heading"><div><span className="admin-eyebrow">RATINGS</span><h2>Customer reviews ({reviews.length})</h2></div></div>
          <div className="admin-activity-list">
            {reviews.length === 0 ? <p>No reviews submitted yet.</p> : reviews.map((rev) => (
              <article className="admin-promo-row" key={rev.id}>
                <div className="admin-promo-meta">
                  <strong>{rev.restaurantName || "Restaurant"} · {"★".repeat(rev.rating)} ({rev.rating}/5)</strong>
                  <small>{rev.customerName || "Customer"} · Order #{rev.orderReference} · {rev.status}{rev.comment ? ` · "${rev.comment}"` : ""}</small>
                </div>
                <button type="button" className={rev.status === "VISIBLE" ? "restaurant-action-secondary admin-promo-btn" : "admin-primary-button admin-promo-btn"} disabled={busy} onClick={async () => {
                  setBusy(true);
                  try {
                    const nextStatus = rev.status === "VISIBLE" ? "HIDDEN" : "VISIBLE";
                    const updated = await updateAdminReviewStatus(rev.id, nextStatus);
                    setReviews((prev) => prev.map((r) => (r.id === rev.id ? { ...r, status: updated.status } : r)));
                  } finally { setBusy(false); }
                }}>{rev.status === "VISIBLE" ? "Hide" : "Show"}</button>
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  </div>;
}

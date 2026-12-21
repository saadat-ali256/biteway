"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Header } from "@/components/layout/Header";
import { useAuth } from "@/components/auth/AuthProvider";
import { openLiveChatBox } from "@/services/floatingDockEvents";
import {
  createSupportTicket,
  escalateSupportTicket,
  listSupportTickets,
  sendSupportMessage,
  type SupportTicket
} from "@/services/marketplaceService";

export default function SupportPage() {
  const router = useRouter();
  const { user, loading: sessionLoading } = useAuth();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<"ORDER" | "PAYMENT" | "REFUND" | "DELIVERY" | "GENERAL">("ORDER");
  const [orderId, setOrderId] = useState("");
  const [message, setMessage] = useState("");
  const [replyText, setReplyText] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oid = params.get("orderId") ?? "";
    if (oid) setOrderId(oid);
  }, []);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login"); return; }
    listSupportTickets()
      .then((list) => {
        setTickets(list);
        if (list.length > 0) setSelectedId((curr) => curr || list[0].id);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load support tickets."))
      .finally(() => setLoading(false));
  }, [router, sessionLoading, user]);

  async function submitTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await createSupportTicket({
        subject: subject.trim(),
        category,
        ...(orderId.trim() ? { orderId: orderId.trim() } : {}),
        message: message.trim()
      });
      setTickets((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setSubject("");
      setMessage("");
      setNotice(created.status === "ESCALATED"
        ? "Your issue could not be verified automatically, so it was sent to the Admin support queue."
        : "Support conversation started. BiteWay AI will check available order records and ask for details if needed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit support ticket.");
    } finally {
      setBusy(false);
    }
  }

  async function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    setBusy(true);
    setError("");
    try {
      const updated = await sendSupportMessage(selectedId, replyText.trim());
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setReplyText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to send message.");
    } finally {
      setBusy(false);
    }
  }

  async function escalate() {
    if (!selectedId) return;
    setBusy(true);
    setError("");
    try {
      const updated = await escalateSupportTicket(selectedId);
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setNotice("Ticket escalated to a human Super Admin.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to escalate ticket.");
    } finally {
      setBusy(false);
    }
  }

  const selected = tickets.find((t) => t.id === selectedId) ?? null;

  return <main className="commerce-page">
    <Header />
    <section className="commerce-shell customer-orders-shell">
      <Link className="commerce-back" href="/account">← My account</Link>
      <span className="commerce-eyebrow">BITEWAY SUPPORT</span>
      <h1>AI Support &amp; Help Desk</h1>
      <p>Describe your issue and BiteWay AI will check available order records. If it cannot verify an answer, it will ask for details or send the issue to the Admin support queue.</p>
      <div className="csp-inline-9ca1e46c8ef1">
        <button
          type="button"
          className="commerce-action"
          onClick={() => openLiveChatBox({ channelType: "CUSTOMER_SUPPORT" })}
        >
          Open Real-Time Live Support Chat
        </button>
      </div>
      {error && <p className="commerce-error" role="alert">{error}</p>}
      {notice && <p className="commerce-success" role="status">{notice}</p>}

      <div className="customer-order-detail-grid">
        <section className="customer-order-panel">
          <h2>Start a support conversation</h2>
          <form className="auth-form" onSubmit={(e) => void submitTicket(e)}>
            <label className="auth-field"><span>Topic</span>
              <select value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
                <option value="ORDER">Order issue</option>
                <option value="DELIVERY">Delivery / tracking</option>
                <option value="PAYMENT">Payment / COD / Stripe</option>
                <option value="REFUND">Refund request</option>
                <option value="GENERAL">General question</option>
              </select>
            </label>
            <label className="auth-field"><span>Order ID (optional)</span><input value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="Paste order ID if applicable" /></label>
            <label className="auth-field"><span>Subject</span><input value={subject} onChange={(e) => setSubject(e.target.value)} minLength={3} maxLength={160} required /></label>
            <label className="auth-field"><span>How can we help?</span><textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} minLength={3} maxLength={2000} required /></label>
            <button className="commerce-action" type="submit" disabled={busy}>{busy ? "Sending…" : "Ask AI Support"}</button>
          </form>

          <h2 className="bw-mt-lg">Your tickets</h2>
          {loading ? <p role="status">Loading tickets…</p> : tickets.length === 0 ? <p className="customer-order-muted">No support tickets yet.</p> : (
            <div className="customer-order-list">
              {tickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`customer-order-card bw-btn-left${t.id === selectedId ? " selected" : ""}`}
                  onClick={() => setSelectedId(t.id)}
                >
                  <strong>{t.subject}</strong>
                  <small>{t.category} · {t.status} · {new Date(t.updatedAt).toLocaleString()}</small>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="customer-order-panel">
          <h2>{selected ? selected.subject : "Conversation"}</h2>
          {!selected ? <p className="customer-order-muted">Select a ticket or create a new one.</p> : <>
            <p className="customer-order-muted">Status: <strong>{selected.status}</strong>{selected.orderReference ? ` · Order #${selected.orderReference}` : ""}</p>
            <div className="customer-order-item-list">
              {selected.messages.map((m, idx) => (
                <article key={idx}>
                  <div>
                    <strong>{m.senderRole === "USER" ? "You" : m.senderRole === "AI_ASSISTANT" ? "BiteWay AI Assistant" : "Super Admin"}</strong>
                    <p>{m.content}</p>
                    <small>{new Date(m.at).toLocaleString()}</small>
                  </div>
                </article>
              ))}
            </div>
            {selected.status !== "RESOLVED" && <>
              <form className="auth-form bw-mt-md" onSubmit={(e) => void submitReply(e)}>
                <label className="auth-field"><span>Reply</span><textarea value={replyText} onChange={(e) => setReplyText(e.target.value)} rows={2} minLength={2} maxLength={2000} required /></label>
                <div className="bw-row-gap-md">
                  <button className="commerce-action" type="submit" disabled={busy}>Send message</button>
                  {selected.status === "OPEN" && (
                    <button className="commerce-action secondary" type="button" disabled={busy} onClick={() => void escalate()}>
                      Escalate to Super Admin
                    </button>
                  )}
                </div>
              </form>
            </>}
          </>}
        </section>
      </div>
    </section>
  </main>;
}

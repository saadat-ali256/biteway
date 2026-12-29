"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Header } from "@/components/layout/Header";
import { CustomerStateBanner, SkeletonOrderList } from "@/components/loading/CustomerSkeletons";
import { useAuth } from "@/components/auth/AuthProvider";
import { openLiveChatBox } from "@/services/floatingDockEvents";
import { listCustomerOrders, type CustomerOrder } from "@/services/orderService";
import {
  createSupportTicket,
  escalateSupportTicket,
  listSupportTickets,
  sendSupportMessage,
  type SupportTicket
} from "@/services/marketplaceService";

const SUPPORT_FAQS = [
  {
    q: "How do I track my live order?",
    a: "Open Orders from your account or navigation bar and choose Track order. Real-time status updates and rider GPS appear once a rider accepts the delivery."
  },
  {
    q: "When can I cancel an order?",
    a: "Self-service cancellation is available while your order status is PLACED (before the restaurant accepts). For later stages, open a ticket or Live Support Chat."
  },
  {
    q: "How do refunds work?",
    a: "Eligible cancelled online card orders are refunded to the original payment method. You can review payment and refund status inside each order's details page."
  },
  {
    q: "How do I pay for Pickup vs Delivery orders?",
    a: "Delivery supports Cash on Delivery and Stripe card payment when enabled. Pickup orders require advance online card payment."
  }
];

export default function SupportPage() {
  const { user, loading: sessionLoading } = useAuth();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [recentOrders, setRecentOrders] = useState<CustomerOrder[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState<"ORDER" | "PAYMENT" | "REFUND" | "DELIVERY" | "GENERAL">("ORDER");
  const [orderId, setOrderId] = useState("");
  const [message, setMessage] = useState("");
  const [replyText, setReplyText] = useState("");
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const actionLockRef = useRef(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oid = params.get("orderId") ?? "";
    if (oid) setOrderId(oid);
  }, []);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    listSupportTickets()
      .then((list) => {
        if (controller.signal.aborted) return;
        setTickets(list);
        if (list.length > 0) setSelectedId((curr) => curr || list[0].id);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : "Unable to load support tickets.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    if (user.role === "CUSTOMER") {
      listCustomerOrders({ limit: 10 }, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) setRecentOrders(res.orders);
        })
        .catch(() => undefined);
    }
    return () => controller.abort();
  }, [retryCount, sessionLoading, user]);

  async function submitTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionLockRef.current || busy) return;
    actionLockRef.current = true;
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      const created = await createSupportTicket({
        subject: subject.trim(),
        category,
        ...(orderId.trim() ? { orderId: orderId.trim() } : {}),
        message: message.trim()
      });
      setTickets((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
      setSelectedId(created.id);
      setSubject("");
      setMessage("");
      setNotice(created.status === "ESCALATED"
        ? `Ticket #${created.ticketReference ?? created.id.slice(-8).toUpperCase()} was escalated to the Admin support queue.`
        : `Support conversation #${created.ticketReference ?? created.id.slice(-8).toUpperCase()} started.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to submit support ticket.");
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  }

  async function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = replyText.trim();
    if (!selectedId || trimmed.length < 2 || actionLockRef.current || busy) return;
    actionLockRef.current = true;
    setBusy(true);
    setActionError("");
    try {
      const updated = await sendSupportMessage(selectedId, trimmed);
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setReplyText("");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to send message.");
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  }

  async function escalate() {
    if (!selectedId || actionLockRef.current || busy) return;
    actionLockRef.current = true;
    setBusy(true);
    setActionError("");
    try {
      const updated = await escalateSupportTicket(selectedId);
      setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setNotice("Ticket escalated to the Admin support team.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to escalate ticket.");
    } finally {
      actionLockRef.current = false;
      setBusy(false);
    }
  }

  const selected = tickets.find((t) => t.id === selectedId) ?? null;

  return <main className="commerce-page">
    <Header />
    <section className="commerce-shell customer-orders-shell">
      <Link className="commerce-back" href={user ? "/account" : "/"}>← {user ? "My account" : "Back to home"}</Link>
      <span className="commerce-eyebrow">BITEWAY SUPPORT &amp; HELP CENTER</span>
      <h1>Support &amp; Frequently Asked Questions</h1>
      <p>Review quick help guides or start a verified support ticket backed by your real BiteWay order and refund records.</p>

      <div className="bw-row-gap-md">
        {user ? (
          <>
            <button
              type="button"
              className="commerce-action"
              onClick={() => openLiveChatBox({ channelType: "CUSTOMER_SUPPORT", ...(orderId.trim() ? { orderId: orderId.trim() } : {}) })}
            >
              Open Live Support Chat
            </button>
            <button type="button" className="commerce-action secondary" onClick={() => setRetryCount((c) => c + 1)}>
              Refresh tickets
            </button>
          </>
        ) : (
          <Link className="commerce-action" href="/login?next=%2Fsupport">Sign in for ticket support &amp; live chat</Link>
        )}
        <Link className="commerce-action secondary" href="/refund-policy">Refund policy</Link>
        <Link className="commerce-action secondary" href="/cancellation-policy">Cancellation policy</Link>
        <Link className="commerce-action secondary" href="/delivery-policy">Delivery policy</Link>
      </div>

      {actionError && <p className="commerce-error" role="alert">{actionError}</p>}
      {notice && <p className="commerce-success" role="status">{notice}</p>}

      {user ? (
        <div className="customer-order-detail-grid bw-mt-md">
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
              {recentOrders.length > 0 && (
                <label className="auth-field"><span>Select recent order (optional)</span>
                  <select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
                    <option value="">No specific order</option>
                    {recentOrders.map((ord) => (
                      <option key={ord.id} value={ord.id}>
                        #{ord.orderReference} · {ord.restaurant?.name || "Order"} ({ord.status})
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="auth-field"><span>Order ID (optional)</span><input value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="Paste full 24-character order ID if applicable" /></label>
              <label className="auth-field"><span>Subject</span><input value={subject} onChange={(e) => setSubject(e.target.value)} minLength={3} maxLength={160} required /></label>
              <label className="auth-field"><span>How can we help?</span><textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} minLength={3} maxLength={2000} required /></label>
              <button className="commerce-action" type="submit" disabled={busy}>{busy ? "Sending…" : "Ask AI Support"}</button>
            </form>

            <h2 className="bw-mt-lg">Your tickets ({tickets.length})</h2>
            {loading && <SkeletonOrderList count={3} />}
            {!loading && loadError && (
              <CustomerStateBanner
                title="Tickets could not be loaded"
                message={loadError}
                onRetry={() => setRetryCount((c) => c + 1)}
              />
            )}
            {!loading && !loadError && tickets.length === 0 && (
              <p className="customer-order-muted">No support tickets yet. Use the form above if you need help with an order.</p>
            )}
            {!loading && !loadError && tickets.length > 0 && (
              <div className="customer-order-list">
                {tickets.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`customer-order-card bw-btn-left${t.id === selectedId ? " selected" : ""}`}
                    onClick={() => { setSelectedId(t.id); setActionError(""); }}
                  >
                    <strong>#{t.ticketReference ?? t.id.slice(-8).toUpperCase()} · {t.subject}</strong>
                    <small>{t.category} · {t.status} · {new Date(t.updatedAt).toLocaleString()}</small>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="customer-order-panel">
            <h2>{selected ? `#${selected.ticketReference ?? selected.id.slice(-8).toUpperCase()} · ${selected.subject}` : "Conversation"}</h2>
            {!selected ? <p className="customer-order-muted">Select a ticket or create a new one.</p> : <>
              <p className="customer-order-muted">Status: <strong>{selected.status}</strong>{selected.orderReference ? ` · Order #${selected.orderReference}` : ""}</p>
              <div className="customer-order-item-list">
                {selected.messages.map((m, idx) => (
                  <article key={`${selected.id}-${m.at}-${idx}`}>
                    <div>
                      <strong>{m.senderRole === "USER" ? "You" : m.senderRole === "AI_ASSISTANT" ? "BiteWay AI Assistant" : "Support Admin"}</strong>
                      <p>{m.content}</p>
                      <small>{new Date(m.at).toLocaleString()}</small>
                    </div>
                  </article>
                ))}
              </div>
              {selected.status !== "RESOLVED" && (
                <form className="auth-form bw-mt-md" onSubmit={(e) => void submitReply(e)}>
                  <label className="auth-field"><span>Reply</span><textarea value={replyText} onChange={(e) => setReplyText(e.target.value)} rows={2} minLength={2} maxLength={2000} required /></label>
                  <div className="bw-row-gap-md">
                    <button className="commerce-action" type="submit" disabled={busy || replyText.trim().length < 2}>
                      {busy ? "Sending…" : "Send message"}
                    </button>
                    {selected.status === "OPEN" && (
                      <button className="commerce-action secondary" type="button" disabled={busy} onClick={() => void escalate()}>
                        Escalate to Support Team
                      </button>
                    )}
                  </div>
                </form>
              )}
            </>}
          </section>
        </div>
      ) : null}

      <section className="customer-order-panel bw-mt-lg" aria-label="Frequently asked questions">
        <h2>Frequently Asked Questions</h2>
        <div className="customer-order-item-list">
          {SUPPORT_FAQS.map((item) => (
            <article key={item.q}>
              <div>
                <strong>{item.q}</strong>
                <p>{item.a}</p>
              </div>
            </article>
          ))}
        </div>
      </section>
    </section>
  </main>;
}

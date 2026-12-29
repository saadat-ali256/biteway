"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { CustomerStateBanner, SkeletonOrderList } from "@/components/loading/CustomerSkeletons";
import { useAuth } from "@/components/auth/AuthProvider";
import { LiveChatWorkspace } from "@/components/chat/LiveChatWorkspace";
import { logout } from "@/services/authService";
import {
  listAdminSupportTickets,
  replyAdminSupportTicket,
  type SupportTicket
} from "@/services/marketplaceService";

export default function AdminSupportInboxPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [initialConversationId, setInitialConversationId] = useState("");
  const [activeTab, setActiveTab] = useState<"live-chat" | "issues">("live-chat");
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [statusFilter, setStatusFilter] = useState<"" | "OPEN" | "ESCALATED" | "RESOLVED">("");
  const [ticketSearch, setTicketSearch] = useState("");
  const [selectedTicketId, setSelectedTicketId] = useState("");
  const [ticketReply, setTicketReply] = useState("");
  const [resolveTicket, setResolveTicket] = useState(true);
  const [ticketLoading, setTicketLoading] = useState(true);
  const [ticketRetry, setTicketRetry] = useState(0);
  const [ticketBusy, setTicketBusy] = useState(false);
  const replyLockRef = useRef(false);
  const [ticketError, setTicketError] = useState("");
  const [replyError, setReplyError] = useState("");
  const [ticketNotice, setTicketNotice] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cid = (params.get("conversationId") ?? "").trim();
    if (cid) setInitialConversationId(cid);
  }, []);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login?next=%2Fadmin%2Fsupport");
      return;
    }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return;
    let active = true;
    setTicketLoading(true);
    setTicketError("");
    listAdminSupportTickets()
      .then((list) => {
        if (!active) return;
        setTickets(list);
        if (list.length > 0) setSelectedTicketId((curr) => curr || list[0].id);
      })
      .catch((error) => {
        if (active) setTicketError(error instanceof Error ? error.message : "Unable to load issue requests.");
      })
      .finally(() => {
        if (active) setTicketLoading(false);
      });
    return () => { active = false; };
  }, [router, sessionLoading, ticketRetry, user]);

  const filteredTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    return tickets.filter((ticket) => {
      if (statusFilter && ticket.status !== statusFilter) return false;
      if (!q) return true;
      const ref = (ticket.ticketReference ?? ticket.id.slice(-8)).toLowerCase();
      return (
        ticket.subject.toLowerCase().includes(q) ||
        ref.includes(q) ||
        (ticket.userName ?? "").toLowerCase().includes(q) ||
        (ticket.orderReference ?? "").toLowerCase().includes(q)
      );
    });
  }, [statusFilter, ticketSearch, tickets]);

  if (sessionLoading || !user) {
    return <AdminSessionLoading />;
  }

  if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") {
    return (
      <main className="admin-gate">
        <section>
          <span className="admin-gate-icon">403</span>
          <h1>Administrator access required</h1>
          <Link className="admin-primary-button" href="/">
            Return to BiteWay
          </Link>
        </section>
      </main>
    );
  }

  async function signOut() {
    setLoggingOut(true);
    try {
      await logout();
      clearUser();
      router.replace("/login");
    } finally {
      setLoggingOut(false);
    }
  }

  async function submitTicketReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = ticketReply.trim();
    if (!selectedTicket || text.length < 2 || ticketBusy || replyLockRef.current) return;
    replyLockRef.current = true;
    setTicketBusy(true);
    setReplyError("");
    setTicketNotice("");
    try {
      const updated = await replyAdminSupportTicket(selectedTicket.id, text, resolveTicket);
      setTickets((previous) => previous.map((ticket) => ticket.id === updated.id ? updated : ticket));
      setTicketReply("");
      setTicketNotice(resolveTicket ? "Reply sent and issue resolved." : "Reply sent to the support conversation.");
    } catch (error) {
      setReplyError(error instanceof Error ? error.message : "Unable to send support reply.");
    } finally {
      replyLockRef.current = false;
      setTicketBusy(false);
    }
  }

  const selectedTicket = tickets.find((ticket) => ticket.id === selectedTicketId) ?? null;
  const openTicketCount = tickets.filter((ticket) => ticket.status !== "RESOLVED").length;

  return (
    <div className="admin-shell">
      <AdminSidebar
        user={user}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onLogout={() => void signOut()}
        loggingOut={loggingOut}
        currentSection="support"
      />
      <div className="admin-main">
        <AdminHeader user={user} section="Support" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((o) => !o)} />
        <main className="admin-content bw-dash-view">
          <section className="admin-page-heading">
            <div>
              <span className="admin-eyebrow">LIVE SUPPORT &amp; MODERATION</span>
              <h1>Support Inbox</h1>
              <p>
                Handle live conversations and review issues that BiteWay AI could not resolve from available records.
              </p>
            </div>
          </section>

          <div className="bw-seg-tabs" role="tablist" aria-label="Support inbox views">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "live-chat"}
              className={activeTab === "live-chat" ? "is-active" : ""}
              onClick={() => setActiveTab("live-chat")}
            >
              Live chat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "issues"}
              className={activeTab === "issues" ? "is-active" : ""}
              onClick={() => setActiveTab("issues")}
            >
              AI issue requests ({openTicketCount})
            </button>
          </div>

          {activeTab === "live-chat" ? (
            <LiveChatWorkspace
              isAdminInbox
              initialConversationId={initialConversationId || undefined}
            />
          ) : (
            <section className="admin-support-ticket-layout" role="tabpanel">
              <div className="admin-activity">
                <div className="admin-section-heading">
                  <div><span className="admin-eyebrow">AI ESCALATIONS</span><h2>Issue requests ({filteredTickets.length})</h2></div>
                  <button type="button" className="admin-secondary-button" onClick={() => setTicketRetry((n) => n + 1)}>
                    Refresh
                  </button>
                </div>
                <div className="bw-row-gap-md bw-mt-md">
                  <input
                    type="search"
                    placeholder="Search reference, subject, user…"
                    value={ticketSearch}
                    onChange={(e) => setTicketSearch(e.target.value)}
                    aria-label="Search support tickets"
                  />
                  <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} aria-label="Filter tickets by status">
                    <option value="">All statuses</option>
                    <option value="ESCALATED">Escalated</option>
                    <option value="OPEN">Open</option>
                    <option value="RESOLVED">Resolved</option>
                  </select>
                </div>
                {ticketLoading && <SkeletonOrderList count={3} />}
                {!ticketLoading && ticketError && (
                  <CustomerStateBanner
                    title="Issue requests could not be loaded"
                    message={ticketError}
                    onRetry={() => setTicketRetry((n) => n + 1)}
                  />
                )}
                {!ticketLoading && !ticketError && filteredTickets.length === 0 && (
                  <p>No support issues match this filter.</p>
                )}
                {!ticketLoading && !ticketError && filteredTickets.length > 0 && (
                  <div className="admin-support-ticket-list">
                    {filteredTickets.map((ticket) => (
                      <button
                        key={ticket.id}
                        type="button"
                        className={`admin-support-ticket-option${ticket.id === selectedTicketId ? " selected" : ""}`}
                        onClick={() => {
                          setSelectedTicketId(ticket.id);
                          setTicketReply("");
                          setReplyError("");
                          setTicketNotice("");
                        }}
                      >
                        <strong>#{ticket.ticketReference ?? ticket.id.slice(-8).toUpperCase()} · {ticket.subject}</strong>
                        <span>{ticket.userName || ticket.userRole} · {ticket.category}</span>
                        <small>{ticket.status}{ticket.orderReference ? ` · Order #${ticket.orderReference}` : ""} · {new Date(ticket.updatedAt).toLocaleString()}</small>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="admin-activity">
                <div className="admin-section-heading">
                  <div><span className="admin-eyebrow">ISSUE DETAILS</span><h2>{selectedTicket ? `#${selectedTicket.ticketReference ?? selectedTicket.id.slice(-8).toUpperCase()} · ${selectedTicket.subject}` : "Select an issue"}</h2></div>
                  {selectedTicket && <span className={`admin-support-status ${selectedTicket.status.toLowerCase()}`}>{selectedTicket.status}</span>}
                </div>
                {!selectedTicket ? <p>Select an issue request to review the conversation.</p> : <>
                  <p className="admin-support-ticket-meta">
                    {selectedTicket.userName || selectedTicket.userRole} · {selectedTicket.userRole} · {selectedTicket.category}
                    {selectedTicket.orderReference ? ` · Order #${selectedTicket.orderReference}` : ""}
                  </p>
                  <div className="admin-support-messages">
                    {selectedTicket.messages.map((message, index) => (
                      <article key={`${selectedTicket.id}-${message.at}-${index}`} className="admin-support-message">
                        <strong>{message.senderRole === "AI_ASSISTANT" ? "BiteWay AI" : message.senderRole === "ADMIN" ? "Admin" : selectedTicket.userName || "User"}</strong>
                        <p>{message.content}</p>
                        <small>{new Date(message.at).toLocaleString()}</small>
                      </article>
                    ))}
                  </div>
                  {selectedTicket.status !== "RESOLVED" && (
                    <form className="admin-support-reply-form" onSubmit={(event) => void submitTicketReply(event)}>
                      <label>
                        Admin reply
                        <textarea
                          value={ticketReply}
                          onChange={(event) => setTicketReply(event.target.value)}
                          rows={3}
                          minLength={2}
                          maxLength={2000}
                          required
                        />
                      </label>
                      <label className="admin-support-resolve-toggle">
                        <input type="checkbox" checked={resolveTicket} onChange={(event) => setResolveTicket(event.target.checked)} />
                        Resolve this issue after replying
                      </label>
                      {replyError && <p className="admin-inline-error" role="alert">{replyError}</p>}
                      <button type="submit" className="admin-primary-button" disabled={ticketBusy || ticketReply.trim().length < 2}>
                        {ticketBusy ? "Sending…" : resolveTicket ? "Reply & resolve" : "Send reply"}
                      </button>
                    </form>
                  )}
                  {ticketNotice && <p className="admin-support-success" role="status">{ticketNotice}</p>}
                </>}
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

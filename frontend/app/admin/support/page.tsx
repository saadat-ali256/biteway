"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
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
  const [selectedTicketId, setSelectedTicketId] = useState("");
  const [ticketReply, setTicketReply] = useState("");
  const [resolveTicket, setResolveTicket] = useState(true);
  const [ticketLoading, setTicketLoading] = useState(true);
  const [ticketBusy, setTicketBusy] = useState(false);
  const [ticketError, setTicketError] = useState("");
  const [ticketNotice, setTicketNotice] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cid = (params.get("conversationId") ?? "").trim();
    if (cid) setInitialConversationId(cid);
  }, []);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return;
    listAdminSupportTickets()
      .then((list) => {
        setTickets(list);
        if (list.length > 0) setSelectedTicketId(list[0].id);
      })
      .catch((error) => setTicketError(error instanceof Error ? error.message : "Unable to load issue requests."))
      .finally(() => setTicketLoading(false));
  }, [router, sessionLoading, user]);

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
    if (!selectedTicket || text.length < 2) return;
    setTicketBusy(true);
    setTicketError("");
    setTicketNotice("");
    try {
      const updated = await replyAdminSupportTicket(selectedTicket.id, text, resolveTicket);
      setTickets((previous) => previous.map((ticket) => ticket.id === updated.id ? updated : ticket));
      setTicketReply("");
      setTicketNotice(resolveTicket ? "Reply sent and issue resolved." : "Reply sent to the support conversation.");
    } catch (error) {
      setTicketError(error instanceof Error ? error.message : "Unable to send support reply.");
    } finally {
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
        <AdminHeader user={user} menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((o) => !o)} />
        <main className="admin-content">
          <section className="admin-page-heading">
            <div>
              <span className="admin-eyebrow">LIVE SUPPORT &amp; MODERATION</span>
              <h1>Support Inbox</h1>
              <p>
                Handle live conversations and review issues that BiteWay AI could not resolve from available records.
              </p>
            </div>
          </section>

          <div className="admin-support-tabs" role="tablist" aria-label="Support inbox views">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "live-chat"}
              className={activeTab === "live-chat" ? "admin-primary-button" : "restaurant-action-secondary"}
              onClick={() => setActiveTab("live-chat")}
            >
              Live chat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "issues"}
              className={activeTab === "issues" ? "admin-primary-button" : "restaurant-action-secondary"}
              onClick={() => setActiveTab("issues")}
            >
              AI issue requests <span>{openTicketCount}</span>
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
                  <div><span className="admin-eyebrow">AI ESCALATIONS</span><h2>Issue requests ({tickets.length})</h2></div>
                </div>
                {ticketError && <p className="admin-inline-error" role="alert">{ticketError}</p>}
                {ticketLoading ? <p role="status">Loading issue requests…</p> : tickets.length === 0 ? (
                  <p>No support issues have been submitted.</p>
                ) : (
                  <div className="admin-support-ticket-list">
                    {tickets.map((ticket) => (
                      <button
                        key={ticket.id}
                        type="button"
                        className={`admin-support-ticket-option${ticket.id === selectedTicketId ? " selected" : ""}`}
                        onClick={() => {
                          setSelectedTicketId(ticket.id);
                          setTicketReply("");
                          setTicketNotice("");
                        }}
                      >
                        <strong>{ticket.subject}</strong>
                        <span>{ticket.userName || ticket.userRole} · {ticket.category}</span>
                        <small>{ticket.status}{ticket.orderReference ? ` · Order #${ticket.orderReference}` : ""} · {new Date(ticket.updatedAt).toLocaleString()}</small>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="admin-activity">
                <div className="admin-section-heading">
                  <div><span className="admin-eyebrow">ISSUE DETAILS</span><h2>{selectedTicket?.subject ?? "Select an issue"}</h2></div>
                  {selectedTicket && <span className={`admin-support-status ${selectedTicket.status.toLowerCase()}`}>{selectedTicket.status}</span>}
                </div>
                {!selectedTicket ? <p>Select an issue request to review the conversation.</p> : <>
                  <p className="admin-support-ticket-meta">
                    {selectedTicket.userName || selectedTicket.userRole} · {selectedTicket.userRole} · {selectedTicket.category}
                    {selectedTicket.orderReference ? ` · Order #${selectedTicket.orderReference}` : ""}
                  </p>
                  <div className="admin-support-messages">
                    {selectedTicket.messages.map((message, index) => (
                      <article key={`${selectedTicket.id}-${index}`} className="admin-support-message">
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

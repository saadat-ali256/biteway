"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "@/components/auth/AuthProvider";
import { ApiError, apiBaseUrl, resolveApiUrl } from "@/services/apiClient";
import { BITEWAY_CLOSE_CHAT_EVENT } from "@/services/floatingDockEvents";
import {
  adminListChatDirectory,
  adminListChatReports,
  adminListSupportInbox,
  adminModerateChatReport,
  adminUpdateSupportConversation,
  createOrOpenConversation,
  getConversationMessages,
  listMyConversations,
  markConversationDelivered,
  markConversationRead,
  reportChat,
  sendChatMessage,
  type AdminSupportInboxResponse,
  type ChatChannelType,
  type ChatConversationSummary,
  type ChatMessageItem,
  type ChatReportItem
} from "@/services/chatService";
import "./chat.css";

interface LiveChatWorkspaceProps {
  initialConversationId?: string;
  autoOpenParams?: {
    channelType: ChatChannelType;
    orderId?: string;
    deliveryId?: string;
    restaurantId?: string;
    targetUserId?: string;
    subject?: string;
  } | null;
  openRequestToken?: number;
  compact?: boolean;
  isAdminInbox?: boolean;
}

const CHANNEL_LABELS: Record<ChatChannelType, string> = {
  CUSTOMER_RESTAURANT: "Customer ↔ Restaurant",
  CUSTOMER_RIDER: "Customer ↔ Rider",
  RIDER_RESTAURANT: "Rider ↔ Restaurant",
  CUSTOMER_SUPPORT: "Customer Support",
  RESTAURANT_SUPPORT: "Restaurant Support",
  RIDER_SUPPORT: "Rider Support",
  ADMIN_DIRECT: "Admin Direct"
};

function makeClientMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function LiveChatWorkspace({
  initialConversationId,
  autoOpenParams,
  openRequestToken = 0,
  compact = false,
  isAdminInbox = false
}: LiveChatWorkspaceProps) {
  const { user } = useAuth();
  const socketRef = useRef<Socket | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const typingTimerRef = useRef<number | null>(null);
  const lastHandledRequestRef = useRef<string>("");
  const selectedIdRef = useRef<string>(initialConversationId ?? "");
  const wasConnectedRef = useRef(false);

  const [viewTab, setViewTab] = useState<"chats" | "reports" | "directory">("chats");
  const [socketConnected, setSocketConnected] = useState(false);

  const [conversations, setConversations] = useState<ChatConversationSummary[]>([]);
  const [inboxStats, setInboxStats] = useState<AdminSupportInboxResponse["stats"] | null>(null);
  const [adminsList, setAdminsList] = useState<AdminSupportInboxResponse["admins"]>([]);
  const [reports, setReports] = useState<ChatReportItem[]>([]);
  const [directory, setDirectory] = useState<Array<{ userId: string; name: string; role: string; restaurantName: string | null }>>([]);

  const [searchQuery, setSearchQuery] = useState("");
  const [channelFilter, setChannelFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<"" | "OPEN" | "CLOSED">("");
  const [assignmentFilter, setAssignmentFilter] = useState<string>("all");

  const [selectedId, setSelectedId] = useState<string>(initialConversationId ?? "");
  const [activeConv, setActiveConv] = useState<ChatConversationSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [msgPage, setMsgPage] = useState(1);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [draftText, setDraftText] = useState("");
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);

  const [reportingMsg, setReportingMsg] = useState<ChatMessageItem | null>(null);
  const [reportReason, setReportReason] = useState<"SPAM" | "HARASSMENT" | "FRAUD" | "INAPPROPRIATE" | "PRIVACY" | "OTHER">("INAPPROPRIATE");
  const [reportDetails, setReportDetails] = useState("");

  const [directorySearch, setDirectorySearch] = useState("");
  const conversationsRef = useRef<ChatConversationSummary[]>([]);
  conversationsRef.current = conversations;
  selectedIdRef.current = selectedId;

  const closeConversation = useCallback((conversationId: string) => {
    setConversations((prev) => prev.filter((conversation) => conversation.id !== conversationId));
    if (selectedIdRef.current !== conversationId) return;
    setSelectedId("");
    setActiveConv(null);
    setMessages([]);
    window.dispatchEvent(new Event(BITEWAY_CLOSE_CHAT_EVENT));
  }, []);

  const loadConversations = useCallback(async () => {
    if (!user) return;
    setLoadingList(true);
    setError("");
    try {
      if (isAdminInbox) {
        const res = await adminListSupportInbox({
          q: searchQuery.trim() || undefined,
          channelType: (channelFilter || undefined) as ChatChannelType | undefined,
          status: statusFilter || undefined,
          assignment: assignmentFilter
        });
        setConversations(res.conversations);
        setInboxStats(res.stats);
        setAdminsList(res.admins);
        const shouldSelectFirst = typeof window === "undefined" || (!compact && window.innerWidth > 820);
        setSelectedId((curr) => curr || (autoOpenParams || !shouldSelectFirst ? "" : res.conversations[0]?.id || ""));
      } else {
        const res = await listMyConversations({
          q: searchQuery.trim() || undefined,
          channelType: (channelFilter || undefined) as ChatChannelType | undefined,
          status: statusFilter || undefined
        });
        setConversations(res.conversations);
        const shouldSelectFirst = typeof window === "undefined" || (!compact && window.innerWidth > 820);
        setSelectedId((curr) => curr || (autoOpenParams || !shouldSelectFirst ? "" : res.conversations[0]?.id || ""));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load conversations.");
    } finally {
      setLoadingList(false);
    }
  }, [assignmentFilter, autoOpenParams, channelFilter, compact, isAdminInbox, searchQuery, statusFilter, user]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (initialConversationId) {
      setSelectedId(initialConversationId);
    }
  }, [initialConversationId, openRequestToken]);

  useEffect(() => {
    if (!user || !autoOpenParams) return;
    const signature = `${openRequestToken}:${JSON.stringify(autoOpenParams)}`;
    if (lastHandledRequestRef.current === signature) return;
    lastHandledRequestRef.current = signature;
    setViewTab("chats");
    createOrOpenConversation(autoOpenParams)
      .then((conv) => {
        setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
        setSelectedId(conv.id);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Unable to open requested conversation.");
      });
  }, [autoOpenParams, openRequestToken, user]);

  const loadMessages = useCallback(
    async (convId: string, pageNum = 1, appendOlder = false) => {
      if (!convId || !user) return;
      setLoadingThread(true);
      setError("");
      try {
        const res = await getConversationMessages(convId, { page: pageNum, limit: 30 });
        setActiveConv(res.conversation);
        setMsgPage(res.pagination.page);
        setHasOlderMessages(res.pagination.hasNextPage);
        setMessages((prev) => {
          if (!appendOlder) return res.messages;
          const existingIds = new Set(prev.map((m) => m.id));
          return [...res.messages.filter((m) => !existingIds.has(m.id)), ...prev];
        });
        await markConversationDelivered(convId).catch(() => undefined);
        await markConversationRead(convId).catch(() => undefined);
        setConversations((prev) => prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c)));
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          closeConversation(convId);
          return;
        }
        setError(err instanceof Error ? err.message : "Unable to load conversation messages.");
      } finally {
        setLoadingThread(false);
      }
    },
    [closeConversation, user]
  );

  const loadMessagesRef = useRef(loadMessages);
  loadMessagesRef.current = loadMessages;
  const loadConversationsRef = useRef(loadConversations);
  loadConversationsRef.current = loadConversations;

  useEffect(() => {
    if (!selectedId) {
      setActiveConv(null);
      setMessages([]);
      return;
    }
    setTypingUsers([]);
    void loadMessages(selectedId, 1, false);
  }, [selectedId, loadMessages]);

  const joinChatRoom = useCallback((socket: Socket, convId: string) => {
    if (!convId) return;
    socket.emit(
      "chat:join",
      { conversationId: convId },
      (ack?: { ok?: boolean; presence?: Array<{ userId: string; online: boolean; lastSeenAt: string | null }> }) => {
        if (ack?.ok && ack.presence) {
          const map = new Map(ack.presence.map((p) => [p.userId, p]));
          setActiveConv((prev) => {
            if (!prev || prev.id !== convId) return prev;
            return {
              ...prev,
              participants: prev.participants.map((p) => {
                const live = map.get(p.userId);
                return live ? { ...p, online: live.online, lastSeenAt: live.lastSeenAt } : p;
              })
            };
          });
          setConversations((prev) =>
            prev.map((c) =>
              c.id !== convId
                ? c
                : {
                    ...c,
                    participants: c.participants.map((p) => {
                      const live = map.get(p.userId);
                      return live ? { ...p, online: live.online, lastSeenAt: live.lastSeenAt } : p;
                    })
                  }
            )
          );
        }
      }
    );
  }, []);

  // Persistent Socket.IO connection + reconnection sync
  useEffect(() => {
    if (!user) return;
    wasConnectedRef.current = false;
    const socket = io(apiBaseUrl, {
      withCredentials: true,
      transports: ["websocket", "polling"],
      reconnection: true
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      const isReconnect = wasConnectedRef.current;
      wasConnectedRef.current = true;
      setSocketConnected(true);
      const activeId = selectedIdRef.current;
      if (activeId) {
        joinChatRoom(socket, activeId);
        if (isReconnect) {
          void loadMessagesRef.current(activeId, 1, false);
        }
      }
      if (isReconnect) {
        void loadConversationsRef.current();
      }
    });

    socket.on("disconnect", () => {
      setSocketConnected(false);
    });

    socket.on("chat:message:new", (msg: ChatMessageItem) => {
      const activeId = selectedIdRef.current;
      const preview = msg.body || (msg.attachment ? `Attachment: ${msg.attachment.originalName}` : "");
      const knownConv = conversationsRef.current.some((c) => c.id === msg.conversationId);

      if (msg.conversationId === activeId) {
        setMessages((prev) => {
          const exists = prev.some(
            (m) => m.id === msg.id || (msg.clientMessageId && m.clientMessageId === msg.clientMessageId)
          );
          if (exists) return prev;
          return [...prev, msg];
        });
        setConversations((prev) =>
          prev.map((c) =>
            c.id === msg.conversationId
              ? { ...c, lastMessageText: preview, lastMessageAt: msg.createdAt, unreadCount: 0 }
              : c
          )
        );
        if (msg.senderId !== user.id) {
          void markConversationDelivered(msg.conversationId).catch(() => undefined);
          void markConversationRead(msg.conversationId).catch(() => undefined);
        }
      } else {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === msg.conversationId
              ? {
                  ...c,
                  lastMessageText: preview,
                  lastMessageAt: msg.createdAt,
                  unreadCount: msg.senderId === user.id ? c.unreadCount : c.unreadCount + 1
                }
              : c
          )
        );
      }

      if (!knownConv) {
        void loadConversationsRef.current();
      }
    });

    socket.on(
      "chat:receipt",
      (payload: { conversationId: string; userId: string; kind: "delivered" | "read"; messageIds: string[]; at: string }) => {
        if (payload.conversationId !== selectedIdRef.current) return;
        const idSet = new Set(payload.messageIds);
        setMessages((prev) =>
          prev.map((m) => {
            if (!idSet.has(m.id)) return m;
            const receipt = { userId: payload.userId, at: payload.at };
            const deliveredTo = m.deliveredTo.some((r) => r.userId === payload.userId)
              ? m.deliveredTo
              : [...m.deliveredTo, receipt];
            const readBy =
              payload.kind === "read"
                ? m.readBy.some((r) => r.userId === payload.userId)
                  ? m.readBy
                  : [...m.readBy, receipt]
                : m.readBy;
            return { ...m, deliveredTo, readBy };
          })
        );
      }
    );

    socket.on("chat:typing", (payload: { conversationId: string; userId: string; isTyping: boolean }) => {
      if (payload.conversationId !== selectedIdRef.current || payload.userId === user.id) return;
      setTypingUsers((prev) => {
        if (payload.isTyping) return prev.includes(payload.userId) ? prev : [...prev, payload.userId];
        return prev.filter((id) => id !== payload.userId);
      });
    });

    socket.on(
      "chat:presence",
      (payload: { conversationId: string; userId: string; online: boolean; lastSeenAt: string | null }) => {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === payload.conversationId
              ? {
                  ...c,
                  participants: c.participants.map((p) =>
                    p.userId === payload.userId ? { ...p, online: payload.online, lastSeenAt: payload.lastSeenAt } : p
                  )
                }
              : c
          )
        );
        if (payload.conversationId !== selectedIdRef.current) return;
        setActiveConv((prev) =>
          prev && prev.id === payload.conversationId
            ? {
                ...prev,
                participants: prev.participants.map((p) =>
                  p.userId === payload.userId ? { ...p, online: payload.online, lastSeenAt: payload.lastSeenAt } : p
                )
              }
            : prev
        );
      }
    );

    socket.on(
      "chat:conversation:updated",
      (payload: { conversationId: string; status?: "OPEN" | "CLOSED"; lastMessageText?: string; lastMessageAt?: string; assignedAdminId?: string | null }) => {
        if (payload.status === "CLOSED" && !isAdminInbox) {
          setConversations((prev) => prev.filter((c) => c.id !== payload.conversationId));
          if (selectedIdRef.current === payload.conversationId) {
            socket.emit("chat:leave", { conversationId: payload.conversationId });
            setSelectedId("");
            setActiveConv(null);
            setMessages([]);
            window.dispatchEvent(new Event(BITEWAY_CLOSE_CHAT_EVENT));
          }
          return;
        }
        setConversations((prev) =>
          prev.map((c) => (c.id === payload.conversationId ? { ...c, ...payload } : c))
        );
        setActiveConv((prev) => (prev && prev.id === payload.conversationId ? { ...prev, ...payload } : prev));
        if (payload.status === "OPEN" && !isAdminInbox) {
          void loadConversationsRef.current();
        }
      }
    );

    return () => {
      if (typingTimerRef.current) {
        window.clearTimeout(typingTimerRef.current);
        typingTimerRef.current = null;
      }
      setSocketConnected(false);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [isAdminInbox, user?.id, joinChatRoom]);

  // Join/leave rooms without tearing down the Socket.IO connection
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !socketConnected || !selectedId || activeConv?.status === "CLOSED") return;
    joinChatRoom(socket, selectedId);
    return () => {
      socket.emit("chat:leave", { conversationId: selectedId });
    };
  }, [activeConv?.status, selectedId, socketConnected, joinChatRoom]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  useEffect(() => {
    if (!isAdminInbox || viewTab !== "reports") return;
    adminListChatReports()
      .then((res) => setReports(res.reports))
      .catch(() => undefined);
  }, [isAdminInbox, viewTab]);

  useEffect(() => {
    if (!isAdminInbox || viewTab !== "directory") return;
    adminListChatDirectory({ q: directorySearch.trim() || undefined })
      .then(setDirectory)
      .catch(() => undefined);
  }, [isAdminInbox, viewTab, directorySearch]);

  const otherParticipants = useMemo(
    () => (activeConv ? activeConv.participants.filter((p) => !p.isSelf) : []),
    [activeConv]
  );

  function handleDraftChange(next: string) {
    setDraftText(next);
    if (!socketRef.current || !selectedId) return;
    socketRef.current.emit("chat:typing", { conversationId: selectedId, isTyping: next.length > 0 });
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      socketRef.current?.emit("chat:typing", { conversationId: selectedId, isTyping: false });
    }, 1500);
  }

  function handleAttachmentSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    if (!file) {
      setAttachmentFile(null);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Attachment size cannot exceed 5 MB.");
      event.target.value = "";
      return;
    }
    setAttachmentFile(file);
    setError("");
  }

  async function handleSendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || sending) return;
    const text = draftText.trim();
    if (!text && !attachmentFile) return;

    setSending(true);
    setError("");
    const clientMessageId = makeClientMessageId();
    try {
      const res = await sendChatMessage(selectedId, {
        body: text,
        clientMessageId,
        attachment: attachmentFile
      });
      const newMessages = [res.message, ...(res.assistantMessage ? [res.assistantMessage] : [])];
      setMessages((prev) => {
        const next = [...prev];
        for (const message of newMessages) {
          const exists = next.some(
            (item) => item.id === message.id || (message.clientMessageId && item.clientMessageId === message.clientMessageId)
          );
          if (!exists) next.push(message);
        }
        return next;
      });
      setDraftText("");
      setAttachmentFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      socketRef.current?.emit("chat:typing", { conversationId: selectedId, isTyping: false });
      void loadConversations();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        closeConversation(selectedId);
        return;
      }
      setError(err instanceof Error ? err.message : "Unable to send message.");
    } finally {
      setSending(false);
    }
  }

  async function handleStartSupportChat() {
    if (!user) return;
    setError("");
    const channel: ChatChannelType =
      user.role === "RIDER"
        ? "RIDER_SUPPORT"
        : user.role === "RESTAURANT_OWNER" || user.role === "RESTAURANT"
          ? "RESTAURANT_SUPPORT"
          : "CUSTOMER_SUPPORT";
    try {
      const conv = await createOrOpenConversation({
        channelType: channel,
        subject: "Live Support Request"
      });
      setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
      setSelectedId(conv.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to open support conversation.");
    }
  }

  async function handleOpenAttachment(url: string) {
    try {
      const res = await fetch(resolveApiUrl(url), { credentials: "include" });
      if (!res.ok) throw new Error("Unable to load attachment.");
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      window.open(objUrl, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to open attachment.");
    }
  }

  async function handleSubmitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId) return;
    try {
      await reportChat({
        conversationId: selectedId,
        messageId: reportingMsg?.id,
        reason: reportReason,
        details: reportDetails.trim()
      });
      setReportingMsg(null);
      setReportDetails("");
      setNotice("Report submitted for admin review.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit report.");
    }
  }

  async function handleAdminUpdate(payload: { assignedAdminId?: string | null; status?: "OPEN" | "CLOSED" }) {
    if (!activeConv) return;
    try {
      const updated = await adminUpdateSupportConversation(activeConv.id, payload);
      setActiveConv(updated);
      setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setNotice("Support conversation updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update conversation.");
    }
  }

  async function handleModerateReport(reportId: string, hideMessage: boolean, status: "ACTION_TAKEN" | "DISMISSED") {
    try {
      await adminModerateChatReport(reportId, { status, hideMessage, resolutionNote: status });
      const res = await adminListChatReports();
      setReports(res.reports);
      setNotice("Moderation action saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to moderate report.");
    }
  }

  function receiptLabel(msg: ChatMessageItem): string {
    if (!user || msg.senderId !== user.id) return "";
    const otherRead = msg.readBy.some((r) => r.userId !== user.id);
    if (otherRead) return "✓✓ Read";
    const otherDelivered = msg.deliveredTo.some((r) => r.userId !== user.id);
    if (otherDelivered) return "✓✓ Delivered";
    return "✓ Sent";
  }

  return (
    <div className={`bw-chat-workspace${compact ? " bw-chat-workspace--compact" : ""}`}>
      {isAdminInbox && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <button
            type="button"
            className={`bw-chat-badge${viewTab === "chats" ? " active" : ""}`}
            style={{
              cursor: "pointer",
              border: "1px solid #e4d8ce",
              background: viewTab === "chats" ? "#c8212e" : "#fff",
              color: viewTab === "chats" ? "#fff" : "#241e1f",
              padding: "7px 14px"
            }}
            onClick={() => setViewTab("chats")}
          >
            Support &amp; Chat Inbox {inboxStats ? `(${inboxStats.openCount} open)` : ""}
          </button>
          <button
            type="button"
            className="bw-chat-badge"
            style={{
              cursor: "pointer",
              border: "1px solid #e4d8ce",
              background: viewTab === "reports" ? "#c8212e" : "#fff",
              color: viewTab === "reports" ? "#fff" : "#241e1f",
              padding: "7px 14px"
            }}
            onClick={() => setViewTab("reports")}
          >
            Moderation Reports {inboxStats ? `(${inboxStats.pendingReportsCount} pending)` : ""}
          </button>
          <button
            type="button"
            className="bw-chat-badge"
            style={{
              cursor: "pointer",
              border: "1px solid #e4d8ce",
              background: viewTab === "directory" ? "#c8212e" : "#fff",
              color: viewTab === "directory" ? "#fff" : "#241e1f",
              padding: "7px 14px"
            }}
            onClick={() => setViewTab("directory")}
          >
            Message User / Rider / Owner
          </button>
        </div>
      )}

      {error && (
        <div className="commerce-empty" role="alert" style={{ padding: "10px 14px" }}>
          <p className="commerce-error" style={{ margin: 0 }}>{error}</p>
        </div>
      )}
      {notice && (
        <p role="status" style={{ margin: 0, padding: "8px 12px", borderRadius: 10, background: "#eaf7f0", color: "#0b6a44", fontSize: 13, fontWeight: 700 }}>
          {notice}
        </p>
      )}

      {isAdminInbox && viewTab === "reports" && (
        <section style={{ display: "grid", gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Chat Moderation Queue</h2>
          {reports.length === 0 && <p style={{ opacity: 0.75 }}>No chat reports found.</p>}
          {reports.map((rep) => (
            <div key={rep.id} style={{ padding: 14, border: "1px solid #e9e1d9", borderRadius: 12, background: "#fff", display: "grid", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <strong>{rep.reason} · {rep.status}</strong>
                <small>{new Date(rep.createdAt).toLocaleString()}</small>
              </div>
              {rep.messagePreview && <p style={{ margin: 0, fontSize: 13 }}>Message: “{rep.messagePreview}”</p>}
              {rep.details && <small style={{ opacity: 0.8 }}>Details: {rep.details}</small>}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                <button
                  type="button"
                  className="commerce-action secondary"
                  onClick={() => { setSelectedId(rep.conversationId); setViewTab("chats"); }}
                >
                  Inspect Thread
                </button>
                {rep.status === "PENDING" && (
                  <>
                    <button
                      type="button"
                      className="commerce-action"
                      onClick={() => void handleModerateReport(rep.id, true, "ACTION_TAKEN")}
                    >
                      Hide Message &amp; Resolve
                    </button>
                    <button
                      type="button"
                      className="commerce-action secondary"
                      onClick={() => void handleModerateReport(rep.id, false, "DISMISSED")}
                    >
                      Dismiss
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      {isAdminInbox && viewTab === "directory" && (
        <section style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              type="search"
              placeholder="Search Customer, Owner, or Rider name…"
              value={directorySearch}
              onChange={(e) => setDirectorySearch(e.target.value)}
              style={{ flex: 1, minWidth: 220, height: 38, padding: "0 12px", border: "1px solid #e9e1d9", borderRadius: 10 }}
            />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))", gap: 10 }}>
            {directory.map((entry) => (
              <div key={entry.userId} style={{ padding: 12, border: "1px solid #e9e1d9", borderRadius: 12, background: "#fff", display: "grid", gap: 6 }}>
                <span className="bw-chat-badge" style={{ justifySelf: "start" }}>{entry.role}</span>
                <strong>{entry.name}</strong>
                {entry.restaurantName && <small style={{ opacity: 0.75 }}>{entry.restaurantName}</small>}
                <button
                  type="button"
                  className="commerce-action"
                  onClick={async () => {
                    setError("");
                    setNotice("");
                    try {
                      const conv = await createOrOpenConversation({
                        channelType: "ADMIN_DIRECT",
                        targetUserId: entry.userId,
                        subject: `Direct message with ${entry.name}`
                      });
                      setConversations((prev) => [conv, ...prev.filter((c) => c.id !== conv.id)]);
                      setSelectedId(conv.id);
                      setViewTab("chats");
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Unable to open direct chat.");
                    }
                  }}
                >
                  Open Direct Chat
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {viewTab === "chats" && (
        <div className={`bw-chat-shell${compact ? " bw-chat-shell--compact" : ""} ${selectedId ? "bw-chat-shell--has-active" : "bw-chat-shell--no-active"}`}>
          <aside className="bw-chat-sidebar" aria-label="Conversations">
            <div className="bw-chat-sidebar-head">
              <div>
                <strong style={{ display: "block", fontSize: 15 }}>Messages</strong>
                <small style={{ color: socketConnected ? "#149663" : "#9e6b20", fontWeight: 700 }}>
                  {socketConnected ? "● Live connected" : "○ Reconnecting…"}
                </small>
              </div>
              {!isAdminInbox && user?.role !== "SUPER_ADMIN" && user?.role !== "ADMIN" && (
                <button type="button" className="commerce-action" style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => void handleStartSupportChat()}>
                  + Support
                </button>
              )}
            </div>

            <div className="bw-chat-sidebar-tools">
              <input
                type="search"
                placeholder="Search chats…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 6 }}>
                <select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)}>
                  <option value="">All channels</option>
                  {Object.entries(CHANNEL_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>{label}</option>
                  ))}
                </select>
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
                  <option value="">All statuses</option>
                  <option value="OPEN">Open</option>
                  <option value="CLOSED">Closed</option>
                </select>
              </div>
              {isAdminInbox && (
                <select value={assignmentFilter} onChange={(e) => setAssignmentFilter(e.target.value)}>
                  <option value="all">All assignments</option>
                  <option value="unassigned">Unassigned only</option>
                  <option value="mine">Assigned to me</option>
                </select>
              )}
            </div>

            <div className="bw-chat-thread-list">
              {loadingList && <p style={{ padding: 12, fontSize: 13, opacity: 0.7 }}>Loading chats…</p>}
              {!loadingList && conversations.length === 0 && (
                <p style={{ padding: 12, fontSize: 13, opacity: 0.75 }}>No conversations yet.</p>
              )}
              {conversations.map((conv) => {
                const others = conv.participants.filter((p) => !p.isSelf);
                const title = others.map((p) => p.displayName).join(", ") || conv.subject;
                const online = others.some((p) => p.online);
                return (
                  <button
                    key={conv.id}
                    type="button"
                    className={`bw-chat-thread-item${selectedId === conv.id ? " active" : ""}`}
                    onClick={() => setSelectedId(conv.id)}
                  >
                    <div className="bw-chat-thread-top">
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                        <span className={`bw-chat-presence-dot${online ? " online" : ""}`} />
                        <strong style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {title}
                        </strong>
                      </span>
                      {conv.unreadCount > 0 && <span className="bw-chat-unread-pill">{conv.unreadCount}</span>}
                    </div>
                    <div className="bw-chat-thread-top">
                      <span className="bw-chat-badge">{CHANNEL_LABELS[conv.channelType]}</span>
                      <small style={{ opacity: 0.7 }}>{conv.status}</small>
                    </div>
                    <small style={{ opacity: 0.75, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {conv.orderReference ? `Order #${conv.orderReference} · ` : ""}
                      {conv.lastMessageText || conv.subject || "Start chatting"}
                    </small>
                  </button>
                );
              })}
            </div>
          </aside>

          <section className="bw-chat-main" aria-label="Active conversation">
            {!activeConv ? (
              <div style={{ margin: "auto", padding: 24, textAlign: "center", opacity: 0.75 }}>
                <strong>Select a conversation</strong>
                <p style={{ fontSize: 13 }}>Choose a thread on the left or open Support chat.</p>
              </div>
            ) : (
              <>
                <header className="bw-chat-main-head">
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <button
                      type="button"
                      className="bw-chat-back-btn bw-chat-badge"
                      style={{ cursor: "pointer" }}
                      onClick={() => setSelectedId("")}
                    >
                      ← Back
                    </button>
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ display: "block", fontSize: 14 }}>
                        {otherParticipants.map((p) => p.displayName).join(", ") || activeConv.subject}
                      </strong>
                      <small style={{ opacity: 0.75 }}>
                        {CHANNEL_LABELS[activeConv.channelType]} · {activeConv.status}
                        {otherParticipants.some((p) => p.online) ? " · Online" : " · Offline"}
                      </small>
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    {isAdminInbox && (
                      <>
                        <select
                          aria-label="Assign conversation"
                          value={activeConv.assignedAdminId ?? ""}
                          onChange={(e) => void handleAdminUpdate({ assignedAdminId: e.target.value || null })}
                          style={{ height: 32, borderRadius: 8, border: "1px solid #e9e1d9", padding: "0 8px", fontSize: 12 }}
                        >
                          <option value="">Unassigned</option>
                          {adminsList.map((a) => (
                            <option key={a.id} value={a.id}>{a.name}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="bw-chat-badge"
                          style={{ cursor: "pointer", border: "1px solid #e4d8ce" }}
                          onClick={() =>
                            void handleAdminUpdate({ status: activeConv.status === "OPEN" ? "CLOSED" : "OPEN" })
                          }
                        >
                          {activeConv.status === "OPEN" ? "Close" : "Reopen"}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="bw-chat-badge"
                      style={{ cursor: "pointer", border: "1px solid #e4d8ce" }}
                      onClick={() => setReportingMsg({ id: "", conversationId: activeConv.id, senderId: "", senderRole: "", senderName: "", clientMessageId: null, body: "", attachment: null, deliveredTo: [], readBy: [], isReported: false, isHiddenByModeration: false, createdAt: "" })}
                    >
                      Report
                    </button>
                  </div>
                </header>

                {reportingMsg && (
                  <form
                    onSubmit={(e) => void handleSubmitReport(e)}
                    style={{ padding: 12, background: "#fff7f6", borderBottom: "1px solid #f0d6d3", display: "grid", gap: 8 }}
                  >
                    <strong style={{ fontSize: 13 }}>
                      Report {reportingMsg.id ? "Message" : "Conversation"}
                    </strong>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <select
                        value={reportReason}
                        onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
                        style={{ height: 34, padding: "0 8px", borderRadius: 8, border: "1px solid #e4d8ce" }}
                      >
                        <option value="INAPPROPRIATE">Inappropriate</option>
                        <option value="HARASSMENT">Harassment</option>
                        <option value="SPAM">Spam</option>
                        <option value="FRAUD">Fraud</option>
                        <option value="PRIVACY">Privacy violation</option>
                        <option value="OTHER">Other</option>
                      </select>
                      <input
                        type="text"
                        maxLength={300}
                        placeholder="Details (optional)"
                        value={reportDetails}
                        onChange={(e) => setReportDetails(e.target.value)}
                        style={{ flex: 1, minWidth: 160, height: 34, padding: "0 10px", borderRadius: 8, border: "1px solid #e4d8ce" }}
                      />
                      <button type="submit" className="commerce-action" style={{ padding: "6px 12px" }}>Submit</button>
                      <button type="button" className="commerce-action secondary" style={{ padding: "6px 12px" }} onClick={() => setReportingMsg(null)}>Cancel</button>
                    </div>
                  </form>
                )}

                <div className="bw-chat-messages">
                  {hasOlderMessages && (
                    <button
                      type="button"
                      className="bw-chat-badge"
                      style={{ alignSelf: "center", cursor: "pointer", padding: "6px 14px" }}
                      onClick={() => void loadMessages(activeConv.id, msgPage + 1, true)}
                    >
                      Load older messages
                    </button>
                  )}

                  {loadingThread && messages.length === 0 && (
                    <p style={{ fontSize: 13, opacity: 0.7 }}>Loading messages…</p>
                  )}

                  {messages.map((msg) => {
                    const isSelf = user?.id === msg.senderId;
                    const receipt = receiptLabel(msg);
                    return (
                      <article
                        key={msg.id}
                        dir="auto"
                        className={`bw-chat-bubble ${isSelf ? "self" : "other"}`}
                      >
                        <div className="bw-chat-bubble-meta">
                          <strong>{msg.senderName}</strong>
                          <span>{formatTime(msg.createdAt)}</span>
                        </div>
                        {msg.body && <p style={{ margin: 0 }}>{msg.body}</p>}
                        {msg.attachment && (
                          <button
                            type="button"
                            onClick={() => void handleOpenAttachment(msg.attachment!.url)}
                            style={{
                              maxWidth: "100%",
                              border: "1px solid rgb(0 0 0 / 15%)",
                              borderRadius: 8,
                              padding: "5px 9px",
                              background: isSelf ? "rgb(255 255 255 / 16%)" : "#f9f4ef",
                              color: "inherit",
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: "pointer",
                              textAlign: "left",
                              overflowWrap: "anywhere"
                            }}
                          >
                            📎 {msg.attachment.originalName}
                          </button>
                        )}
                        <div className="bw-chat-bubble-meta">
                          {receipt ? <small>{receipt}</small> : <span />}
                          {!isSelf && !msg.isHiddenByModeration && (
                            <button
                              type="button"
                              style={{ border: 0, background: "transparent", color: "inherit", opacity: 0.75, fontSize: 11, cursor: "pointer", padding: 0 }}
                              onClick={() => setReportingMsg(msg)}
                            >
                              Report
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}

                  {typingUsers.length > 0 && (
                    <div style={{ fontSize: 12, fontStyle: "italic", opacity: 0.75 }}>Typing…</div>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {activeConv.status === "CLOSED" ? (
                  <div style={{ padding: 12, textAlign: "center", background: "#fcf6f5", borderTop: "1px solid #f0e7df", fontSize: 13 }}>
                    This conversation is closed.
                  </div>
                ) : (
                  <form className="bw-chat-composer" onSubmit={(e) => void handleSendMessage(e)}>
                    <label
                      style={{ cursor: "pointer", padding: "6px 10px", borderRadius: 999, background: "#f5ede6", fontSize: 13 }}
                      title="Attach JPEG, PNG, WebP, or PDF (max 5 MB)"
                    >
                      📎
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        style={{ display: "none" }}
                        onChange={handleAttachmentSelect}
                      />
                    </label>
                    {attachmentFile && (
                      <small style={{ maxWidth: 110, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {attachmentFile.name}
                      </small>
                    )}
                    <textarea
                      dir="auto"
                      maxLength={2000}
                      placeholder="Write a message…"
                      aria-label="Write a message"
                      rows={1}
                      value={draftText}
                      onChange={(e) => handleDraftChange(e.target.value)}
                      disabled={sending}
                    />
                    <button type="submit" className="commerce-action" disabled={sending || (!draftText.trim() && !attachmentFile)}>
                      {sending ? "Sending…" : "Send"}
                    </button>
                  </form>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

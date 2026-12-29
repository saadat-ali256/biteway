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
  getCachedConversationMessages,
  getCachedConversations,
  getConversationMessages,
  listMyConversations,
  markConversationDelivered,
  markConversationRead,
  reportChat,
  sendChatMessage,
  setCachedConversationMessages,
  setCachedConversations,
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

  const cacheKey = user ? `${user.id}:${isAdminInbox ? "admin" : "user"}` : "";
  const [conversations, setConversations] = useState<ChatConversationSummary[]>(() =>
    cacheKey ? (getCachedConversations(cacheKey) ?? []) : []
  );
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

  const [loadingList, setLoadingList] = useState<boolean>(() => !(cacheKey && getCachedConversations(cacheKey)));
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
    const hasWarmCache = Boolean(cacheKey && getCachedConversations(cacheKey));
    if (!hasWarmCache) setLoadingList(true);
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
        if (cacheKey && !searchQuery.trim() && !channelFilter && !statusFilter && assignmentFilter === "all") {
          setCachedConversations(cacheKey, res.conversations);
        }
        setInboxStats(res.stats);
        setAdminsList(res.admins);
        const shouldSelectFirst = typeof window === "undefined" || (!compact && window.innerWidth > 820);
        setSelectedId((curr) => curr || (autoOpenParams || !shouldSelectFirst ? "" : res.conversations[0]?.id || ""));
      } else {
        const res = await listMyConversations({});
        setConversations(res.conversations);
        if (cacheKey) setCachedConversations(cacheKey, res.conversations);
        const shouldSelectFirst = typeof window === "undefined" || (!compact && window.innerWidth > 820);
        setSelectedId((curr) => curr || (autoOpenParams || !shouldSelectFirst ? "" : res.conversations[0]?.id || ""));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load conversations.");
    } finally {
      setLoadingList(false);
    }
  }, [assignmentFilter, autoOpenParams, cacheKey, channelFilter, compact, isAdminInbox, searchQuery, statusFilter, user]);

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
      if (!appendOlder && pageNum === 1) {
        const cached = getCachedConversationMessages(convId);
        if (cached) {
          setActiveConv(cached.conversation);
          setMessages(cached.messages);
        }
      }
      setError("");
      try {
        const res = await getConversationMessages(convId, { page: pageNum, limit: 30 });
        setActiveConv(res.conversation);
        setMsgPage(res.pagination.page);
        setHasOlderMessages(res.pagination.hasNextPage);
        setMessages((prev) => {
          const nextMessages = !appendOlder
            ? res.messages
            : [...res.messages.filter((m) => !new Set(prev.map((p) => p.id)).has(m.id)), ...prev];
          if (pageNum === 1 && !appendOlder) {
            setCachedConversationMessages(convId, { conversation: res.conversation, messages: nextMessages });
          }
          return nextMessages;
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
        <div className="csp-inline-b919fe4c91c3">
          <button
            type="button"
            className={`bw-chat-badge bw-chat-tab-btn${viewTab === "chats" ? " active" : ""}`}
            onClick={() => setViewTab("chats")}
          >
            Support &amp; Chat Inbox {inboxStats ? `(${inboxStats.openCount} open)` : ""}
          </button>
          <button
            type="button"
            className={`bw-chat-badge bw-chat-tab-btn${viewTab === "reports" ? " active" : ""}`}
            onClick={() => setViewTab("reports")}
          >
            Moderation Reports {inboxStats ? `(${inboxStats.pendingReportsCount} pending)` : ""}
          </button>
          <button
            type="button"
            className={`bw-chat-badge bw-chat-tab-btn${viewTab === "directory" ? " active" : ""}`}
            onClick={() => setViewTab("directory")}
          >
            Message User / Rider / Owner
          </button>
        </div>
      )}

      {error && (
        <div className="commerce-empty csp-inline-c01657e2558f" role="alert" >
          <p className="commerce-error csp-inline-eeaf79207963" >{error}</p>
          <button
            type="button"
            className="commerce-action secondary"
            onClick={() => void loadConversations()}
          >
            Retry
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="csp-inline-d94b1bf2dd64">
          {notice}
        </p>
      )}

      {isAdminInbox && viewTab === "reports" && (
        <section className="csp-inline-bb1badad51b4">
          <h2 className="csp-inline-564574067766">Chat Moderation Queue</h2>
          {reports.length === 0 && <p className="csp-inline-808db196de03">No chat reports found.</p>}
          {reports.map((rep) => (
            <div key={rep.id} className="csp-inline-07d4054a7b6c">
              <div className="csp-inline-5a32426ba3aa">
                <strong>{rep.reason} · {rep.status}</strong>
                <small>{new Date(rep.createdAt).toLocaleString()}</small>
              </div>
              {rep.messagePreview && <p className="csp-inline-3d2ec158056f">Message: “{rep.messagePreview}”</p>}
              {rep.details && <small className="csp-inline-ecc9d6c63545">Details: {rep.details}</small>}
              <div className="csp-inline-bcb1491a17a0">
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
        <section className="csp-inline-c756170fb2da">
          <div className="csp-inline-6ea6e5bc9267">
            <input
              type="search"
              placeholder="Search Customer, Owner, or Rider name…"
              value={directorySearch}
              onChange={(e) => setDirectorySearch(e.target.value)}
              className="csp-inline-197dfe412bb0"
            />
          </div>
          <div className="csp-inline-6ca2ee2ee23e">
            {directory.map((entry) => (
              <div key={entry.userId} className="csp-inline-bf8b8c37551f">
                <span className="bw-chat-badge csp-inline-2f297b7d6bd1" >{entry.role}</span>
                <strong>{entry.name}</strong>
                {entry.restaurantName && <small className="csp-inline-808db196de03">{entry.restaurantName}</small>}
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
                <strong className="csp-inline-c26b77703350">Messages</strong>
                <small className={`bw-chat-socket-status${socketConnected ? " is-connected" : " is-reconnecting"}`}>
                  {socketConnected ? "● Live connected" : "○ Reconnecting…"}
                </small>
              </div>
              {!isAdminInbox && user?.role !== "SUPER_ADMIN" && user?.role !== "ADMIN" && (
                <button type="button" className="commerce-action csp-inline-2b77594c2482"  onClick={() => void handleStartSupportChat()}>
                  + Support
                </button>
              )}
            </div>

            {isAdminInbox && (
              <div className="bw-chat-sidebar-tools">
                <input
                  type="search"
                  placeholder="Search chats…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <div className="csp-inline-6179fabd3582">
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
                <select value={assignmentFilter} onChange={(e) => setAssignmentFilter(e.target.value)}>
                  <option value="all">All assignments</option>
                  <option value="unassigned">Unassigned only</option>
                  <option value="mine">Assigned to me</option>
                </select>
              </div>
            )}

            <div className="bw-chat-thread-list">
              {loadingList && conversations.length === 0 && (
                <p className="csp-inline-d9ac128b68af" role="status">Loading conversations…</p>
              )}
              {!loadingList && conversations.length === 0 && (
                <p className="csp-inline-d9ac128b68af">No conversations yet.</p>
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
                      <span className="csp-inline-f9bb497fab4a">
                        <span className={`bw-chat-presence-dot${online ? " online" : ""}`} />
                        <strong className="csp-inline-9d82ef1c1e32">
                          {title}
                        </strong>
                      </span>
                      {conv.unreadCount > 0 && <span className="bw-chat-unread-pill">{conv.unreadCount}</span>}
                    </div>
                    <div className="bw-chat-thread-top">
                      <span className="bw-chat-badge">{CHANNEL_LABELS[conv.channelType]}</span>
                      <small className="csp-inline-0c7cdf9dbf9f">{conv.status}</small>
                    </div>
                    <small className="csp-inline-48cc2e2dfde3">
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
              <div className="csp-inline-442cc9a4b2be">
                <strong>Select a conversation</strong>
                <p className="csp-inline-6ca031613053">Choose a thread on the left or open Support chat.</p>
              </div>
            ) : (
              <>
                <header className="bw-chat-main-head">
                  <div className="csp-inline-cc1ad81952ea">
                    <button
                      type="button"
                      className="bw-chat-back-btn bw-chat-badge csp-inline-d68fdf3b8fc8"

                      onClick={() => setSelectedId("")}
                    >
                      ← Back
                    </button>
                    <div className="csp-inline-9bf27b2fcfde">
                      <strong className="csp-inline-248ddfc34161">
                        {otherParticipants.map((p) => p.displayName).join(", ") || activeConv.subject}
                      </strong>
                      <small className="csp-inline-808db196de03">
                        {CHANNEL_LABELS[activeConv.channelType]} · {activeConv.status}
                        {otherParticipants.some((p) => p.online) ? " · Online" : " · Offline"}
                      </small>
                    </div>
                  </div>

                  <div className="csp-inline-28b49518cb84">
                    {isAdminInbox && (
                      <>
                        <select
                          aria-label="Assign conversation"
                          value={activeConv.assignedAdminId ?? ""}
                          onChange={(e) => void handleAdminUpdate({ assignedAdminId: e.target.value || null })}
                          className="csp-inline-cbf0c0141e58"
                        >
                          <option value="">Unassigned</option>
                          {adminsList.map((a) => (
                            <option key={a.id} value={a.id}>{a.name}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="bw-chat-badge csp-inline-350a17644c08"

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
                      className="bw-chat-badge csp-inline-350a17644c08"

                      onClick={() => setReportingMsg({ id: "", conversationId: activeConv.id, senderId: "", senderRole: "", senderName: "", clientMessageId: null, body: "", attachment: null, deliveredTo: [], readBy: [], isReported: false, isHiddenByModeration: false, createdAt: "" })}
                    >
                      Report
                    </button>
                  </div>
                </header>

                {reportingMsg && (
                  <form
                    onSubmit={(e) => void handleSubmitReport(e)}
                    className="csp-inline-a4f42b5f1f50"
                  >
                    <strong className="csp-inline-6ca031613053">
                      Report {reportingMsg.id ? "Message" : "Conversation"}
                    </strong>
                    <div className="csp-inline-6ea6e5bc9267">
                      <select
                        value={reportReason}
                        onChange={(e) => setReportReason(e.target.value as typeof reportReason)}
                        className="csp-inline-bc622f34d431"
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
                        className="csp-inline-e172006158f9"
                      />
                      <button type="submit" className="commerce-action csp-inline-7e3ff4778a98" >Submit</button>
                      <button type="button" className="commerce-action secondary csp-inline-7e3ff4778a98"  onClick={() => setReportingMsg(null)}>Cancel</button>
                    </div>
                  </form>
                )}

                <div className="bw-chat-messages">
                  {hasOlderMessages && (
                    <button
                      type="button"
                      className="bw-chat-badge csp-inline-e0a777df0006"

                      onClick={() => void loadMessages(activeConv.id, msgPage + 1, true)}
                    >
                      Load older messages
                    </button>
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
                        {msg.body && <p className="csp-inline-eeaf79207963">{msg.body}</p>}
                        {msg.attachment && (
                          <button
                            type="button"
                            onClick={() => void handleOpenAttachment(msg.attachment!.url)}
                            className={`bw-chat-attachment-button${isSelf ? " is-self" : " is-other"}`}
                          >
                            📎 {msg.attachment.originalName}
                          </button>
                        )}
                        <div className="bw-chat-bubble-meta">
                          {receipt ? <small>{receipt}</small> : <span />}
                          {!isSelf && !msg.isHiddenByModeration && (
                            <button
                              type="button"
                              className="csp-inline-4146e7ef9998"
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
                    <div className="csp-inline-beb7bdbb2a3a">Typing…</div>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {activeConv.status === "CLOSED" ? (
                  <div className="csp-inline-a78f46e5f010">
                    This conversation is closed.
                  </div>
                ) : (
                  <form className="bw-chat-composer" onSubmit={(e) => void handleSendMessage(e)}>
                    <label
                      className="csp-inline-458db7fee312"
                      title="Attach JPEG, PNG, WebP, or PDF (max 5 MB)"
                    >
                      📎
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        className="csp-inline-78092e90d7aa"
                        onChange={handleAttachmentSelect}
                      />
                    </label>
                    {attachmentFile && (
                      <small className="csp-inline-b37147b36fe0">
                        {attachmentFile.name}{" "}
                        <button
                          type="button"
                          aria-label="Remove attachment"
                          onClick={() => {
                            setAttachmentFile(null);
                            if (fileInputRef.current) fileInputRef.current.value = "";
                          }}
                        >
                          ×
                        </button>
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

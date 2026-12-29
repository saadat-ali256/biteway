"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  deleteAssistantConversation,
  getAssistantConversation,
  listAssistantConversations,
  sendAssistantMessage,
  type AssistantComparison,
  type AssistantConversationSummary,
  type AssistantDishRecommendation,
  type AssistantLanguage,
  type AssistantRestaurantRecommendation
} from "@/services/aiAssistantService";
import { getPublicPlatformFeatures } from "@/services/marketplaceService";
import { BITEWAY_CLOSE_AI_EVENT, BITEWAY_OPEN_AI_EVENT } from "@/services/floatingDockEvents";
import "./assistant.css";

interface UiMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  language?: AssistantLanguage;
  recommendedDishes?: AssistantDishRecommendation[];
  recommendedRestaurants?: AssistantRestaurantRecommendation[];
  comparison?: AssistantComparison | null;
  followUps?: string[];
  actionNotice?: string | null;
}

const CUSTOMER_PREFIXES = [
  "/search",
  "/menu",
  "/restaurants",
  "/deals",
  "/cart",
  "/checkout",
  "/orders",
  "/account",
  "/support",
  "/notifications",
  "/community"
];

const STARTER_PROMPTS = [
  "Recommend spicy halal dishes under $15",
  "Compare BiteWay restaurants",
  "Sasti aur achi dish batao",
  "کم قیمت بہترین کھانا دکھائیں",
  "What are delivery fee, tax & payment options?"
];

function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function FoodAssistantWidget({ hideFab = false }: { hideFab?: boolean }) {
  const pathname = usePathname();
  const { user } = useAuth();

  const isCustomerRoute =
    pathname === "/" ||
    (pathname !== null && CUSTOMER_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`)));
  const isCheckoutOrCart = pathname === "/cart" || pathname === "/checkout";

  const [featureEnabled, setFeatureEnabled] = useState(true);
  const [open, setOpen] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<AssistantConversationSummary[]>([]);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastFailedPrompt, setLastFailedPrompt] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [deletingId, setDeletingId] = useState("");
  const submitLockRef = useRef(false);

  const [budgetDollars, setBudgetDollars] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [dietary, setDietary] = useState("");
  const [spiceLevel, setSpiceLevel] = useState<"" | "MILD" | "MEDIUM" | "HOT">("");

  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isCustomerRoute) return;
    const controller = new AbortController();
    getPublicPlatformFeatures(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setFeatureEnabled(res.features.aiFoodAssistantEnabled !== false);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [isCustomerRoute]);

  const loadConversations = useCallback(async () => {
    if (!user) {
      setConversations([]);
      return;
    }
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const list = await listAssistantConversations();
      setConversations(list);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Unable to load saved chats.");
    } finally {
      setHistoryLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (open && user) {
      void loadConversations();
    }
  }, [open, user, loadConversations]);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [messages, busy, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    const onOpenAi = () => setOpen(true);
    const onCloseAi = () => setOpen(false);
    window.addEventListener(BITEWAY_OPEN_AI_EVENT, onOpenAi);
    window.addEventListener(BITEWAY_CLOSE_AI_EVENT, onCloseAi);
    return () => {
      window.removeEventListener(BITEWAY_OPEN_AI_EVENT, onOpenAi);
      window.removeEventListener(BITEWAY_CLOSE_AI_EVENT, onCloseAi);
    };
  }, []);

  if (!isCustomerRoute || !featureEnabled) return null;

  async function submitPrompt(rawText: string) {
    const trimmed = rawText.trim();
    if (trimmed.length < 2 || busy || submitLockRef.current) return;
    submitLockRef.current = true;
    setError("");
    setLastFailedPrompt("");

    const userMsg: UiMessage = { id: `u-${Date.now()}`, role: "user", text: trimmed };
    const nextHistory = messages.slice(-6).map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, userMsg]);
    setInputText("");
    setBusy(true);

    const parsedBudget =
      budgetDollars.trim() !== "" && Number.isFinite(Number(budgetDollars)) && Number(budgetDollars) >= 0
        ? Math.round(Number(budgetDollars) * 100)
        : undefined;

    try {
      const res = await sendAssistantMessage({
        message: trimmed,
        conversationId: user ? conversationId : undefined,
        preferences: {
          ...(parsedBudget !== undefined ? { maxBudgetCents: parsedBudget } : {}),
          ...(cuisine.trim() ? { cuisine: cuisine.trim() } : {}),
          ...(dietary.trim() ? { dietary: dietary.trim() } : {}),
          ...(spiceLevel ? { spiceLevel } : {})
        },
        ...(user ? {} : { history: nextHistory })
      });

      if (res.conversationId) setConversationId(res.conversationId);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: res.reply,
          language: res.language,
          recommendedDishes: res.recommendedDishes,
          recommendedRestaurants: res.recommendedRestaurants,
          comparison: res.comparison,
          followUps: res.followUps,
          actionNotice: res.actionNotice
        }
      ]);
      if (user) void loadConversations();
    } catch (err) {
      setLastFailedPrompt(trimmed);
      setInputText(trimmed);
      setError(err instanceof Error ? err.message : "Unable to reach BiteWay AI Food Assistant.");
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitPrompt(inputText);
  }

  async function handleSelectConversation(id: string) {
    setError("");
    setBusy(true);
    try {
      const detail = await getAssistantConversation(id);
      setConversationId(detail.id);
      setMessages(
        detail.messages.map((m, idx) => ({
          id: m.id || `hist-${idx}`,
          role: m.role,
          text: m.text,
          language: m.language,
          recommendedDishes: m.recommendedDishes,
          recommendedRestaurants: m.recommendedRestaurants,
          followUps: m.followUps
        }))
      );
      setShowHistory(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load conversation.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteConversation(id: string) {
    if (deletingId) return;
    setDeletingId(id);
    try {
      await deleteAssistantConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (conversationId === id) {
        setConversationId(null);
        setMessages([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete conversation.");
    } finally {
      setDeletingId("");
    }
  }

  function startNewChat() {
    setConversationId(null);
    setMessages([]);
    setShowHistory(false);
    setError("");
  }

  return (
    <>
      {!hideFab && (
        <button
          type="button"
          className={`bw-ai-fab${isCheckoutOrCart ? " bw-ai-fab--elevated" : ""}`}
          aria-label={open ? "Close BiteWay AI Food Assistant" : "Open BiteWay AI Food Assistant"}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className="bw-ai-fab-icon" aria-hidden="true">✨</span>
          <span className="bw-ai-fab-tooltip" aria-hidden="true">{open ? "Close AI" : "Food AI"}</span>
        </button>
      )}

      {open && (
        <aside
          className={`bw-ai-drawer${hideFab ? " bw-ai-drawer--docked" : ""}${isCheckoutOrCart ? " bw-ai-drawer--elevated" : ""}`}
          role="dialog"
          aria-label="BiteWay AI Food Assistant"
        >
          <header className="bw-ai-header">
            <div>
              <strong className="bw-ai-header-title">BiteWay AI Food Assistant</strong>
              <small className="bw-ai-header-subtitle">English · Roman Urdu · اردو</small>
            </div>
            <div className="bw-ai-header-actions">
              <button
                type="button"
                className="bw-ai-icon-btn"
                onClick={() => setShowPrefs((v) => !v)}
              >
                Filters
              </button>
              {user && (
                <button
                  type="button"
                  className="bw-ai-icon-btn"
                  onClick={() => setShowHistory((v) => !v)}
                >
                  History ({conversations.length})
                </button>
              )}
              <button type="button" className="bw-ai-icon-btn" onClick={startNewChat}>
                New
              </button>
              <button
                type="button"
                className="bw-ai-icon-btn"
                aria-label="Close AI assistant"
                onClick={() => setOpen(false)}
              >
                ✕
              </button>
            </div>
          </header>

          {showPrefs && (
            <div className="bw-ai-prefs">
              <label>
                Max Budget ($)
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="e.g. 15"
                  value={budgetDollars}
                  onChange={(e) => setBudgetDollars(e.target.value)}
                />
              </label>
              <label>
                Cuisine
                <input
                  type="text"
                  maxLength={40}
                  placeholder="Pakistani, Burgers"
                  value={cuisine}
                  onChange={(e) => setCuisine(e.target.value)}
                />
              </label>
              <label>
                Dietary
                <input
                  type="text"
                  maxLength={30}
                  placeholder="Halal, Vegan"
                  value={dietary}
                  onChange={(e) => setDietary(e.target.value)}
                />
              </label>
              <label>
                Spice Level
                <select value={spiceLevel} onChange={(e) => setSpiceLevel(e.target.value as typeof spiceLevel)}>
                  <option value="">Any spice</option>
                  <option value="MILD">Mild</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HOT">Hot / Spicy</option>
                </select>
              </label>
            </div>
          )}

          {showHistory && user ? (
            <div className="bw-ai-body">
              <strong className="bw-ai-history-title">Saved Conversations</strong>
              {historyLoading && <p className="bw-ai-history-empty" role="status">Loading saved chats…</p>}
              {!historyLoading && historyError && (
                <div className="bw-ai-msg bw-ai-msg--assistant bw-ai-msg--error" role="alert">
                  <span>{historyError}</span>{" "}
                  <button type="button" className="bw-ai-chip" onClick={() => void loadConversations()}>Retry</button>
                </div>
              )}
              {!historyLoading && !historyError && conversations.length === 0 && (
                <p className="bw-ai-history-empty">No saved chats yet. Ask a food question to begin.</p>
              )}
              {conversations.map((conv) => (
                <div
                  key={conv.id}
                  className="bw-ai-rec-card bw-ai-history-card"
                >
                  <button
                    type="button"
                    className="bw-ai-history-select"
                    onClick={() => void handleSelectConversation(conv.id)}
                  >
                    <strong className="bw-ai-history-conversation-title">{conv.title}</strong>
                    <small className="bw-ai-muted">{conv.messageCount} messages</small>
                  </button>
                  <button
                    type="button"
                    className="bw-ai-chip"
                    disabled={deletingId === conv.id}
                    aria-label={`Delete conversation ${conv.title}`}
                    onClick={() => void handleDeleteConversation(conv.id)}
                  >
                    {deletingId === conv.id ? "…" : "Delete"}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="bw-ai-body" ref={bodyRef}>
              {messages.length === 0 && (
                <div className="bw-ai-msg bw-ai-msg--assistant">
                  <strong>Assalam-o-Alaikum &amp; Welcome!</strong>
                  <p className="bw-ai-zero-margin">
                    Ask me for real BiteWay dish &amp; restaurant recommendations, budget meals, comparisons, or order/delivery FAQs in English, Roman Urdu, or اردو.
                  </p>
                  {!user && (
                    <small className="bw-ai-muted">
                      Sign in to save conversation history across visits.
                    </small>
                  )}
                  <div className="bw-ai-chip-row">
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className="bw-ai-chip"
                        onClick={() => void submitPrompt(prompt)}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  dir="auto"
                  className={`bw-ai-msg ${msg.role === "user" ? "bw-ai-msg--user" : "bw-ai-msg--assistant"}`}
                >
                  <p className="bw-ai-zero-margin">{msg.text}</p>

                  {msg.actionNotice && (
                    <small className="bw-ai-action-notice">
                      {msg.actionNotice}
                    </small>
                  )}

                  {msg.comparison && msg.comparison.items.length >= 2 && (
                    <div className="bw-ai-comparison">
                      <strong>{msg.comparison.title}</strong>
                      {msg.comparison.items.map((item) => (
                        <Link
                          key={item.id}
                          href={item.href}
                          className="bw-ai-rec-card bw-ai-rec-card--white"
                        >
                          <div className="bw-ai-rec-meta">
                            <strong>{item.name}</strong>
                            <span>{item.priceCents !== null ? money(item.priceCents) : item.averageRating ? `★ ${item.averageRating}` : "View"}</span>
                          </div>
                          <small className="bw-ai-muted">
                            {item.subtitle} · {item.isAvailable ? "Available" : "Unavailable"}
                          </small>
                        </Link>
                      ))}
                    </div>
                  )}

                  {msg.recommendedDishes && msg.recommendedDishes.length > 0 && (
                    <div className="bw-ai-rec-list">
                      {msg.recommendedDishes.map((dish) => (
                        <Link
                          key={dish.id}
                          href={`/restaurants/${encodeURIComponent(dish.restaurantId)}?item=${encodeURIComponent(dish.id)}`}
                          className="bw-ai-rec-card"
                        >
                          <div className="bw-ai-rec-meta">
                            <strong>{dish.name}</strong>
                            <strong>{money(dish.priceCents)}</strong>
                          </div>
                          <div className="bw-ai-rec-meta">
                            <span>{dish.restaurantName}</span>
                            <span>{dish.isAvailable ? "Available" : "Unavailable"}</span>
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}

                  {msg.recommendedRestaurants && msg.recommendedRestaurants.length > 0 && (
                    <div className="bw-ai-rec-list">
                      {msg.recommendedRestaurants.map((rest) => (
                        <Link
                          key={rest.id}
                          href={`/restaurants/${encodeURIComponent(rest.id)}`}
                          className="bw-ai-rec-card"
                        >
                          <div className="bw-ai-rec-meta">
                            <strong>{rest.name}</strong>
                            <span>{rest.averageRating !== null ? `★ ${rest.averageRating} (${rest.reviewCount})` : "Open"}</span>
                          </div>
                          <small className="bw-ai-muted">{rest.cuisineCategory ?? "Restaurant"} · {rest.address}</small>
                        </Link>
                      ))}
                    </div>
                  )}

                  {msg.followUps && msg.followUps.length > 0 && (
                    <div className="bw-ai-chip-row">
                      {msg.followUps.map((f) => (
                        <button
                          key={f}
                          type="button"
                          className="bw-ai-chip"
                          onClick={() => void submitPrompt(f)}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}

              {busy && (
                <div className="bw-ai-msg bw-ai-msg--assistant" role="status">
                  Finding real BiteWay matches…
                </div>
              )}

              {error && (
                <div className="bw-ai-msg bw-ai-msg--assistant bw-ai-msg--error" role="alert">
                  <span>{error}</span>
                  {lastFailedPrompt && (
                    <button type="button" className="bw-ai-chip" onClick={() => void submitPrompt(lastFailedPrompt)}>
                      Retry
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <footer className="bw-ai-footer">
            <form className="bw-ai-form" onSubmit={handleFormSubmit}>
              <input
                type="text"
                dir="auto"
                maxLength={1000}
                placeholder="Ask in English, Roman Urdu, or اردو…"
                aria-label="Ask BiteWay AI Food Assistant"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                disabled={busy}
              />
              <button type="submit" className="bw-ai-send-btn" disabled={busy || inputText.trim().length < 2}>
                Send
              </button>
            </form>
          </footer>
        </aside>
      )}
    </>
  );
}

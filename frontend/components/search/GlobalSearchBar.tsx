"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  clearLocalRecentSearches,
  clearRecentSearches,
  getSearchSuggestions,
  readLocalRecentSearches,
  saveLocalRecentSearch,
  type SearchSuggestionsResponse
} from "@/services/searchService";
import "@/components/search/search.css";

interface GlobalSearchBarProps {
  value?: string;
  onChange?: (next: string) => void;
  onSearchSubmit?: (query: string) => void;
  placeholder?: string;
  buttonLabel?: string;
  formClassName?: string;
  svgClassName?: string;
  autoFocus?: boolean;
  inputId?: string;
}

export function GlobalSearchBar({
  value,
  onChange,
  onSearchSubmit,
  placeholder = "Search restaurants, dishes, biryani, برگر, vegan, #hashtags…",
  buttonLabel = "Search",
  formClassName,
  svgClassName,
  autoFocus = false,
  inputId
}: GlobalSearchBarProps) {
  const router = useRouter();
  const { user } = useAuth();
  const generatedId = useId();
  const listId = `${generatedId}-listbox`;
  const effectiveInputId = inputId ?? `${generatedId}-input`;

  const [internalQuery, setInternalQuery] = useState("");
  const query = value !== undefined ? value : internalQuery;
  const setQuery = (next: string) => {
    if (onChange) onChange(next);
    else setInternalQuery(next);
  };

  const [open, setOpen] = useState(false);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [suggestionsData, setSuggestionsData] = useState<SearchSuggestionsResponse | null>(null);
  const [localRecent, setLocalRecent] = useState<string[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLocalRecent(readLocalRecentSearches());
  }, []);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoadingSuggestions(true);
      getSearchSuggestions(query, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) setSuggestionsData(res);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!controller.signal.aborted) setLoadingSuggestions(false);
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const combinedRecent = (() => {
    const merged = new Set<string>();
    for (const r of suggestionsData?.recent ?? []) merged.add(r.query);
    for (const r of localRecent) merged.add(r);
    return Array.from(merged).slice(0, 6);
  })();

  function commitSearch(targetQuery: string) {
    const trimmed = targetQuery.trim().slice(0, 160);
    if (trimmed.length >= 2) {
      saveLocalRecentSearch(trimmed);
      setLocalRecent(readLocalRecentSearches());
    }
    setOpen(false);
    setQuery(trimmed);
    if (onSearchSubmit) {
      onSearchSubmit(trimmed);
    } else {
      router.push(trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : "/search");
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    commitSearch(query);
  }

  async function handleClearRecent() {
    clearLocalRecentSearches();
    setLocalRecent([]);
    setSuggestionsData((prev) => (prev ? { ...prev, recent: [] } : prev));
    if (user) {
      try {
        await clearRecentSearches();
      } catch {
        // Non-blocking cleanup
      }
    }
  }

  return (
    <div className="bw-global-search-wrap" ref={containerRef}>
      <form
        className={formClassName ?? "bw-global-search-form"}
        role="search"
        onSubmit={handleSubmit}
      >
        <svg
          className={svgClassName}
          width={20}
          height={20}
          style={svgClassName ? { flex: "none" } : { width: 20, height: 20, flex: "none" }}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          aria-hidden="true"
        >
          <circle cx="10.8" cy="10.8" r="6.8" />
          <path d="m16 16 5 5" />
        </svg>
        <input
          id={effectiveInputId}
          className={formClassName ? "bw-input" : "bw-global-search-input"}
          type="search"
          dir="auto"
          autoFocus={autoFocus}
          maxLength={160}
          value={query}
          placeholder={placeholder}
          aria-label="Global search across restaurants, dishes, community, and deals"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
        />
        {query && (
          <button
            type="button"
            className="bw-global-search-clear"
            aria-label="Clear search query"
            onClick={() => {
              setQuery("");
              setOpen(true);
            }}
          >
            ✕
          </button>
        )}
        <button className="bw-button bw-button-primary" type="submit">
          {buttonLabel}
        </button>
      </form>

      {open && (
        <div className="bw-global-search-popover" id={listId} role="listbox" aria-label="Search suggestions">
          {loadingSuggestions && (
            <p style={{ margin: "4px 0 8px", fontSize: 12, opacity: 0.7 }}>Finding live matches…</p>
          )}

          {suggestionsData?.didYouMean && suggestionsData.didYouMean.toLowerCase() !== query.trim().toLowerCase() && (
            <div className="bw-search-popover-section">
              <div className="bw-search-popover-heading">Did you mean</div>
              <button
                type="button"
                className="bw-search-didyoumean"
                onClick={() => commitSearch(suggestionsData.didYouMean!)}
              >
                Search “{suggestionsData.didYouMean}” instead
              </button>
            </div>
          )}

          {suggestionsData && suggestionsData.suggestions.length > 0 && (
            <div className="bw-search-popover-section">
              <div className="bw-search-popover-heading">Suggestions</div>
              <div className="bw-search-suggestion-list">
                {suggestionsData.suggestions.map((item) => (
                  <button
                    key={`${item.type}-${item.label}`}
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="bw-search-suggestion-item"
                    onClick={() => {
                      setOpen(false);
                      if (item.href.startsWith("/search")) {
                        commitSearch(item.query);
                      } else {
                        saveLocalRecentSearch(item.query);
                        router.push(item.href);
                      }
                    }}
                  >
                    <span>
                      <strong>{item.label}</strong>
                      {item.subtitle ? <small style={{ marginLeft: 8, opacity: 0.7 }}>{item.subtitle}</small> : null}
                    </span>
                    <span className="bw-search-suggestion-badge">{item.type}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {combinedRecent.length > 0 && (
            <div className="bw-search-popover-section">
              <div className="bw-search-popover-heading">
                <span>Recent Searches</span>
                <button type="button" className="bw-search-popover-clear" onClick={() => void handleClearRecent()}>
                  Clear
                </button>
              </div>
              <div className="bw-search-chip-row">
                {combinedRecent.map((term) => (
                  <button
                    key={term}
                    type="button"
                    className="bw-search-chip"
                    onClick={() => commitSearch(term)}
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>
          )}

          {suggestionsData && suggestionsData.trending.length > 0 && (
            <div className="bw-search-popover-section">
              <div className="bw-search-popover-heading">Popular &amp; Trending</div>
              <div className="bw-search-chip-row">
                {suggestionsData.trending.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="bw-search-chip"
                    onClick={() => commitSearch(item.query)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loadingSuggestions &&
            query.trim().length > 0 &&
            !(suggestionsData && suggestionsData.suggestions.length > 0) && (
              <div className="bw-search-popover-section">
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  className="bw-search-suggestion-item"
                  onClick={() => commitSearch(query)}
                >
                  <span>
                    Search for <strong>“{query.trim()}”</strong>
                  </span>
                  <span className="bw-search-suggestion-badge">SEARCH</span>
                </button>
              </div>
            )}

          {!loadingSuggestions &&
            query.trim().length === 0 &&
            combinedRecent.length === 0 &&
            !(suggestionsData && suggestionsData.trending.length > 0) && (
              <p style={{ margin: 0, fontSize: 12, opacity: 0.7 }}>
                Type a dish, restaurant, or #hashtag to see suggestions.
              </p>
            )}
        </div>
      )}
    </div>
  );
}

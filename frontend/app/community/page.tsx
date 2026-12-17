"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import { Hash, PlusSquare, Search, Sparkles, UserRound } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { apiAssetUrl } from "@/services/apiClient";
import { CommunityPostCard } from "@/components/community/CommunityPostCard";
import { CommunityShell, roleBadgeClass } from "@/components/community/CommunityShell";
import { PostComposerModal } from "@/components/community/PostComposerModal";
import { getCommunityFeed, searchCommunity } from "@/services/communityService";
import type { CommunityHashtagItem, CommunityPost, CommunityProfile } from "@/types/community";

type FeedTab = "for-you" | "latest" | "following" | "trending" | "popular";

export default function CommunityFeedPage() {
  return (
    <Suspense fallback={<CommunityShell><div className="community-card">Loading BiteWay Community…</div></CommunityShell>}>
      <CommunityFeedContent />
    </Suspense>
  );
}

function CommunityFeedContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading } = useAuth();

  const initialTab = (searchParams.get("tab") as FeedTab) || "for-you";
  const [tab, setTab] = useState<FeedTab>(["for-you", "latest", "following", "trending", "popular"].includes(initialTab) ? initialTab : "for-you");
  const [roleFilter, setRoleFilter] = useState<string>("");
  const [searchInput, setSearchInput] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [searchResults, setSearchResults] = useState<{
    users: CommunityProfile[];
    hashtags: CommunityHashtagItem[];
    posts: CommunityPost[];
  } | null>(null);

  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const [composerOpen, setComposerOpen] = useState(searchParams.get("compose") === "1");
  const [editingPost, setEditingPost] = useState<CommunityPost | null>(null);

  const loadFeed = useCallback(async (pageNum: number, append: boolean, signal?: AbortSignal) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError("");

    try {
      const res = await getCommunityFeed(
        {
          tab,
          page: pageNum,
          limit: 10,
          ...(roleFilter ? { role: roleFilter } : {})
        },
        signal
      );
      if (signal?.aborted) return;
      setPosts((prev) => (append ? [...prev, ...res.posts] : res.posts));
      setPage(pageNum);
      setHasNextPage(res.pagination.hasNextPage);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Unable to load community feed.");
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [tab, roleFilter]);

  useEffect(() => {
    if (authLoading) return;
    if (tab === "following" && !user) {
      router.push(`/login?next=${encodeURIComponent("/community?tab=following")}`);
      return;
    }
    const controller = new AbortController();
    void loadFeed(1, false, controller.signal);
    return () => controller.abort();
  }, [authLoading, user, tab, roleFilter, loadFeed, router]);

  useEffect(() => {
    if (searchParams.get("compose") === "1" && user) {
      setComposerOpen(true);
    }
  }, [searchParams, user]);

  async function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) {
      setActiveSearch("");
      setSearchResults(null);
      return;
    }
    setActiveSearch(q);
    setLoading(true);
    setError("");
    try {
      const results = await searchCommunity(q);
      setSearchResults(results);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed.");
    } finally {
      setLoading(false);
    }
  }

  function clearSearch() {
    setSearchInput("");
    setActiveSearch("");
    setSearchResults(null);
  }

  function openCreatePost() {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent("/community?compose=1")}`);
      return;
    }
    setEditingPost(null);
    setComposerOpen(true);
  }

  return (
    <CommunityShell onCreatePostClick={openCreatePost}>
      <div className="community-feed-topbar">
        <form className="community-search-bar" onSubmit={(e) => void handleSearchSubmit(e)} role="search">
          <Search size={18} color="#626d75" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search food posts, @usernames, #hashtags, or kitchens…"
            aria-label="Search BiteWay Community"
          />
          {activeSearch && (
            <button type="button" className="community-btn-secondary" style={{ minHeight: 30, padding: "0 10px", fontSize: 12 }} onClick={clearSearch}>
              Clear
            </button>
          )}
          <button type="submit" className="community-btn-primary" style={{ minHeight: 32, padding: "0 14px", fontSize: 12 }}>
            Search
          </button>
        </form>

        {!activeSearch && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div className="community-tabs" role="tablist" aria-label="Feed tabs">
              {(
                [
                  { id: "for-you", label: "For You" },
                  { id: "latest", label: "Latest" },
                  { id: "following", label: "Following" },
                  { id: "trending", label: "Trending" },
                  { id: "popular", label: "Popular" }
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  className={`community-tab${tab === item.id ? " active" : ""}`}
                  onClick={() => {
                    if (item.id === "following" && !user) {
                      router.push(`/login?next=${encodeURIComponent("/community?tab=following")}`);
                      return;
                    }
                    setTab(item.id);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <select
                className="bw-input"
                style={{ minHeight: 36, width: "auto", fontSize: 12, borderRadius: 999, padding: "0 12px" }}
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                aria-label="Filter posts by role"
              >
                <option value="">All roles</option>
                <option value="CUSTOMER">Customers</option>
                <option value="RESTAURANT_OWNER">Restaurants</option>
                <option value="RIDER">Riders</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Share prompt card */}
      {!activeSearch && (
        <section className="community-card" style={{ marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ width: 40, height: 40, borderRadius: 12, background: "#e6f7f5", color: "#087f78", display: "grid", placeItems: "center" }}>
              <Sparkles size={20} />
            </span>
            <div>
              <strong style={{ fontSize: 14, display: "block" }}>Share your BiteWay moment</strong>
              <span style={{ fontSize: 12, color: "var(--bw-muted)" }}>
                Customers, kitchens, and riders share real dishes and stories here.
              </span>
            </div>
          </div>
          <button type="button" className="community-btn-primary" onClick={openCreatePost}>
            <PlusSquare size={16} /> New Post
          </button>
        </section>
      )}

      {error && (
        <div className="community-card" style={{ borderColor: "#f2c0c4", background: "#fff5f5", color: "#b81f2b", marginBottom: 16 }} role="alert">
          <strong>Unable to load community content</strong>
          <p style={{ margin: "6px 0 10px", fontSize: 13 }}>{error}</p>
          <button type="button" className="community-btn-secondary" onClick={() => void loadFeed(1, false)}>Try again</button>
        </div>
      )}

      {/* Search Results View */}
      {activeSearch && searchResults && !loading && (
        <div style={{ display: "grid", gap: 16 }}>
          <section className="community-card">
            <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Matching People ({searchResults.users.length})</h3>
            {searchResults.users.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--bw-muted)" }}>No profiles matched "{activeSearch}".</p>
            ) : (
              <div style={{ display: "grid", gap: 10 }}>
                {searchResults.users.map((p) => (
                  <Link key={p.id} href={`/community/profile/${encodeURIComponent(p.username)}`} style={{ display: "flex", alignItems: "center", gap: 10, textDecoration: "none", color: "inherit" }}>
                    {p.avatarUrl ? (
                      <img src={apiAssetUrl(p.avatarUrl)} alt="" className="community-avatar" />
                    ) : (
                      <span className="community-avatar-fallback">{p.displayName.slice(0, 1).toUpperCase()}</span>
                    )}
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <strong style={{ fontSize: 14 }}>{p.displayName}</strong>
                        <span className={roleBadgeClass(p.communityRole)}>{p.roleBadge}</span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--bw-muted)" }}>@{p.username} · {p.followersCount} followers</div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="community-card">
            <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Matching Hashtags ({searchResults.hashtags.length})</h3>
            {searchResults.hashtags.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--bw-muted)" }}>No hashtags matched "{activeSearch}".</p>
            ) : (
              <div className="community-hashtags">
                {searchResults.hashtags.map((h) => (
                  <Link key={h.id} href={`/community/hashtags/${encodeURIComponent(h.tag)}`} className="community-hashtag-pill">
                    <Hash size={12} /> {h.tag} ({h.postsCount})
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section>
            <h3 style={{ margin: "0 0 12px", fontSize: 15 }}>Matching Posts ({searchResults.posts.length})</h3>
            {searchResults.posts.length === 0 ? (
              <div className="community-card" style={{ textAlign: "center", padding: 28 }}>
                <p style={{ margin: 0, color: "var(--bw-muted)" }}>No food posts matched "{activeSearch}".</p>
              </div>
            ) : (
              searchResults.posts.map((post) => (
                <CommunityPostCard
                  key={post.id}
                  post={post}
                  onEditClick={(p) => {
                    setEditingPost(p);
                    setComposerOpen(true);
                  }}
                  onPostDeleted={(id) =>
                    setSearchResults((prev) => (prev ? { ...prev, posts: prev.posts.filter((p) => p.id !== id) } : prev))
                  }
                  onUserBlocked={(blockedUid) =>
                    setSearchResults((prev) =>
                      prev
                        ? {
                            ...prev,
                            users: prev.users.filter((u) => u.userId !== blockedUid),
                            posts: prev.posts.filter((p) => p.author.userId !== blockedUid)
                          }
                        : prev
                    )
                  }
                />
              ))
            )}
          </section>
        </div>
      )}

      {/* Loading Skeletons */}
      {loading && (
        <div style={{ display: "grid", gap: 16 }}>
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="community-card" style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className="community-skeleton" style={{ width: 42, height: 42, borderRadius: "50%" }} />
                <div style={{ display: "grid", gap: 6, flex: 1 }}>
                  <div className="community-skeleton" style={{ width: "38%", height: 14 }} />
                  <div className="community-skeleton" style={{ width: "24%", height: 10 }} />
                </div>
              </div>
              <div className="community-skeleton" style={{ width: "100%", height: 240 }} />
              <div className="community-skeleton" style={{ width: "70%", height: 14 }} />
            </div>
          ))}
        </div>
      )}

      {/* Main Feed List */}
      {!loading && !activeSearch && posts.length === 0 && (
        <div className="community-card" style={{ textAlign: "center", padding: "40px 20px", display: "grid", gap: 10, justifyItems: "center" }}>
          <span style={{ width: 52, height: 52, borderRadius: 16, background: "#e6f7f5", color: "#087f78", display: "grid", placeItems: "center" }}>
            <UserRound size={24} />
          </span>
          <h3 style={{ margin: 0, fontSize: 18 }}>No posts here yet</h3>
          <p style={{ margin: 0, fontSize: 13, color: "var(--bw-muted)", maxWidth: 380 }}>
            {tab === "following"
              ? "Follow customers, restaurant kitchens, or riders to fill your Following feed."
              : "Be the first to share a delicious BiteWay meal photo with the community."}
          </p>
          <button type="button" className="community-btn-primary" onClick={openCreatePost}>
            Share the first post
          </button>
        </div>
      )}

      {!loading && !activeSearch && posts.length > 0 && (
        <>
          {posts.map((post) => (
            <CommunityPostCard
              key={post.id}
              post={post}
              onEditClick={(p) => {
                setEditingPost(p);
                setComposerOpen(true);
              }}
              onPostUpdated={(updated) => setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))}
              onPostDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
              onUserBlocked={(blockedUid) => setPosts((prev) => prev.filter((p) => p.author.userId !== blockedUid))}
            />
          ))}

          {hasNextPage && (
            <div style={{ textAlign: "center", marginTop: 12 }}>
              <button
                type="button"
                className="community-btn-secondary"
                disabled={loadingMore}
                onClick={() => void loadFeed(page + 1, true)}
              >
                {loadingMore ? "Loading more…" : "Load more posts"}
              </button>
            </div>
          )}
        </>
      )}

      {composerOpen && (
        <PostComposerModal
          editingPost={editingPost}
          onClose={() => {
            setComposerOpen(false);
            setEditingPost(null);
          }}
          onPublished={(saved, isEdit) => {
            setComposerOpen(false);
            setEditingPost(null);
            if (isEdit) {
              setPosts((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
            } else {
              setPosts((prev) => [saved, ...prev]);
            }
          }}
        />
      )}
    </CommunityShell>
  );
}

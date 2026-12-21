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
            <button type="button" className="community-btn-secondary csp-inline-459d280b9128"  onClick={clearSearch}>
              Clear
            </button>
          )}
          <button type="submit" className="community-btn-primary csp-inline-1c90829d3a7c" >
            Search
          </button>
        </form>

        {!activeSearch && (
          <div className="csp-inline-1fbbba58e518">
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

            <div className="csp-inline-7a3bd2168cf4">
              <select
                className="bw-input csp-inline-8046aac98744"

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
        <section className="community-card csp-inline-3e4d91c222e6" >
          <div className="csp-inline-fbd04c40697d">
            <span className="csp-inline-0a50d4aa0a70">
              <Sparkles size={20} />
            </span>
            <div>
              <strong className="csp-inline-1c2d64d378e7">Share your BiteWay moment</strong>
              <span className="csp-inline-1cd0a9628f9a">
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
        <div className="community-card csp-inline-1196ad88196a"  role="alert">
          <strong>Unable to load community content</strong>
          <p className="csp-inline-637d35b4a5ad">{error}</p>
          <button type="button" className="community-btn-secondary" onClick={() => void loadFeed(1, false)}>Try again</button>
        </div>
      )}

      {/* Search Results View */}
      {activeSearch && searchResults && !loading && (
        <div className="csp-inline-cb61887a02bf">
          <section className="community-card">
            <h3 className="csp-inline-34f55553b9f1">Matching People ({searchResults.users.length})</h3>
            {searchResults.users.length === 0 ? (
              <p className="csp-inline-d5041c2380fb">No profiles matched "{activeSearch}".</p>
            ) : (
              <div className="csp-inline-bb1badad51b4">
                {searchResults.users.map((p) => (
                  <Link key={p.id} href={`/community/profile/${encodeURIComponent(p.username)}`} className="csp-inline-16e9c00d49ea">
                    {p.avatarUrl ? (
                      <img src={apiAssetUrl(p.avatarUrl)} alt="" className="community-avatar" />
                    ) : (
                      <span className="community-avatar-fallback">{p.displayName.slice(0, 1).toUpperCase()}</span>
                    )}
                    <div>
                      <div className="csp-inline-7a3bd2168cf4">
                        <strong className="csp-inline-7fced492d671">{p.displayName}</strong>
                        <span className={roleBadgeClass(p.communityRole)}>{p.roleBadge}</span>
                      </div>
                      <div className="csp-inline-1cd0a9628f9a">@{p.username} · {p.followersCount} followers</div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="community-card">
            <h3 className="csp-inline-34f55553b9f1">Matching Hashtags ({searchResults.hashtags.length})</h3>
            {searchResults.hashtags.length === 0 ? (
              <p className="csp-inline-d5041c2380fb">No hashtags matched "{activeSearch}".</p>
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
            <h3 className="csp-inline-facaef0b5908">Matching Posts ({searchResults.posts.length})</h3>
            {searchResults.posts.length === 0 ? (
              <div className="community-card csp-inline-e16adcdcd56e" >
                <p className="csp-inline-e0c946afdc40">No food posts matched "{activeSearch}".</p>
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
        <div className="csp-inline-cb61887a02bf">
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="community-card csp-inline-c756170fb2da" >
              <div className="csp-inline-fbd04c40697d">
                <div className="community-skeleton csp-inline-681c5925d7a1"  />
                <div className="csp-inline-759549102e0b">
                  <div className="community-skeleton csp-inline-79f9459c1a48"  />
                  <div className="community-skeleton csp-inline-829f2d86b5b8"  />
                </div>
              </div>
              <div className="community-skeleton csp-inline-c2e02668842e"  />
              <div className="community-skeleton csp-inline-a919fd4149c6"  />
            </div>
          ))}
        </div>
      )}

      {/* Main Feed List */}
      {!loading && !activeSearch && posts.length === 0 && (
        <div className="community-card csp-inline-2b72b4d95d17" >
          <span className="csp-inline-2d372c38ef63">
            <UserRound size={24} />
          </span>
          <h3 className="csp-inline-564574067766">No posts here yet</h3>
          <p className="csp-inline-0cc087eda8f9">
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
            <div className="csp-inline-a2bcf2f08659">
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

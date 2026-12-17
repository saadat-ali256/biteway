"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Flame, Hash, Store } from "lucide-react";
import { CommunityPostCard } from "@/components/community/CommunityPostCard";
import { CommunityShell } from "@/components/community/CommunityShell";
import { getCommunityDiscovery } from "@/services/communityService";
import type { CommunityHashtagItem, CommunityPost, CommunityProfile } from "@/types/community";

export default function CommunityHashtagsDiscoveryPage() {
  const [data, setData] = useState<{
    trendingHashtags: CommunityHashtagItem[];
    suggestedProfiles: CommunityProfile[];
    featuredRestaurantPosts: CommunityPost[];
    popularPosts: CommunityPost[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    getCommunityDiscovery(controller.signal)
      .then(setData)
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Unable to load discovery.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  return (
    <CommunityShell showRightSidebar={false}>
      <div style={{ display: "grid", gap: 18 }}>
        <section className="community-card">
          <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: "1.4px", color: "#087f78" }}>EXPLORE & DISCOVER</span>
          <h1 style={{ margin: "4px 0 6px", fontSize: 24, fontWeight: 800 }}>Trending Food Topics</h1>
          <p style={{ margin: 0, fontSize: 13, color: "var(--bw-muted)" }}>
            Explore trending hashtags, popular dishes, and featured kitchens across BiteWay.
          </p>
        </section>

        {loading && <div className="community-card"><div className="community-skeleton" style={{ height: 180 }} /></div>}
        {error && <div className="community-card" role="alert">{error}</div>}

        {!loading && data && (
          <>
            <section className="community-card">
              <h2 style={{ margin: "0 0 12px", fontSize: 16, display: "flex", alignItems: "center", gap: 7 }}>
                <Flame size={17} color="#13b8ac" /> Trending Hashtags
              </h2>
              {data.trendingHashtags.length === 0 ? (
                <p style={{ margin: 0, color: "var(--bw-muted)", fontSize: 13 }}>No active hashtags yet.</p>
              ) : (
                <div className="community-hashtags">
                  {data.trendingHashtags.map((tag) => (
                    <Link
                      key={tag.id}
                      href={`/community/hashtags/${encodeURIComponent(tag.tag)}`}
                      className="community-hashtag-pill"
                      style={{ fontSize: 13, padding: "6px 13px" }}
                    >
                      <Hash size={13} /> {tag.tag} ({tag.postsCount})
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {data.featuredRestaurantPosts.length > 0 && (
              <section>
                <h2 style={{ margin: "0 0 12px", fontSize: 16, display: "flex", alignItems: "center", gap: 7 }}>
                  <Store size={17} color="#b45309" /> Featured Restaurant Posts
                </h2>
                {data.featuredRestaurantPosts.map((post) => (
                  <CommunityPostCard key={post.id} post={post} />
                ))}
              </section>
            )}

            <section>
              <h2 style={{ margin: "0 0 12px", fontSize: 16 }}>Popular Food Posts</h2>
              {data.popularPosts.length === 0 ? (
                <div className="community-card" style={{ color: "var(--bw-muted)", fontSize: 13 }}>No popular posts yet.</div>
              ) : (
                data.popularPosts.map((post) => <CommunityPostCard key={post.id} post={post} />)
              )}
            </section>
          </>
        )}
      </div>
    </CommunityShell>
  );
}

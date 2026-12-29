"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Flame, Hash, Store } from "lucide-react";
import { CommunityPostCard } from "@/components/community/CommunityPostCard";
import { CommunityShell } from "@/components/community/CommunityShell";
import { CustomerStateBanner, SkeletonOrderList } from "@/components/loading/CustomerSkeletons";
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
  const [retryCount, setRetryCount] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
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
  }, [retryCount]);

  return (
    <CommunityShell showRightSidebar={false}>
      <div className="csp-inline-62ede0c82bf5">
        <section className="community-card">
          <span className="csp-inline-48b599fd7256">EXPLORE & DISCOVER</span>
          <h1 className="csp-inline-d241b61782d0">Trending Food Topics</h1>
          <p className="csp-inline-d5041c2380fb">
            Explore trending hashtags, popular dishes, and featured kitchens across BiteWay.
          </p>
        </section>

        {loading && <SkeletonOrderList count={2} />}
        {error && (
          <CustomerStateBanner
            title="Discovery could not be loaded"
            message={error}
            onRetry={() => setRetryCount((c) => c + 1)}
          />
        )}

        {!loading && data && (
          <>
            <section className="community-card">
              <h2 className="csp-inline-5be9a2e7422d">
                <Flame size={17} color="#13b8ac" /> Trending Hashtags
              </h2>
              {data.trendingHashtags.length === 0 ? (
                <p className="csp-inline-85e5b0d245b1">No active hashtags yet.</p>
              ) : (
                <div className="community-hashtags">
                  {data.trendingHashtags.map((tag) => (
                    <Link
                      key={tag.id}
                      href={`/community/hashtags/${encodeURIComponent(tag.tag)}`}
                      className="community-hashtag-pill csp-inline-201531e1cb2c"

                    >
                      <Hash size={13} /> {tag.tag} ({tag.postsCount})
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {data.featuredRestaurantPosts.length > 0 && (
              <section>
                <h2 className="csp-inline-5be9a2e7422d">
                  <Store size={17} color="#b45309" /> Featured Restaurant Posts
                </h2>
                {data.featuredRestaurantPosts.map((post) => (
                  <CommunityPostCard key={post.id} post={post} />
                ))}
              </section>
            )}

            <section>
              <h2 className="csp-inline-0a155ab1457e">Popular Food Posts</h2>
              {data.popularPosts.length === 0 ? (
                <div className="community-card csp-inline-ddb2a2a3fb5a" >No popular posts yet.</div>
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

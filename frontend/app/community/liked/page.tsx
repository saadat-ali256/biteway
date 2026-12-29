"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Heart } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { CommunityPostCard } from "@/components/community/CommunityPostCard";
import { CommunityShell } from "@/components/community/CommunityShell";
import { CustomerStateBanner, SkeletonOrderList } from "@/components/loading/CustomerSkeletons";
import { getMyLikedPosts } from "@/services/communityService";
import type { CommunityPost } from "@/types/community";

export default function MyLikedPostsPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace(`/login?next=${encodeURIComponent("/community/liked")}`);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    getMyLikedPosts(1, 20, controller.signal)
      .then((res) => setPosts(res.posts))
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Unable to load liked posts.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [authLoading, retryCount, user, router]);

  return (
    <CommunityShell>
      <section className="community-card csp-inline-90441d48fe4b" >
        <span className="csp-inline-48b599fd7256">PRIVATE COLLECTION</span>
        <h1 className="csp-inline-6837a8523922">Posts you liked</h1>
        <p className="csp-inline-d5041c2380fb">Only you can view your liked posts list.</p>
      </section>

      {error && (
        <CustomerStateBanner
          title="Liked posts could not be loaded"
          message={error}
          onRetry={() => setRetryCount((c) => c + 1)}
        />
      )}
      {loading && <SkeletonOrderList count={2} />}

      {!loading && !error && posts.length === 0 && (
        <div className="community-card csp-inline-a9282fe37563" >
          <Heart size={28} color="#13b8ac" />
          <strong className="csp-inline-d4f30425a187">No liked posts yet</strong>
          <p className="csp-inline-d5041c2380fb">Tap the heart on posts in the feed to save your favorites here.</p>
          <Link href="/community" className="community-btn-primary">Explore feed</Link>
        </div>
      )}

      {!loading && posts.map((post) => (
        <CommunityPostCard
          key={post.id}
          post={post}
          onPostUpdated={(u) => {
            if (!u.isLiked) setPosts((prev) => prev.filter((p) => p.id !== u.id));
            else setPosts((prev) => prev.map((p) => (p.id === u.id ? u : p)));
          }}
        />
      ))}
    </CommunityShell>
  );
}

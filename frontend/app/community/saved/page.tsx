"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Bookmark } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { CommunityPostCard } from "@/components/community/CommunityPostCard";
import { CommunityShell } from "@/components/community/CommunityShell";
import { getMySavedPosts } from "@/services/communityService";
import type { CommunityPost } from "@/types/community";

export default function MySavedPostsPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace(`/login?next=${encodeURIComponent("/community/saved")}`);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    getMySavedPosts(1, 20, controller.signal)
      .then((res) => setPosts(res.posts))
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Unable to load saved posts.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [authLoading, user, router]);

  return (
    <CommunityShell>
      <section className="community-card" style={{ marginBottom: 16 }}>
        <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: "1.4px", color: "#087f78" }}>PRIVATE BOOKMARKS</span>
        <h1 style={{ margin: "4px 0 4px", fontSize: 22, fontWeight: 800 }}>Saved posts</h1>
        <p style={{ margin: 0, fontSize: 13, color: "var(--bw-muted)" }}>Only you can view your saved community bookmarks.</p>
      </section>

      {error && <div className="community-card" role="alert">{error}</div>}
      {loading && <div className="community-card"><div className="community-skeleton" style={{ height: 220 }} /></div>}

      {!loading && !error && posts.length === 0 && (
        <div className="community-card" style={{ textAlign: "center", padding: 36, display: "grid", gap: 10, justifyItems: "center" }}>
          <Bookmark size={28} color="#13b8ac" />
          <strong style={{ fontSize: 16 }}>No saved posts yet</strong>
          <p style={{ margin: 0, fontSize: 13, color: "var(--bw-muted)" }}>Tap Save on posts in the feed to bookmark them here.</p>
          <Link href="/community" className="community-btn-primary">Explore feed</Link>
        </div>
      )}

      {!loading && posts.map((post) => (
        <CommunityPostCard
          key={post.id}
          post={post}
          onPostUpdated={(u) => {
            if (!u.isSaved) setPosts((prev) => prev.filter((p) => p.id !== u.id));
            else setPosts((prev) => prev.map((p) => (p.id === u.id ? u : p)));
          }}
          onPostDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
          onUserBlocked={(uid) => setPosts((prev) => prev.filter((p) => p.author.userId !== uid))}
        />
      ))}
    </CommunityShell>
  );
}

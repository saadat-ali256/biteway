"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, Hash } from "lucide-react";
import { CommunityPostCard } from "@/components/community/CommunityPostCard";
import { CommunityShell } from "@/components/community/CommunityShell";
import { getCommunityFeed } from "@/services/communityService";
import type { CommunityPost } from "@/types/community";

export default function CommunityHashtagTagPage() {
  const params = useParams<{ tag: string }>();
  const rawTag = Array.isArray(params.tag) ? params.tag[0] : params.tag;
  const tag = decodeURIComponent(rawTag || "").replace(/^#+/, "").toLowerCase();

  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!tag) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    getCommunityFeed({ hashtag: tag, limit: 20 }, controller.signal)
      .then((res) => setPosts(res.posts))
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Unable to load hashtag posts.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [tag]);

  return (
    <CommunityShell>
      <div style={{ marginBottom: 14, display: "flex", alignItems: "center", gap: 10 }}>
        <Link href="/community/hashtags" className="community-btn-secondary" style={{ minHeight: 34, fontSize: 12 }}>
          <ArrowLeft size={15} /> Explore
        </Link>
      </div>

      <section className="community-card" style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ width: 44, height: 44, borderRadius: 14, background: "#e6f7f5", color: "#087f78", display: "grid", placeItems: "center" }}>
            <Hash size={22} />
          </span>
          <div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>#{tag}</h1>
            <p style={{ margin: "2px 0 0", fontSize: 13, color: "var(--bw-muted)" }}>
              {loading ? "Loading posts…" : `${posts.length} ${posts.length === 1 ? "post" : "posts"} found`}
            </p>
          </div>
        </div>
      </section>

      {error && <div className="community-card" role="alert">{error}</div>}
      {!loading && !error && posts.length === 0 && (
        <div className="community-card" style={{ textAlign: "center", padding: 32, color: "var(--bw-muted)" }}>
          No published posts for #{tag} yet.
        </div>
      )}
      {!loading && posts.map((post) => (
        <CommunityPostCard
          key={post.id}
          post={post}
          onPostUpdated={(u) => setPosts((prev) => prev.map((p) => (p.id === u.id ? u : p)))}
          onPostDeleted={(id) => setPosts((prev) => prev.filter((p) => p.id !== id))}
        />
      ))}
    </CommunityShell>
  );
}

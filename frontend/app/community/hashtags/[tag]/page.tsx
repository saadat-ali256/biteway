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
      <div className="csp-inline-3c8ec6dcb750">
        <Link href="/community/hashtags" className="community-btn-secondary csp-inline-af6a56051a05" >
          <ArrowLeft size={15} /> Explore
        </Link>
      </div>

      <section className="community-card csp-inline-90441d48fe4b" >
        <div className="csp-inline-fbd04c40697d">
          <span className="csp-inline-679b2e9ec5e7">
            <Hash size={22} />
          </span>
          <div>
            <h1 className="csp-inline-5c82cf12b0ca">#{tag}</h1>
            <p className="csp-inline-893d9cd12897">
              {loading ? "Loading posts…" : `${posts.length} ${posts.length === 1 ? "post" : "posts"} found`}
            </p>
          </div>
        </div>
      </section>

      {error && <div className="community-card" role="alert">{error}</div>}
      {!loading && !error && posts.length === 0 && (
        <div className="community-card csp-inline-4686e56abe1c" >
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

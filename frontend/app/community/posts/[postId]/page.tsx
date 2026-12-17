"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { CommunityPostCard } from "@/components/community/CommunityPostCard";
import { CommunityShell } from "@/components/community/CommunityShell";
import { PostComposerModal } from "@/components/community/PostComposerModal";
import { getCommunityPost } from "@/services/communityService";
import type { CommunityPost } from "@/types/community";

export default function CommunityPostDetailPage() {
  const params = useParams<{ postId: string }>();
  const router = useRouter();
  const postId = Array.isArray(params.postId) ? params.postId[0] : params.postId;

  const [post, setPost] = useState<CommunityPost | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!postId) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    getCommunityPost(postId, controller.signal)
      .then(setPost)
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Post was not found.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [postId]);

  return (
    <CommunityShell>
      <div style={{ marginBottom: 12 }}>
        <Link href="/community" className="community-btn-secondary" style={{ minHeight: 34, fontSize: 12 }}>
          <ArrowLeft size={15} /> Back to feed
        </Link>
      </div>

      {loading && (
        <div className="community-card">
          <div className="community-skeleton" style={{ height: 320 }} />
        </div>
      )}

      {!loading && error && (
        <div className="community-card" role="alert">
          <h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Post unavailable</h2>
          <p style={{ margin: "0 0 14px", color: "var(--bw-muted)", fontSize: 13 }}>{error}</p>
          <Link href="/community" className="community-btn-primary">Return to Community</Link>
        </div>
      )}

      {!loading && post && (
        <CommunityPostCard
          post={post}
          defaultShowComments
          onEditClick={() => setEditing(true)}
          onPostUpdated={setPost}
          onPostDeleted={() => router.replace("/community")}
        />
      )}

      {editing && post && (
        <PostComposerModal
          editingPost={post}
          onClose={() => setEditing(false)}
          onPublished={(updated) => {
            setPost(updated);
            setEditing(false);
          }}
        />
      )}
    </CommunityShell>
  );
}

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
      <div className="csp-inline-6e82ebe0bbb8">
        <Link href="/community" className="community-btn-secondary csp-inline-af6a56051a05" >
          <ArrowLeft size={15} /> Back to feed
        </Link>
      </div>

      {loading && (
        <div className="community-card">
          <div className="community-skeleton csp-inline-c106d7e782cb"  />
        </div>
      )}

      {!loading && error && (
        <div className="community-card" role="alert">
          <h2 className="csp-inline-4b360484c0ef">Post unavailable</h2>
          <p className="csp-inline-8832150fc69f">{error}</p>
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

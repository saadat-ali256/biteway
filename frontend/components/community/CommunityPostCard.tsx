"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  Ban,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Flag,
  Heart,
  MessageCircle,
  MoreHorizontal,
  Pin,
  Share2,
  Sparkles,
  Store,
  Trash2,
  X
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { AssetImage } from "@/components/common/AssetImage";
import { apiAssetUrl } from "@/services/apiClient";
import {
  blockUser,
  createPostComment,
  deleteComment,
  deleteCommunityPost,
  editComment,
  followUser,
  getPostComments,
  getPostLikes,
  likePost,
  savePost,
  shareCommunityPost,
  unfollowUser,
  unlikePost,
  unsavePost
} from "@/services/communityService";
import type { CommunityComment, CommunityPost } from "@/types/community";
import { roleBadgeClass } from "./CommunityShell";
import { ReportModal } from "./ReportModal";

function formatRelativeDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return date.toLocaleDateString();
}

export function CommunityPostCard({
  post,
  defaultShowComments = false,
  onPostUpdated,
  onPostDeleted,
  onUserBlocked,
  onEditClick
}: {
  post: CommunityPost;
  defaultShowComments?: boolean;
  onPostUpdated?: (updated: CommunityPost) => void;
  onPostDeleted?: (postId: string) => void;
  onUserBlocked?: (userId: string) => void;
  onEditClick?: (post: CommunityPost) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { user } = useAuth();

  const [liked, setLiked] = useState(post.isLiked);
  const [likesCount, setLikesCount] = useState(post.likesCount);
  const [likeBusy, setLikeBusy] = useState(false);

  const [saved, setSaved] = useState(Boolean(post.isSaved));
  const [saveBusy, setSaveBusy] = useState(false);

  const [following, setFollowing] = useState(post.isFollowingAuthor);
  const [followBusy, setFollowBusy] = useState(false);

  const [commentsCount, setCommentsCount] = useState(post.commentsCount);
  const [sharesCount, setSharesCount] = useState(post.sharesCount);
  const [shareCopied, setShareCopied] = useState(false);

  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [showLikesModal, setShowLikesModal] = useState(false);
  const [likesUsers, setLikesUsers] = useState<Array<{ likedAt: string; profile: { id: string; displayName: string; username: string; avatarUrl: string | null; roleBadge: string } }>>([]);
  const [likesLoading, setLikesLoading] = useState(false);

  const [showComments, setShowComments] = useState(defaultShowComments);
  const [comments, setComments] = useState<CommunityComment[]>([]);
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [replyTarget, setReplyTarget] = useState<{ id: string; username: string } | null>(null);
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState("");

  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState("");

  const [reportTarget, setReportTarget] = useState<{ type: "POST" | "COMMENT"; id: string } | null>(null);
  const [actionError, setActionError] = useState("");

  function redirectToLogin() {
    router.push(`/login?next=${encodeURIComponent(pathname || `/community/posts/${post.id}`)}`);
  }

  async function handleLikeToggle() {
    if (!user) {
      redirectToLogin();
      return;
    }
    if (likeBusy) return;
    setLikeBusy(true);
    setActionError("");
    try {
      const res = liked ? await unlikePost(post.id) : await likePost(post.id);
      setLiked(res.liked);
      setLikesCount(res.likesCount);
      if (onPostUpdated) {
        onPostUpdated({ ...post, isLiked: res.liked, likesCount: res.likesCount });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to update like.");
    } finally {
      setLikeBusy(false);
    }
  }

  async function handleSaveToggle() {
    if (!user) {
      redirectToLogin();
      return;
    }
    if (saveBusy) return;
    setSaveBusy(true);
    setActionError("");
    try {
      const res = saved ? await unsavePost(post.id) : await savePost(post.id);
      setSaved(res.saved);
      if (onPostUpdated) {
        onPostUpdated({ ...post, isSaved: res.saved });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to update saved state.");
    } finally {
      setSaveBusy(false);
    }
  }

  async function handleBlockAuthor() {
    if (!user) {
      redirectToLogin();
      return;
    }
    setMenuOpen(false);
    setActionError("");
    try {
      await blockUser(post.author.userId);
      if (onUserBlocked) onUserBlocked(post.author.userId);
      else if (onPostDeleted) onPostDeleted(post.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to block user.");
    }
  }

  async function handleFollowToggle() {
    if (!user) {
      redirectToLogin();
      return;
    }
    if (followBusy) return;
    setFollowBusy(true);
    try {
      if (following) await unfollowUser(post.author.userId);
      else await followUser(post.author.userId);
      setFollowing(!following);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to update follow status.");
    } finally {
      setFollowBusy(false);
    }
  }

  async function loadComments() {
    setCommentsLoading(true);
    setCommentError("");
    try {
      const res = await getPostComments(post.id, 1);
      setComments(res.comments);
      setCommentsLoaded(true);
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : "Unable to load comments.");
    } finally {
      setCommentsLoading(false);
    }
  }

  function toggleCommentsPanel() {
    const next = !showComments;
    setShowComments(next);
    if (next && !commentsLoaded) {
      void loadComments();
    }
  }

  if (defaultShowComments && !commentsLoaded && !commentsLoading) {
    void loadComments();
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      redirectToLogin();
      return;
    }
    if (!commentText.trim()) return;
    setCommentBusy(true);
    setCommentError("");
    try {
      const created = await createPostComment(post.id, commentText.trim(), replyTarget?.id ?? null);
      if (replyTarget?.id) {
        setComments((prev) =>
          prev.map((c) => {
            const isParent = c.id === created.parentCommentId || c.id === replyTarget.id;
            if (!isParent) return c;
            return {
              ...c,
              repliesCount: c.repliesCount + 1,
              replies: [...(c.replies ?? []), created]
            };
          })
        );
      } else {
        setComments((prev) => [...prev, created]);
      }
      setCommentsCount((c) => c + 1);
      setCommentText("");
      setReplyTarget(null);
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : "Unable to submit comment.");
    } finally {
      setCommentBusy(false);
    }
  }

  async function handleSaveEditedComment(commentId: string) {
    if (!editingCommentText.trim()) return;
    try {
      const updated = await editComment(commentId, editingCommentText.trim());
      setComments((prev) =>
        prev.map((c) => {
          if (c.id === commentId) return { ...c, content: updated.content, isEdited: true };
          if (c.replies?.some((r) => r.id === commentId)) {
            return {
              ...c,
              replies: c.replies.map((r) => (r.id === commentId ? { ...r, content: updated.content, isEdited: true } : r))
            };
          }
          return c;
        })
      );
      setEditingCommentId(null);
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : "Unable to edit comment.");
    }
  }

  async function handleDeleteComment(commentId: string) {
    try {
      await deleteComment(commentId);
      setComments((prev) =>
        prev
          .filter((c) => c.id !== commentId)
          .map((c) => ({
            ...c,
            replies: c.replies?.filter((r) => r.id !== commentId)
          }))
      );
      setCommentsCount((c) => Math.max(0, c - 1));
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : "Unable to delete comment.");
    }
  }

  async function handleShare() {
    const url = `${window.location.origin}/community/posts/${post.id}`;
    try {
      const res = await shareCommunityPost(post.id);
      setSharesCount(res.sharesCount);
    } catch {
      // still allow sharing link
    }

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `${post.author.displayName} on BiteWay Community`,
          text: post.caption?.slice(0, 120) || "Check out this food post on BiteWay!",
          url
        });
        return;
      } catch {
        // fallback to clipboard copy
      }
    }

    if (navigator.clipboard) {
      await navigator.clipboard.writeText(url).catch(() => undefined);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2200);
    }
  }

  async function openLikesModal() {
    setShowLikesModal(true);
    setLikesLoading(true);
    try {
      const res = await getPostLikes(post.id, 1);
      setLikesUsers(res.likes);
    } catch {
      // ignored
    } finally {
      setLikesLoading(false);
    }
  }

  async function confirmDeletePost() {
    setDeleting(true);
    try {
      await deleteCommunityPost(post.id);
      if (onPostDeleted) onPostDeleted(post.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to delete post.");
    } finally {
      setDeleting(false);
      setDeleteConfirm(false);
    }
  }

  const galleryClass =
    post.images.length === 1
      ? "community-gallery-grid community-gallery-grid--1"
      : post.images.length === 2
        ? "community-gallery-grid community-gallery-grid--2"
        : "community-gallery-grid community-gallery-grid--multi";

  const displayedImages = post.images.slice(0, 4);
  const extraCount = post.images.length - 4;

  return (
    <article className="community-post-card" aria-label={`Post by ${post.author.displayName}`}>
      {/* Header */}
      <header className="community-post-header">
        <Link href={`/community/profile/${encodeURIComponent(post.author.username)}`} className="community-post-author">
          {post.author.avatarUrl ? (
            <AssetImage
              path={post.author.avatarUrl}
              alt={post.author.displayName}
              className="community-avatar"
              fallback={<span className="community-avatar-fallback">{post.author.displayName.slice(0, 1).toUpperCase()}</span>}
            />
          ) : (
            <span className="community-avatar-fallback">{post.author.displayName.slice(0, 1).toUpperCase()}</span>
          )}
          <div className="community-post-author-meta">
            <div className="community-post-author-line">
              <strong>{post.author.displayName}</strong>
              <span className={roleBadgeClass(post.author.communityRole)}>{post.author.roleBadge}</span>
              {post.isPinned && (
                <span className="bw-badge csp-inline-bc1a351e1cc5" >
                  <Pin size={10} /> Pinned
                </span>
              )}
              {post.isFeatured && (
                <span className="bw-badge csp-inline-355b755c5e7a" >
                  <Sparkles size={10} /> Featured
                </span>
              )}
            </div>
            <div className="community-post-subline">
              <span>@{post.author.username}</span>
              <span>·</span>
              <time dateTime={post.createdAt}>{formatRelativeDate(post.createdAt)}</time>
              {post.author.linkedRestaurant && (
                <>
                  <span>·</span>
                  <span>{post.author.linkedRestaurant.name}</span>
                </>
              )}
            </div>
          </div>
        </Link>

        <div className="csp-inline-9df102c3d313">
          {!post.isOwnPost && (
            <button
              type="button"
              className={[(following ? "community-btn-secondary" : "community-btn-primary"), "csp-inline-281f36b5819b"].filter(Boolean).join(" ")}

              disabled={followBusy}
              onClick={() => void handleFollowToggle()}
            >
              {following ? "Following" : "Follow"}
            </button>
          )}
          <button
            type="button"
            className="community-btn-secondary csp-inline-d0a62023211f"

            aria-label="More post options"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <MoreHorizontal size={16} />
          </button>

          {menuOpen && (
            <div
              className="csp-inline-5287207938cf"
            >
              <Link
                href={`/community/posts/${encodeURIComponent(post.id)}`}
                className="community-nav-item csp-inline-06d626fd023e"

                onClick={() => setMenuOpen(false)}
              >
                Open post page
              </Link>
              {post.isOwnPost && onEditClick && (
                <button
                  type="button"
                  className="community-nav-item csp-inline-06d626fd023e"

                  onClick={() => {
                    setMenuOpen(false);
                    onEditClick(post);
                  }}
                >
                  <Edit3 size={14} /> Edit post
                </button>
              )}
              {post.isOwnPost && (
                <button
                  type="button"
                  className="community-nav-item csp-inline-e0ca19783a5a"

                  onClick={() => {
                    setMenuOpen(false);
                    setDeleteConfirm(true);
                  }}
                >
                  <Trash2 size={14} /> Delete post
                </button>
              )}
              {!post.isOwnPost && (
                <>
                  <button
                    type="button"
                    className="community-nav-item csp-inline-e0ca19783a5a"

                    onClick={() => {
                      setMenuOpen(false);
                      if (!user) redirectToLogin();
                      else setReportTarget({ type: "POST", id: post.id });
                    }}
                  >
                    <Flag size={14} /> Report post
                  </button>
                  <button
                    type="button"
                    className="community-nav-item csp-inline-e0ca19783a5a"

                    onClick={() => void handleBlockAuthor()}
                  >
                    <Ban size={14} /> Block @{post.author.username}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Gallery */}
      {post.images.length > 0 && (
        <div className="community-gallery">
          <div className={galleryClass}>
            {displayedImages.map((img, idx) => (
              <button
                key={img.imageId}
                type="button"
                className="community-gallery-item"
                onClick={() => setLightboxIndex(idx)}
                aria-label={`View photo ${idx + 1} of ${post.images.length}`}
              >
                <AssetImage
                  path={img.url}
                  alt={post.caption ? post.caption.slice(0, 80) : "Food post image"}
                  loading="lazy"
                  fallback={<span className="csp-inline-19bf6429ecb0">Photo unavailable</span>}
                />
                {idx === 3 && extraCount > 0 && (
                  <span className="community-gallery-more">+{extraCount}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Body */}
      <div className="community-post-body">
        <div className="community-post-actions">
          <button
            type="button"
            className={`community-action-btn${liked ? " liked" : ""}`}
            onClick={() => void handleLikeToggle()}
            disabled={likeBusy}
            aria-pressed={liked}
          >
            <Heart size={16} fill={liked ? "currentColor" : "none"} />
            <span>{likesCount}</span>
          </button>

          {likesCount > 0 && (
            <button
              type="button"
              className="community-action-btn csp-inline-b5c792d95c29"

              onClick={() => void openLikesModal()}
            >
              Likes
            </button>
          )}

          <button type="button" className="community-action-btn" onClick={toggleCommentsPanel}>
            <MessageCircle size={16} />
            <span>{commentsCount}</span>
          </button>

          <button type="button" className="community-action-btn" onClick={() => void handleShare()}>
            {shareCopied ? <Check size={16} color="#087f78" /> : <Share2 size={16} />}
            <span>{shareCopied ? "Copied!" : sharesCount > 0 ? `Share (${sharesCount})` : "Share"}</span>
          </button>

          <button
            type="button"
            className={`community-action-btn community-save-action${saved ? " is-saved" : ""}`}
            onClick={() => void handleSaveToggle()}
            disabled={saveBusy}
            aria-pressed={saved}
            aria-label={saved ? "Unsave post" : "Save post"}
          >
            <Bookmark size={16} fill={saved ? "currentColor" : "none"} />
            <span>{saved ? "Saved" : "Save"}</span>
          </button>
        </div>

        {actionError && <p className="csp-inline-dca8c48b8d1c" role="alert">{actionError}</p>}

        {post.taggedRestaurant && (
          <Link href={`/restaurants/${encodeURIComponent(post.taggedRestaurant.id)}`} className="community-restaurant-tag">
            <Store size={14} /> Tagged: {post.taggedRestaurant.name}
          </Link>
        )}

        {post.caption && <p className="community-post-caption">{post.caption}</p>}

        {post.hashtags.length > 0 && (
          <div className="community-hashtags">
            {post.hashtags.map((tag) => (
              <Link key={tag} href={`/community/hashtags/${encodeURIComponent(tag)}`} className="community-hashtag-pill">
                #{tag}
              </Link>
            ))}
          </div>
        )}

        {/* Inline Comments & Replies */}
        {showComments && (
          <div className="csp-inline-0a58dd790ca8">
            {commentsLoading && <p className="csp-inline-b7185fde9d4d">Loading comments…</p>}
            {commentError && <p className="csp-inline-01184cfca522" role="alert">{commentError}</p>}

            {!commentsLoading && comments.length === 0 && (
              <p className="csp-inline-b7185fde9d4d">No comments yet. Start the conversation!</p>
            )}

            {comments.map((c) => (
              <div key={c.id} className="csp-inline-e15aa285c8e3">
                <div className="csp-inline-1e0d00116d4c">
                  <div className="csp-inline-fc8d145baac3">
                    <Link href={`/community/profile/${encodeURIComponent(c.author.username)}`} className="csp-inline-c69579bd978f">
                      {c.author.displayName}
                    </Link>
                    <span className={[(roleBadgeClass(c.author.communityRole)), "csp-inline-9ef598c2295c"].filter(Boolean).join(" ")} >
                      {c.author.roleBadge}
                    </span>
                    <small className="csp-inline-876771c0229b">
                      {formatRelativeDate(c.createdAt)}{c.isEdited ? " (edited)" : ""}
                    </small>
                  </div>
                  <div className="csp-inline-8baca3d85c73">
                    <button
                      type="button"
                      className="csp-inline-9ec033b476cf"
                      onClick={() => {
                        if (!user) redirectToLogin();
                        else setReplyTarget({ id: c.id, username: c.author.username });
                      }}
                    >
                      Reply
                    </button>
                    {c.isOwnComment ? (
                      <>
                        <button
                          type="button"
                          className="csp-inline-a16ae01b915a"
                          onClick={() => {
                            setEditingCommentId(c.id);
                            setEditingCommentText(c.content);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="csp-inline-7b98fbfeccfe"
                          onClick={() => void handleDeleteComment(c.id)}
                        >
                          Delete
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="csp-inline-a16ae01b915a"
                        onClick={() => {
                          if (!user) redirectToLogin();
                          else setReportTarget({ type: "COMMENT", id: c.id });
                        }}
                      >
                        Report
                      </button>
                    )}
                  </div>
                </div>

                {editingCommentId === c.id ? (
                  <div className="csp-inline-880937ed4d0c">
                    <input
                      className="bw-input csp-inline-e9bb91d26424"

                      value={editingCommentText}
                      onChange={(e) => setEditingCommentText(e.target.value)}
                    />
                    <button type="button" className="community-btn-primary csp-inline-3cb217e04556"  onClick={() => void handleSaveEditedComment(c.id)}>Save</button>
                    <button type="button" className="community-btn-secondary csp-inline-3cb217e04556"  onClick={() => setEditingCommentId(null)}>Cancel</button>
                  </div>
                ) : (
                  <p className="csp-inline-2641aaff0d0a">{c.content}</p>
                )}

                {/* Replies */}
                {c.replies && c.replies.length > 0 && (
                  <div className="csp-inline-f2c42642d4a0">
                    {c.replies.map((r) => (
                      <div key={r.id} className="csp-inline-ba0a800983df">
                        <div className="csp-inline-1e0d00116d4c">
                          <div className="csp-inline-589aa364a3f0">
                            <Link href={`/community/profile/${encodeURIComponent(r.author.username)}`} className="csp-inline-baa64143c171">
                              {r.author.displayName}
                            </Link>
                            <small className="csp-inline-49879ddca3f2">{formatRelativeDate(r.createdAt)}{r.isEdited ? " (edited)" : ""}</small>
                          </div>
                          <div className="csp-inline-ebac5526c490">
                            {r.isOwnComment ? (
                              <>
                                <button
                                  type="button"
                                  className="csp-inline-e320f0a9bd2c"
                                  onClick={() => {
                                    setEditingCommentId(r.id);
                                    setEditingCommentText(r.content);
                                  }}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="csp-inline-593d0465ff82"
                                  onClick={() => void handleDeleteComment(r.id)}
                                >
                                  Delete
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="csp-inline-e320f0a9bd2c"
                                onClick={() => {
                                  if (!user) redirectToLogin();
                                  else setReportTarget({ type: "COMMENT", id: r.id });
                                }}
                              >
                                Report
                              </button>
                            )}
                          </div>
                        </div>
                        {editingCommentId === r.id ? (
                          <div className="csp-inline-880937ed4d0c">
                            <input className="bw-input csp-inline-d6fa899b5fc4"  value={editingCommentText} onChange={(e) => setEditingCommentText(e.target.value)} />
                            <button type="button" className="community-btn-primary csp-inline-73687ff58b14"  onClick={() => void handleSaveEditedComment(r.id)}>Save</button>
                            <button type="button" className="community-btn-secondary csp-inline-73687ff58b14"  onClick={() => setEditingCommentId(null)}>Cancel</button>
                          </div>
                        ) : (
                          <p className="csp-inline-d1e9c1e05b16">{r.content}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}

            <form onSubmit={(e) => void handleAddComment(e)} className="csp-inline-6ccaf7291f78">
              {replyTarget && (
                <div className="csp-inline-76707087fd37">
                  <span>Replying to @{replyTarget.username}</span>
                  <button type="button" className="csp-inline-da33d7706a15" onClick={() => setReplyTarget(null)}>Cancel</button>
                </div>
              )}
              <div className="csp-inline-22e013774335">
                <input
                  className="bw-input csp-inline-7f19992a6112"

                  maxLength={1000}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={user ? (replyTarget ? `Reply to @${replyTarget.username}…` : "Write a comment…") : "Sign in to write a comment…"}
                  onFocus={() => {
                    if (!user) redirectToLogin();
                  }}
                />
                <button type="submit" className="community-btn-primary csp-inline-4ed8895c081d"  disabled={commentBusy || !commentText.trim()}>
                  {commentBusy ? "…" : "Post"}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="community-modal-backdrop" onClick={() => setDeleteConfirm(false)}>
          <div className="community-modal csp-inline-6f1e50582221" onClick={(e) => e.stopPropagation()} >
            <h3 className="csp-inline-4b360484c0ef">Delete post?</h3>
            <p className="csp-inline-efc5e1f82f7d">
              This will remove your post from the BiteWay community feed.
            </p>
            <div className="csp-inline-820872603b31">
              <button type="button" className="community-btn-secondary" onClick={() => setDeleteConfirm(false)}>Cancel</button>
              <button type="button" className="community-btn-danger" disabled={deleting} onClick={() => void confirmDeletePost()}>
                {deleting ? "Deleting…" : "Delete post"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox Modal */}
      {lightboxIndex !== null && post.images[lightboxIndex] && (
        <div className="community-modal-backdrop" onClick={() => setLightboxIndex(null)}>
          <div className="csp-inline-b6021e82f6cb" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="community-btn-secondary csp-inline-4c0147eecb1d"

              onClick={() => setLightboxIndex(null)}
              aria-label="Close photo viewer"
            >
              <X size={16} />
            </button>
            <AssetImage
              path={post.images[lightboxIndex].url}
              alt="Full post image"
              className="csp-inline-94fbf9561e98"
              fallback={<div className="csp-inline-026443dae51b">Full image unavailable</div>}
            />
            {post.images.length > 1 && (
              <div className="csp-inline-218ee2ce9d90">
                <button
                  type="button"
                  className="community-btn-secondary"
                  disabled={lightboxIndex === 0}
                  onClick={() => setLightboxIndex((i) => (i !== null && i > 0 ? i - 1 : i))}
                >
                  <ChevronLeft size={16} /> Prev
                </button>
                <span className="csp-inline-7e55dbb31ae5">
                  {lightboxIndex + 1} / {post.images.length}
                </span>
                <button
                  type="button"
                  className="community-btn-secondary"
                  disabled={lightboxIndex === post.images.length - 1}
                  onClick={() => setLightboxIndex((i) => (i !== null && i < post.images.length - 1 ? i + 1 : i))}
                >
                  Next <ChevronRight size={16} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Likes Viewer Modal */}
      {showLikesModal && (
        <div className="community-modal-backdrop" onClick={() => setShowLikesModal(false)}>
          <div className="community-modal csp-inline-6f1e50582221" onClick={(e) => e.stopPropagation()} >
            <div className="csp-inline-586d38a32705">
              <h3 className="csp-inline-f83cf8b68eaa">Liked by</h3>
              <button type="button" className="community-btn-secondary csp-inline-d0a62023211f"  onClick={() => setShowLikesModal(false)}>
                <X size={15} />
              </button>
            </div>
            {likesLoading ? (
              <p className="csp-inline-9a57bf0acea6">Loading likes…</p>
            ) : likesUsers.length === 0 ? (
              <p className="csp-inline-9a57bf0acea6">No likes yet.</p>
            ) : (
              <div className="csp-inline-bb1badad51b4">
                {likesUsers.map((entry) => (
                  <Link
                    key={entry.profile.id}
                    href={`/community/profile/${encodeURIComponent(entry.profile.username)}`}
                    className="csp-inline-16e9c00d49ea"
                    onClick={() => setShowLikesModal(false)}
                  >
                    {entry.profile.avatarUrl ? (
                      <AssetImage
                        path={entry.profile.avatarUrl}
                        alt=""
                        className="community-avatar csp-inline-b4aa71dbc46f"

                        fallback={
                          <span className="community-avatar-fallback csp-inline-9f6d71ab1d48" >
                            {entry.profile.displayName.slice(0, 1).toUpperCase()}
                          </span>
                        }
                      />
                    ) : (
                      <span className="community-avatar-fallback csp-inline-9f6d71ab1d48" >
                        {entry.profile.displayName.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <div>
                      <div className="csp-inline-2cd718bfc5b6">{entry.profile.displayName}</div>
                      <div className="csp-inline-1cd0a9628f9a">@{entry.profile.username} · {entry.profile.roleBadge}</div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {reportTarget && (
        <ReportModal
          targetType={reportTarget.type}
          targetId={reportTarget.id}
          onClose={() => setReportTarget(null)}
        />
      )}
    </article>
  );
}

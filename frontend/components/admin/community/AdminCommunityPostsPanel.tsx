"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiAssetUrl } from "@/services/apiClient";
import {
  adminGetPostDetail,
  adminListPosts,
  adminPermanentDeletePost,
  adminUpdatePost
} from "@/services/communityAdminService";
import type { CommunityPost } from "@/types/community";

export function AdminCommunityPostsPanel() {
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [detail, setDetail] = useState<any | null>(null);
  const [editTarget, setEditTarget] = useState<CommunityPost | null>(null);
  const [caption, setCaption] = useState("");
  const [hashtagsText, setHashtagsText] = useState("");
  const [postStatus, setPostStatus] = useState("PUBLISHED");
  const [isPinned, setIsPinned] = useState(false);
  const [isFeatured, setIsFeatured] = useState(false);
  const [removeImageIds, setRemoveImageIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");

  const [permDeleteTarget, setPermDeleteTarget] = useState<CommunityPost | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [permReason, setPermReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await adminListPosts({
        search: search.trim() || undefined,
        role: role || undefined,
        status: status || undefined
      });
      setPosts(res.posts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load posts.");
    } finally {
      setLoading(false);
    }
  }, [search, role, status]);

  useEffect(() => {
    void load();
  }, [load]);

  function openEdit(post: CommunityPost) {
    setEditTarget(post);
    setCaption(post.caption);
    setHashtagsText(post.hashtags.map((h) => `#${h}`).join(" "));
    setPostStatus(post.status);
    setIsPinned(post.isPinned);
    setIsFeatured(post.isFeatured);
    setRemoveImageIds([]);
    setReason("");
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setBusy(true);
    setError("");
    try {
      await adminUpdatePost(editTarget.id, {
        caption,
        hashtags: hashtagsText.split(/[\s,]+/).filter(Boolean),
        status: postStatus,
        isPinned,
        isFeatured,
        removeImageIds,
        reason: reason || "Admin post moderation"
      });
      setNotice("Post updated.");
      setEditTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update post.");
    } finally {
      setBusy(false);
    }
  }

  async function quickUpdate(post: CommunityPost, updates: Record<string, unknown>, label: string) {
    setError("");
    try {
      await adminUpdatePost(post.id, { ...updates, reason: label });
      setNotice(`${label} applied.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    }
  }

  async function confirmPermDelete(e: FormEvent) {
    e.preventDefault();
    if (!permDeleteTarget) return;
    setBusy(true);
    try {
      await adminPermanentDeletePost(permDeleteTarget.id, confirmText, permReason);
      setNotice("Post permanently deleted.");
      setPermDeleteTarget(null);
      setConfirmText("");
      setPermReason("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-restaurant-panel">
      <div className="restaurant-toolbar">
        <div>
          <h2>Post Management</h2>
          <p>Search, moderate, pin, feature, hide, restore, or permanently delete community posts.</p>
        </div>
        <div className="restaurant-filters">
          <div className="restaurant-search">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search captions, #hashtags, users…" />
          </div>
          <div className="restaurant-status-filter">
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">All roles</option>
              <option value="CUSTOMER">Customer</option>
              <option value="RESTAURANT_OWNER">Restaurant Owner</option>
              <option value="RIDER">Rider</option>
            </select>
          </div>
          <div className="restaurant-status-filter">
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All statuses</option>
              <option value="PUBLISHED">PUBLISHED</option>
              <option value="HIDDEN">HIDDEN</option>
              <option value="UNPUBLISHED">UNPUBLISHED</option>
              <option value="DELETED">DELETED</option>
            </select>
          </div>
        </div>
      </div>

      {error && <div className="admin-error" style={{ margin: 16 }} role="alert"><span>{error}</span></div>}
      {notice && <div className="restaurant-success"><span>✓</span> {notice} <button type="button" onClick={() => setNotice("")}>×</button></div>}

      <div className="restaurant-table-wrap">
        <table className="admin-restaurant-table">
          <thead>
            <tr>
              <th>Author & Caption</th>
              <th>Media & Tags</th>
              <th>Engagement</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} style={{ textAlign: "center" }}>Loading posts…</td></tr>
            ) : posts.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign: "center" }}>No posts found.</td></tr>
            ) : (
              posts.map((p) => (
                <tr key={p.id}>
                  <td data-label="Author & Caption">
                    <div>
                      <strong>{p.author.displayName} (@{p.author.username})</strong>
                      <small style={{ display: "block" }}>{p.caption ? p.caption.slice(0, 80) : "(No caption)"}</small>
                    </div>
                  </td>
                  <td data-label="Media & Tags">
                    <small>{p.images.length} photo(s) · {p.hashtags.map((h) => `#${h}`).join(" ") || "No tags"}</small>
                  </td>
                  <td data-label="Engagement">
                    <small>{p.likesCount} likes · {p.commentsCount} comments · {p.sharesCount} shares</small>
                  </td>
                  <td data-label="Status">
                    <span className={`restaurant-status-badge ${p.status.toLowerCase()}`}>{p.status}</span>
                    {p.isPinned && <small style={{ display: "block" }}>Pinned</small>}
                    {p.isFeatured && <small style={{ display: "block" }}>Featured</small>}
                  </td>
                  <td data-label="Actions">
                    <div className="restaurant-row-actions">
                      <button type="button" className="restaurant-action-secondary" onClick={async () => setDetail(await adminGetPostDetail(p.id))}>Details</button>
                      <button type="button" className="restaurant-action-secondary" onClick={() => openEdit(p)}>Edit</button>
                      <button type="button" className="restaurant-action-secondary" onClick={() => void quickUpdate(p, { isPinned: !p.isPinned }, p.isPinned ? "Unpin post" : "Pin post")}>
                        {p.isPinned ? "Unpin" : "Pin"}
                      </button>
                      <button type="button" className="restaurant-action-secondary" onClick={() => void quickUpdate(p, { status: p.status === "PUBLISHED" ? "HIDDEN" : "PUBLISHED" }, p.status === "PUBLISHED" ? "Hide post" : "Publish post")}>
                        {p.status === "PUBLISHED" ? "Hide" : "Publish"}
                      </button>
                      <button type="button" className="restaurant-action-reject" onClick={() => setPermDeleteTarget(p)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {detail && (
        <div className="restaurant-modal-backdrop" onClick={() => setDetail(null)}>
          <div className="restaurant-modal" onClick={(e) => e.stopPropagation()}>
            <div className="restaurant-modal-header">
              <div><span className="admin-eyebrow">POST DETAILS</span><h2>@{detail.post.author.username}</h2></div>
              <button type="button" onClick={() => setDetail(null)}>×</button>
            </div>
            <div className="restaurant-details-content">
              <p>{detail.post.caption}</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                {detail.post.images.map((img: any) => (
                  <img key={img.imageId} src={apiAssetUrl(img.thumbnailUrl || img.url)} alt="" style={{ width: 90, height: 90, objectFit: "cover", borderRadius: 8 }} />
                ))}
              </div>
              <div className="restaurant-detail-grid">
                <div className="restaurant-detail-field"><span>Likes</span><strong>{detail.likes.length}</strong></div>
                <div className="restaurant-detail-field"><span>Comments</span><strong>{detail.comments.length}</strong></div>
                <div className="restaurant-detail-field"><span>Shares</span><strong>{detail.post.sharesCount}</strong></div>
                <div className="restaurant-detail-field"><span>Reports</span><strong>{detail.reports.length}</strong></div>
              </div>
            </div>
          </div>
        </div>
      )}

      {editTarget && (
        <div className="restaurant-modal-backdrop" onClick={() => setEditTarget(null)}>
          <div className="restaurant-modal restaurant-action-modal" onClick={(e) => e.stopPropagation()}>
            <div className="restaurant-modal-header" style={{ padding: "0 0 14px" }}>
              <div><span className="admin-eyebrow">EDIT / MODERATE POST</span><h2>@{editTarget.author.username}</h2></div>
              <button type="button" onClick={() => setEditTarget(null)}>×</button>
            </div>
            <form onSubmit={(e) => void saveEdit(e)} style={{ display: "grid", gap: 10, marginTop: 10 }}>
              <label className="restaurant-reason-field"><span>Caption</span>
                <textarea value={caption} onChange={(e) => setCaption(e.target.value)} />
              </label>
              <label className="restaurant-reason-field"><span>Hashtags</span>
                <input className="bw-input" value={hashtagsText} onChange={(e) => setHashtagsText(e.target.value)} />
              </label>
              <label className="restaurant-reason-field"><span>Status</span>
                <select className="bw-input" value={postStatus} onChange={(e) => setPostStatus(e.target.value)}>
                  <option value="PUBLISHED">PUBLISHED</option>
                  <option value="HIDDEN">HIDDEN</option>
                  <option value="UNPUBLISHED">UNPUBLISHED</option>
                  <option value="DELETED">DELETED</option>
                </select>
              </label>
              <div style={{ display: "flex", gap: 16 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} /> Pinned
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={isFeatured} onChange={(e) => setIsFeatured(e.target.checked)} /> Featured
                </label>
              </div>
              {editTarget.images.length > 0 && (
                <div>
                  <span style={{ fontSize: 11, fontWeight: 700 }}>Remove Images:</span>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
                    {editTarget.images.map((img) => {
                      const marked = removeImageIds.includes(img.imageId);
                      return (
                        <button
                          key={img.imageId}
                          type="button"
                          onClick={() => setRemoveImageIds((prev) => marked ? prev.filter((id) => id !== img.imageId) : [...prev, img.imageId])}
                          style={{ border: marked ? "2px solid #e52e39" : "1px solid #ccc", borderRadius: 8, padding: 2, opacity: marked ? 0.5 : 1 }}
                        >
                          <img src={apiAssetUrl(img.thumbnailUrl || img.url)} alt="" style={{ width: 60, height: 60, objectFit: "cover", borderRadius: 6 }} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <label className="restaurant-reason-field"><span>Reason</span>
                <input className="bw-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Moderation reason" />
              </label>
              <div className="restaurant-modal-actions">
                <button type="button" className="restaurant-action-secondary" onClick={() => setEditTarget(null)}>Cancel</button>
                <button type="submit" className="restaurant-action-approve" disabled={busy}>Save changes</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {permDeleteTarget && (
        <div className="restaurant-modal-backdrop" onClick={() => setPermDeleteTarget(null)}>
          <div className="restaurant-modal restaurant-action-modal" onClick={(e) => e.stopPropagation()}>
            <div className="restaurant-modal-header" style={{ padding: "0 0 14px" }}>
              <div><span className="admin-eyebrow">PERMANENT POST DELETION</span><h2>Confirm deletion</h2></div>
              <button type="button" onClick={() => setPermDeleteTarget(null)}>×</button>
            </div>
            <form onSubmit={(e) => void confirmPermDelete(e)} style={{ display: "grid", gap: 10, marginTop: 10 }}>
              <label className="restaurant-reason-field"><span>Type DELETE to confirm</span>
                <input className="bw-input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} required />
              </label>
              <label className="restaurant-reason-field"><span>Reason</span>
                <input className="bw-input" value={permReason} onChange={(e) => setPermReason(e.target.value)} required />
              </label>
              <div className="restaurant-modal-actions">
                <button type="button" className="restaurant-action-secondary" onClick={() => setPermDeleteTarget(null)}>Cancel</button>
                <button type="submit" className="restaurant-action-reject" disabled={busy || confirmText !== "DELETE"}>Permanently delete</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

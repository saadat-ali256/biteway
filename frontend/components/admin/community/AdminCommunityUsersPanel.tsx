"use client";

import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { apiAssetUrl } from "@/services/apiClient";
import {
  adminGetProfileDetail,
  adminListProfiles,
  adminModerateProfile,
  adminPermanentDeleteProfile,
  adminSoftDeleteProfile,
  adminUpdateProfile,
  adminUploadProfileMedia
} from "@/services/communityAdminService";
import type { CommunityProfile } from "@/types/community";

export function AdminCommunityUsersPanel() {
  const [profiles, setProfiles] = useState<CommunityProfile[]>([]);
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [detail, setDetail] = useState<any | null>(null);
  const [editTarget, setEditTarget] = useState<CommunityProfile | null>(null);
  const [editForm, setEditForm] = useState({ displayName: "", username: "", bio: "", isSuggested: false, reason: "" });

  const [modTarget, setModTarget] = useState<CommunityProfile | null>(null);
  const [modAction, setModAction] = useState("WARN");
  const [modReason, setModReason] = useState("");

  const [permDeleteTarget, setPermDeleteTarget] = useState<CommunityProfile | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [permReason, setPermReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await adminListProfiles({ search: search.trim() || undefined, role: role || undefined, status: status || undefined });
      setProfiles(res.profiles);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load community profiles.");
    } finally {
      setLoading(false);
    }
  }, [search, role, status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openDetail(profileId: string) {
    setError("");
    try {
      const d = await adminGetProfileDetail(profileId);
      setDetail(d);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load profile detail.");
    }
  }

  function startEdit(p: CommunityProfile) {
    setEditTarget(p);
    setEditForm({
      displayName: p.displayName,
      username: p.username,
      bio: p.bio,
      isSuggested: p.isSuggested,
      reason: ""
    });
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setBusy(true);
    setError("");
    try {
      await adminUpdateProfile(editTarget.id, editForm);
      setNotice(`Updated profile @${editForm.username}.`);
      setEditTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update profile.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAdminMediaUpload(profileId: string, kind: "avatar" | "cover", e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const updated = await adminUploadProfileMedia(profileId, kind, file, `Admin updated ${kind}`);
      setEditTarget(updated);
      setNotice(`Updated ${kind} image for @${updated.username}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to upload ${kind}.`);
    } finally {
      setBusy(false);
    }
  }

  async function submitModeration(e: FormEvent) {
    e.preventDefault();
    if (!modTarget) return;
    setBusy(true);
    setError("");
    try {
      if (modAction === "SOFT_DELETE") {
        await adminSoftDeleteProfile(modTarget.id, modReason);
        setNotice(`Soft-deleted community profile @${modTarget.username}. Main BiteWay account preserved.`);
      } else {
        await adminModerateProfile(modTarget.id, modAction, modReason);
        setNotice(`Applied ${modAction} to @${modTarget.username}.`);
      }
      setModTarget(null);
      setModReason("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Moderation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPermanentDelete(e: FormEvent) {
    e.preventDefault();
    if (!permDeleteTarget) return;
    setBusy(true);
    setError("");
    try {
      await adminPermanentDeleteProfile(permDeleteTarget.id, confirmText, permReason);
      setNotice(`Permanently deleted community profile @${permDeleteTarget.username}. Main marketplace account and order/financial records were preserved.`);
      setPermDeleteTarget(null);
      setConfirmText("");
      setPermReason("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Permanent delete failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-restaurant-panel">
      <div className="restaurant-toolbar">
        <div>
          <h2>Community Users & Profiles</h2>
          <p>Manage Customer, Restaurant Owner, and Rider community profiles independently of marketplace accounts.</p>
        </div>
        <div className="restaurant-filters">
          <div className="restaurant-search">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search display name or @username…" />
          </div>
          <div className="restaurant-status-filter">
            <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Filter by role">
              <option value="">All roles</option>
              <option value="CUSTOMER">Customer</option>
              <option value="RESTAURANT_OWNER">Restaurant Owner</option>
              <option value="RIDER">Rider</option>
            </select>
          </div>
          <div className="restaurant-status-filter">
            <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="">Active & Restricted</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="RESTRICTED">RESTRICTED</option>
              <option value="SUSPENDED">SUSPENDED</option>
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
              <th>Profile</th>
              <th>Role & Access</th>
              <th>Stats</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} style={{ textAlign: "center" }}>Loading community profiles…</td></tr>
            ) : profiles.length === 0 ? (
              <tr><td colSpan={5} style={{ textAlign: "center" }}>No matching community profiles found.</td></tr>
            ) : (
              profiles.map((p) => (
                <tr key={p.id}>
                  <td data-label="Profile">
                    <div className="restaurant-name-cell">
                      {p.avatarUrl ? (
                        <img src={apiAssetUrl(p.avatarUrl)} alt="" style={{ width: 34, height: 34, borderRadius: "50%", objectFit: "cover" }} />
                      ) : (
                        <span className="restaurant-table-icon">{p.displayName.slice(0, 1).toUpperCase()}</span>
                      )}
                      <div>
                        <strong>{p.displayName}</strong>
                        <small>@{p.username} · Joined {new Date(p.createdAt).toLocaleDateString()}</small>
                      </div>
                    </div>
                  </td>
                  <td data-label="Role & Access">
                    <div className="restaurant-owner-cell">
                      <strong>{p.roleBadge}</strong>
                      <small>Post: {p.canPost ? "Yes" : "No"} · Comment: {p.canComment ? "Yes" : "No"}</small>
                    </div>
                  </td>
                  <td data-label="Stats">
                    <small>{p.postsCount} posts · {p.followersCount} followers · {p.followingCount} following</small>
                  </td>
                  <td data-label="Status">
                    <span className={`restaurant-status-badge ${p.status.toLowerCase()}`}>{p.status}</span>
                  </td>
                  <td data-label="Actions">
                    <div className="restaurant-row-actions">
                      <button type="button" className="restaurant-action-secondary" onClick={() => void openDetail(p.id)}>Inspect</button>
                      <button type="button" className="restaurant-action-secondary" onClick={() => startEdit(p)}>Edit</button>
                      <button type="button" className="restaurant-action-approve" onClick={() => { setModTarget(p); setModAction(p.status === "SUSPENDED" || p.status === "DELETED" ? "RESTORE" : "RESTRICT_POSTING"); }}>Moderate</button>
                      <button type="button" className="restaurant-action-reject" onClick={() => setPermDeleteTarget(p)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Inspect Modal */}
      {detail && (
        <div className="restaurant-modal-backdrop" onClick={() => setDetail(null)}>
          <div className="restaurant-modal" onClick={(e) => e.stopPropagation()}>
            <div className="restaurant-modal-header">
              <div><span className="admin-eyebrow">PROFILE DETAIL</span><h2>{detail.profile.displayName} (@{detail.profile.username})</h2></div>
              <button type="button" onClick={() => setDetail(null)}>×</button>
            </div>
            <div className="restaurant-details-content">
              <div className="restaurant-detail-grid">
                <div className="restaurant-detail-field"><span>Role</span><strong>{detail.profile.roleBadge}</strong></div>
                <div className="restaurant-detail-field"><span>Status</span><strong>{detail.profile.status}</strong></div>
                <div className="restaurant-detail-field"><span>Followers / Following</span><strong>{detail.activitySummary.followersCount} / {detail.activitySummary.followingCount}</strong></div>
                <div className="restaurant-detail-field"><span>Reports Received</span><strong>{detail.activitySummary.reportsReceivedCount}</strong></div>
              </div>
              <p style={{ marginTop: 12, fontSize: 12 }}><strong>Bio:</strong> {detail.profile.bio || "—"}</p>
              <div className="restaurant-review-history">
                <h3>Recent Posts ({detail.posts.length})</h3>
                {detail.posts.slice(0, 5).map((post: any) => (
                  <div key={post.id}>
                    <strong>{post.status} · {new Date(post.createdAt).toLocaleString()}</strong>
                    <p>{post.caption || `${post.images.length} photo(s)`}</p>
                  </div>
                ))}
              </div>
              <div className="restaurant-review-history">
                <h3>Moderation History ({detail.moderationHistory.length})</h3>
                {detail.moderationHistory.map((m: any) => (
                  <div key={m.id}>
                    <strong>{m.action} · {new Date(m.createdAt).toLocaleString()}</strong>
                    <p>{m.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editTarget && (
        <div className="restaurant-modal-backdrop" onClick={() => setEditTarget(null)}>
          <div className="restaurant-modal restaurant-action-modal" onClick={(e) => e.stopPropagation()}>
            <div className="restaurant-modal-header" style={{ padding: "0 0 14px" }}>
              <div><span className="admin-eyebrow">EDIT PROFILE</span><h2>@{editTarget.username}</h2></div>
              <button type="button" onClick={() => setEditTarget(null)}>×</button>
            </div>
            <div style={{ display: "flex", gap: 8, margin: "12px 0" }}>
              <label className="restaurant-action-secondary" style={{ padding: "8px 10px", borderRadius: 7, cursor: "pointer", fontSize: 11 }}>
                Upload Avatar
                <input type="file" accept="image/jpeg,image/png,image/webp" style={{ display: "none" }} onChange={(e) => void handleAdminMediaUpload(editTarget.id, "avatar", e)} />
              </label>
              <label className="restaurant-action-secondary" style={{ padding: "8px 10px", borderRadius: 7, cursor: "pointer", fontSize: 11 }}>
                Upload Cover
                <input type="file" accept="image/jpeg,image/png,image/webp" style={{ display: "none" }} onChange={(e) => void handleAdminMediaUpload(editTarget.id, "cover", e)} />
              </label>
            </div>
            <form onSubmit={(e) => void saveEdit(e)} style={{ display: "grid", gap: 10 }}>
              <label className="restaurant-reason-field"><span>Display name</span>
                <input className="bw-input" value={editForm.displayName} onChange={(e) => setEditForm({ ...editForm, displayName: e.target.value })} required />
              </label>
              <label className="restaurant-reason-field"><span>Username</span>
                <input className="bw-input" value={editForm.username} onChange={(e) => setEditForm({ ...editForm, username: e.target.value })} required />
              </label>
              <label className="restaurant-reason-field"><span>Bio</span>
                <textarea value={editForm.bio} onChange={(e) => setEditForm({ ...editForm, bio: e.target.value })} />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                <input type="checkbox" checked={editForm.isSuggested} onChange={(e) => setEditForm({ ...editForm, isSuggested: e.target.checked })} />
                Feature as Suggested Profile
              </label>
              <label className="restaurant-reason-field"><span>Audit reason</span>
                <input className="bw-input" value={editForm.reason} onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })} placeholder="Reason for administrative profile edit" />
              </label>
              <div className="restaurant-modal-actions">
                <button type="button" className="restaurant-action-secondary" onClick={() => setEditTarget(null)}>Cancel</button>
                <button type="submit" className="restaurant-action-approve" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Moderate Modal */}
      {modTarget && (
        <div className="restaurant-modal-backdrop" onClick={() => setModTarget(null)}>
          <div className="restaurant-modal restaurant-action-modal" onClick={(e) => e.stopPropagation()}>
            <div className="restaurant-modal-header" style={{ padding: "0 0 14px" }}>
              <div><span className="admin-eyebrow">MODERATION</span><h2>@{modTarget.username}</h2></div>
              <button type="button" onClick={() => setModTarget(null)}>×</button>
            </div>
            <form onSubmit={(e) => void submitModeration(e)} style={{ display: "grid", gap: 12, marginTop: 12 }}>
              <label className="restaurant-reason-field"><span>Action</span>
                <select className="bw-input" value={modAction} onChange={(e) => setModAction(e.target.value)}>
                  <option value="WARN">Send Warning</option>
                  <option value="RESTRICT_POSTING">Restrict Posting</option>
                  <option value="ALLOW_POSTING">Restore Posting</option>
                  <option value="RESTRICT_COMMENTING">Restrict Commenting</option>
                  <option value="ALLOW_COMMENTING">Restore Commenting</option>
                  <option value="SUSPEND">Suspend Community Access</option>
                  <option value="RESTORE">Restore Community Access</option>
                  <option value="SOFT_DELETE">Soft Delete Community Profile</option>
                </select>
              </label>
              <label className="restaurant-reason-field"><span>Reason (logged & sent to user)</span>
                <textarea value={modReason} onChange={(e) => setModReason(e.target.value)} required minLength={3} placeholder="Explain the moderation action…" />
              </label>
              <div className="restaurant-modal-actions">
                <button type="button" className="restaurant-action-secondary" onClick={() => setModTarget(null)}>Cancel</button>
                <button type="submit" className="restaurant-action-approve" disabled={busy}>{busy ? "Applying…" : "Apply action"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Permanent Delete Modal */}
      {permDeleteTarget && (
        <div className="restaurant-modal-backdrop" onClick={() => setPermDeleteTarget(null)}>
          <div className="restaurant-modal restaurant-action-modal" onClick={(e) => e.stopPropagation()}>
            <div className="restaurant-modal-header" style={{ padding: "0 0 14px" }}>
              <div><span className="admin-eyebrow">PERMANENT COMMUNITY DELETION</span><h2>@{permDeleteTarget.username}</h2></div>
              <button type="button" onClick={() => setPermDeleteTarget(null)}>×</button>
            </div>
            <p className="restaurant-action-copy">
              This permanently removes only the user&apos;s <strong>community profile, posts, comments, likes, follows, and media</strong>.
              Their main BiteWay account, customer orders, restaurant records, rider deliveries, and financial records will <strong>NOT</strong> be deleted.
            </p>
            <form onSubmit={(e) => void submitPermanentDelete(e)} style={{ display: "grid", gap: 10 }}>
              <label className="restaurant-reason-field"><span>Type DELETE to confirm</span>
                <input className="bw-input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="DELETE" required />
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

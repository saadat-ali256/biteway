"use client";

import { useCallback, useEffect, useState } from "react";
import {
  adminGetEngagement,
  adminListComments,
  adminModerateComment,
  adminRemoveFollow
} from "@/services/communityAdminService";

export function AdminCommunityCommentsEngagementPanel() {
  const [subTab, setSubTab] = useState<"comments" | "engagement">("comments");
  const [comments, setComments] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [engagement, setEngagement] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (subTab === "comments") {
        const res = await adminListComments({ search: search.trim() || undefined, status: status || undefined });
        setComments(res.comments);
      } else {
        setEngagement(await adminGetEngagement(1));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load moderation data.");
    } finally {
      setLoading(false);
    }
  }, [subTab, search, status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function moderate(commentId: string, action: string, content?: string) {
    try {
      await adminModerateComment(commentId, { action, content, reason: `Admin ${action.toLowerCase()} comment` });
      setNotice(`Comment ${action.toLowerCase()}d.`);
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Moderation failed.");
    }
  }

  async function removeFollow(followId: string) {
    try {
      await adminRemoveFollow(followId, "Admin removed suspicious follow relationship");
      setNotice("Follow relationship removed and logged.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove follow.");
    }
  }

  return (
    <div className="admin-restaurant-panel">
      <div className="restaurant-toolbar">
        <div>
          <h2>Comments, Replies & Engagement</h2>
          <p>Moderate comments/replies and review likes, follows, and suspicious engagement spikes.</p>
        </div>
        <div className="restaurant-filters">
          <button type="button" className={subTab === "comments" ? "restaurant-action-approve" : "restaurant-action-secondary"} onClick={() => setSubTab("comments")}>Comments & Replies</button>
          <button type="button" className={subTab === "engagement" ? "restaurant-action-approve" : "restaurant-action-secondary"} onClick={() => setSubTab("engagement")}>Likes & Follows</button>
        </div>
      </div>

      {error && <div className="admin-error" style={{ margin: 16 }} role="alert"><span>{error}</span></div>}
      {notice && <div className="restaurant-success"><span>✓</span> {notice} <button type="button" onClick={() => setNotice("")}>×</button></div>}

      {subTab === "comments" && (
        <>
          <div style={{ padding: "12px 20px", display: "flex", flexWrap: "wrap", gap: 10 }}>
            <div className="restaurant-search"><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search comment text…" /></div>
            <div className="restaurant-status-filter">
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">All statuses</option>
                <option value="VISIBLE">VISIBLE</option>
                <option value="HIDDEN">HIDDEN</option>
                <option value="DELETED">DELETED</option>
              </select>
            </div>
          </div>
          <div className="restaurant-table-wrap">
            <table className="admin-restaurant-table">
              <thead>
                <tr>
                  <th>Author</th>
                  <th>Comment</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={4} style={{ textAlign: "center" }}>Loading comments…</td></tr>
                ) : comments.length === 0 ? (
                  <tr><td colSpan={4} style={{ textAlign: "center" }}>No comments found.</td></tr>
                ) : (
                  comments.map((c) => (
                    <tr key={c.id}>
                      <td data-label="Author"><strong>{c.author.displayName}</strong><small>@{c.author.username} · {c.parentCommentId ? "Reply" : "Comment"}</small></td>
                      <td data-label="Comment">
                        {editingId === c.id ? (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            <input className="bw-input" style={{ flex: "1 1 160px" }} value={editingText} onChange={(e) => setEditingText(e.target.value)} />
                            <button type="button" className="restaurant-action-approve" onClick={() => void moderate(c.id, "EDIT", editingText)}>Save</button>
                            <button type="button" className="restaurant-action-secondary" onClick={() => setEditingId(null)}>Cancel</button>
                          </div>
                        ) : (
                          <span>{c.content}</span>
                        )}
                      </td>
                      <td data-label="Status"><span className={`restaurant-status-badge ${c.status.toLowerCase()}`}>{c.status}</span></td>
                      <td data-label="Actions">
                        <div className="restaurant-row-actions">
                          <button type="button" className="restaurant-action-secondary" onClick={() => { setEditingId(c.id); setEditingText(c.content); }}>Edit</button>
                          {c.status === "VISIBLE" ? (
                            <button type="button" className="restaurant-action-secondary" onClick={() => void moderate(c.id, "HIDE")}>Hide</button>
                          ) : (
                            <button type="button" className="restaurant-action-secondary" onClick={() => void moderate(c.id, "RESTORE")}>Restore</button>
                          )}
                          <button type="button" className="restaurant-action-reject" onClick={() => void moderate(c.id, "DELETE")}>Delete</button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {subTab === "engagement" && engagement && (
        <div style={{ padding: 20, display: "grid", gap: 18 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))", gap: 14 }}>
            <section className="admin-activity" style={{ marginTop: 0 }}>
              <h3>Suspicious Like Velocity (24h)</h3>
              {engagement.suspiciousActivity.highVolumeLikes24h.length === 0 ? (
                <p style={{ fontSize: 12, color: "var(--bw-muted)" }}>No suspicious like spikes detected.</p>
              ) : (
                engagement.suspiciousActivity.highVolumeLikes24h.map((s: any) => (
                  <div key={s.userId} style={{ fontSize: 12, padding: "6px 0" }}>@{s.username}: {s.count24h} likes in 24h</div>
                ))
              )}
            </section>
            <section className="admin-activity" style={{ marginTop: 0 }}>
              <h3>Suspicious Follow Velocity (24h)</h3>
              {engagement.suspiciousActivity.highVolumeFollows24h.length === 0 ? (
                <p style={{ fontSize: 12, color: "var(--bw-muted)" }}>No suspicious follow spikes detected.</p>
              ) : (
                engagement.suspiciousActivity.highVolumeFollows24h.map((s: any) => (
                  <div key={s.userId} style={{ fontSize: 12, padding: "6px 0" }}>@{s.username}: {s.count24h} follows in 24h</div>
                ))
              )}
            </section>
          </div>

          <section>
            <h3>Follow Relationships ({engagement.follows.length})</h3>
            <div className="restaurant-table-wrap">
              <table className="admin-restaurant-table">
                <thead><tr><th>Follower</th><th>Following</th><th>Date</th><th>Action</th></tr></thead>
                <tbody>
                  {engagement.follows.map((f: any) => (
                    <tr key={f.id}>
                      <td data-label="Follower"><strong>{f.followerName}</strong><small>@{f.followerUsername}</small></td>
                      <td data-label="Following"><strong>{f.followingName}</strong><small>@{f.followingUsername}</small></td>
                      <td data-label="Date">{new Date(f.createdAt).toLocaleString()}</td>
                      <td data-label="Action"><button type="button" className="restaurant-action-reject" onClick={() => void removeFollow(f.id)}>Remove follow</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h3>Recent Post Likes ({engagement.likes.length})</h3>
            <div className="restaurant-table-wrap">
              <table className="admin-restaurant-table">
                <thead><tr><th>User</th><th>Post ID</th><th>Date</th></tr></thead>
                <tbody>
                  {engagement.likes.map((l: any) => (
                    <tr key={l.id}>
                      <td data-label="User"><strong>{l.displayName}</strong><small>@{l.username}</small></td>
                      <td data-label="Post ID">{l.postId}</td>
                      <td data-label="Date">{new Date(l.createdAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

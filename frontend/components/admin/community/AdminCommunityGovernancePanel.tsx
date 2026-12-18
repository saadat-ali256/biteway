"use client";

import { useCallback, useEffect, useState } from "react";
import {
  adminGetRecoveryItems,
  adminListAuditLogs,
  adminListModerationHistory,
  adminModerateComment,
  adminModerateProfile,
  adminPermanentDeletePost,
  adminPermanentDeleteProfile,
  adminUpdatePost
} from "@/services/communityAdminService";

export function AdminCommunityGovernancePanel() {
  const [subTab, setSubTab] = useState<"audit" | "moderation" | "recovery">("audit");
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [modHistory, setModHistory] = useState<any[]>([]);
  const [recovery, setRecovery] = useState<any | null>(null);
  const [targetTypeFilter, setTargetTypeFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (subTab === "audit") {
        const res = await adminListAuditLogs({ targetType: targetTypeFilter || undefined });
        setAuditLogs(res.logs);
      } else if (subTab === "moderation") {
        const res = await adminListModerationHistory(1);
        setModHistory(res.records);
      } else {
        setRecovery(await adminGetRecoveryItems());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load governance records.");
    } finally {
      setLoading(false);
    }
  }, [subTab, targetTypeFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function restoreProfile(profileId: string) {
    await adminModerateProfile(profileId, "RESTORE", "Restored via Admin Recovery Center");
    setNotice("Profile restored.");
    await load();
  }

  async function restorePost(postId: string) {
    await adminUpdatePost(postId, { status: "PUBLISHED", reason: "Restored via Admin Recovery Center" });
    setNotice("Post restored.");
    await load();
  }

  async function restoreComment(commentId: string) {
    await adminModerateComment(commentId, { action: "RESTORE", reason: "Restored via Admin Recovery Center" });
    setNotice("Comment restored.");
    await load();
  }

  async function permanentDeleteProfile(profileId: string) {
    const confirmText = window.prompt('Type DELETE to permanently remove this community profile (main BiteWay account and orders are preserved):');
    if (confirmText !== "DELETE") return;
    await adminPermanentDeleteProfile(profileId, "DELETE", "Permanent delete from Recovery Center");
    setNotice("Community profile permanently deleted.");
    await load();
  }

  async function permanentDeletePost(postId: string) {
    const confirmText = window.prompt('Type DELETE to permanently remove this post:');
    if (confirmText !== "DELETE") return;
    await adminPermanentDeletePost(postId, "DELETE", "Permanent post delete from Recovery Center");
    setNotice("Post permanently deleted.");
    await load();
  }

  return (
    <div className="admin-restaurant-panel">
      <div className="restaurant-toolbar">
        <div>
          <h2>Audit Logs, Moderation History & Recovery</h2>
          <p>Immutable administrator audit logs, moderation records, and safe soft-delete recovery tools.</p>
        </div>
        <div className="restaurant-filters">
          <button type="button" className={subTab === "audit" ? "restaurant-action-approve" : "restaurant-action-secondary"} onClick={() => setSubTab("audit")}>Audit Logs</button>
          <button type="button" className={subTab === "moderation" ? "restaurant-action-approve" : "restaurant-action-secondary"} onClick={() => setSubTab("moderation")}>Moderation History</button>
          <button type="button" className={subTab === "recovery" ? "restaurant-action-approve" : "restaurant-action-secondary"} onClick={() => setSubTab("recovery")}>Recovery Center</button>
        </div>
      </div>

      {error && <div className="admin-error" style={{ margin: 16 }} role="alert"><span>{error}</span></div>}
      {notice && <div className="restaurant-success"><span>✓</span> {notice} <button type="button" onClick={() => setNotice("")}>×</button></div>}

      {subTab === "audit" && (
        <>
          <div style={{ padding: "12px 20px" }}>
            <div className="restaurant-status-filter">
              <select value={targetTypeFilter} onChange={(e) => setTargetTypeFilter(e.target.value)}>
                <option value="">All target types</option>
                <option value="PROFILE">PROFILE</option>
                <option value="POST">POST</option>
                <option value="COMMENT">COMMENT</option>
                <option value="IMAGE">IMAGE</option>
                <option value="FOLLOW">FOLLOW</option>
                <option value="REPORT">REPORT</option>
                <option value="HASHTAG">HASHTAG</option>
                <option value="SETTINGS">SETTINGS</option>
                <option value="ANNOUNCEMENT">ANNOUNCEMENT</option>
              </select>
            </div>
          </div>
          <div className="restaurant-table-wrap">
            <table className="admin-restaurant-table">
              <thead><tr><th>Admin</th><th>Action & Target</th><th>Reason</th><th>Status</th><th>Timestamp</th></tr></thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={5} style={{ textAlign: "center" }}>Loading immutable audit logs…</td></tr>
                ) : auditLogs.length === 0 ? (
                  <tr><td colSpan={5} style={{ textAlign: "center" }}>No audit logs recorded yet.</td></tr>
                ) : (
                  auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td data-label="Admin"><strong>{l.adminName}</strong><small>{l.adminEmail}</small></td>
                      <td data-label="Action & Target"><strong>{l.action}</strong><small>{l.targetType} · {l.targetId}</small></td>
                      <td data-label="Reason"><small>{l.reason || "—"}</small></td>
                      <td data-label="Status"><span className={`restaurant-status-badge ${l.status === "SUCCESS" ? "active" : "rejected"}`}>{l.status}</span></td>
                      <td data-label="Timestamp"><small>{new Date(l.createdAt).toLocaleString()}</small></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {subTab === "moderation" && (
        <div className="restaurant-table-wrap">
          <table className="admin-restaurant-table">
            <thead><tr><th>Action</th><th>Target</th><th>Reason</th><th>Date</th></tr></thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={4} style={{ textAlign: "center" }}>Loading…</td></tr>
              ) : modHistory.map((m) => (
                <tr key={m.id}>
                  <td data-label="Action"><strong>{m.action}</strong></td>
                  <td data-label="Target">{m.targetType} · {m.targetId}</td>
                  <td data-label="Reason">{m.reason}</td>
                  <td data-label="Date">{new Date(m.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "recovery" && recovery && (
        <div style={{ padding: 20, display: "grid", gap: 18 }}>
          <section>
            <h3>Soft-Deleted Profiles ({recovery.deletedProfiles.length})</h3>
            {recovery.deletedProfiles.length === 0 ? <p style={{ fontSize: 12, color: "var(--bw-muted)" }}>None</p> : (
              <div className="restaurant-table-wrap">
                <table className="admin-restaurant-table">
                  <thead><tr><th>Profile</th><th>Role</th><th>Actions</th></tr></thead>
                  <tbody>
                    {recovery.deletedProfiles.map((p: any) => (
                      <tr key={p.id}>
                        <td data-label="Profile"><strong>{p.displayName}</strong><small>@{p.username}</small></td>
                        <td data-label="Role">{p.roleBadge}</td>
                        <td data-label="Actions">
                          <div className="restaurant-row-actions">
                            <button type="button" className="restaurant-action-approve" onClick={() => void restoreProfile(p.id)}>Restore</button>
                            <button type="button" className="restaurant-action-reject" onClick={() => void permanentDeleteProfile(p.id)}>Permanent Delete</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section>
            <h3>Soft-Deleted Posts ({recovery.deletedPosts.length})</h3>
            {recovery.deletedPosts.length === 0 ? <p style={{ fontSize: 12, color: "var(--bw-muted)" }}>None</p> : (
              <div className="restaurant-table-wrap">
                <table className="admin-restaurant-table">
                  <thead><tr><th>Author</th><th>Caption</th><th>Actions</th></tr></thead>
                  <tbody>
                    {recovery.deletedPosts.map((p: any) => (
                      <tr key={p.id}>
                        <td data-label="Author">@{p.author.username}</td>
                        <td data-label="Caption">{p.caption || `${p.images.length} photo(s)`}</td>
                        <td data-label="Actions">
                          <div className="restaurant-row-actions">
                            <button type="button" className="restaurant-action-approve" onClick={() => void restorePost(p.id)}>Restore</button>
                            <button type="button" className="restaurant-action-reject" onClick={() => void permanentDeletePost(p.id)}>Permanent Delete</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section>
            <h3>Soft-Deleted Comments ({recovery.deletedComments.length})</h3>
            {recovery.deletedComments.length === 0 ? <p style={{ fontSize: 12, color: "var(--bw-muted)" }}>None</p> : (
              <div className="restaurant-table-wrap">
                <table className="admin-restaurant-table">
                  <thead><tr><th>Comment</th><th>Action</th></tr></thead>
                  <tbody>
                    {recovery.deletedComments.map((c: any) => (
                      <tr key={c.id}>
                        <td data-label="Comment">{c.content}</td>
                        <td data-label="Action"><button type="button" className="restaurant-action-approve" onClick={() => void restoreComment(c.id)}>Restore</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

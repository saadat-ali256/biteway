"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  adminGetReportDetail,
  adminListHashtags,
  adminListReports,
  adminProcessReport,
  adminUpdateHashtag
} from "@/services/communityAdminService";
import type { CommunityHashtagItem, CommunityReportStatus } from "@/types/community";

export function AdminCommunityReportsHashtagsPanel({ initialMode = "reports" }: { initialMode?: "reports" | "hashtags" }) {
  const [mode, setMode] = useState<"reports" | "hashtags">(initialMode);
  useEffect(() => { setMode(initialMode); }, [initialMode]);

  const [reports, setReports] = useState<any[]>([]);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [reportDetail, setReportDetail] = useState<any | null>(null);
  const [processStatus, setProcessStatus] = useState<CommunityReportStatus>("RESOLVED");
  const [processAction, setProcessAction] = useState("NONE");
  const [decisionNote, setDecisionNote] = useState("");

  const [hashtags, setHashtags] = useState<CommunityHashtagItem[]>([]);
  const [tagSearch, setTagSearch] = useState("");
  const [tagStatus, setTagStatus] = useState("");
  const [editingTag, setEditingTag] = useState<CommunityHashtagItem | null>(null);
  const [renameTo, setRenameTo] = useState("");
  const [mergeInto, setMergeInto] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (mode === "reports") {
        const res = await adminListReports({ category: categoryFilter || undefined, status: statusFilter || undefined });
        setReports(res.reports);
      } else {
        const res = await adminListHashtags({ search: tagSearch.trim() || undefined, status: tagStatus || undefined });
        setHashtags(res.hashtags);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load data.");
    } finally {
      setLoading(false);
    }
  }, [mode, categoryFilter, statusFilter, tagSearch, tagStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openReport(id: string) {
    setError("");
    try {
      const d = await adminGetReportDetail(id);
      setReportDetail(d);
      setProcessStatus(d.report.status === "PENDING" ? "UNDER_REVIEW" : d.report.status);
      setProcessAction("NONE");
      setDecisionNote(d.report.decisionNote || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load report.");
    }
  }

  async function submitReportProcess(e: FormEvent) {
    e.preventDefault();
    if (!reportDetail) return;
    setBusy(true);
    try {
      await adminProcessReport(reportDetail.report.id, {
        status: processStatus,
        action: processAction,
        decisionNote,
        reason: decisionNote
      });
      setNotice("Report decision recorded.");
      setReportDetail(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to process report.");
    } finally {
      setBusy(false);
    }
  }

  async function updateHashtag(id: string, body: Record<string, unknown>, label: string) {
    setBusy(true);
    try {
      await adminUpdateHashtag(id, { ...body, reason: label });
      setNotice(`${label} applied.`);
      setEditingTag(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update hashtag.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-restaurant-panel">
      <div className="restaurant-toolbar">
        <div>
          <h2>{mode === "reports" ? "Reports Management Center" : "Hashtag & Discovery Management"}</h2>
          <p>{mode === "reports" ? "Review reported posts, comments, and profiles with full moderation actions." : "Rename, merge, hide, remove, or feature hashtags and trending topics."}</p>
        </div>
        <div className="restaurant-filters">
          <button type="button" className={mode === "reports" ? "restaurant-action-approve" : "restaurant-action-secondary"} onClick={() => setMode("reports")}>Reports</button>
          <button type="button" className={mode === "hashtags" ? "restaurant-action-approve" : "restaurant-action-secondary"} onClick={() => setMode("hashtags")}>Hashtags</button>
        </div>
      </div>

      {error && <div className="admin-error" style={{ margin: 16 }} role="alert"><span>{error}</span></div>}
      {notice && <div className="restaurant-success"><span>✓</span> {notice} <button type="button" onClick={() => setNotice("")}>×</button></div>}

      {mode === "reports" ? (
        <>
          <div style={{ padding: "12px 20px", display: "flex", flexWrap: "wrap", gap: 10 }}>
            <div className="restaurant-status-filter">
              <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="">All categories</option>
                <option value="SPAM">Spam</option>
                <option value="INAPPROPRIATE_CONTENT">Inappropriate content</option>
                <option value="HARASSMENT">Harassment</option>
                <option value="FAKE_ACCOUNT">Fake account</option>
                <option value="COPYRIGHT">Copyright</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div className="restaurant-status-filter">
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                <option value="PENDING">PENDING</option>
                <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                <option value="RESOLVED">RESOLVED</option>
                <option value="REJECTED">REJECTED</option>
              </select>
            </div>
          </div>
          <div className="restaurant-table-wrap">
            <table className="admin-restaurant-table">
              <thead><tr><th>Target</th><th>Category & Reason</th><th>Reported User</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={5} style={{ textAlign: "center" }}>Loading reports…</td></tr>
                ) : reports.length === 0 ? (
                  <tr><td colSpan={5} style={{ textAlign: "center" }}>No reports found.</td></tr>
                ) : (
                  reports.map((r) => (
                    <tr key={r.id}>
                      <td data-label="Target"><strong>{r.targetType}</strong><small>{r.targetId}</small></td>
                      <td data-label="Category & Reason"><strong>{r.category}</strong><small>{r.description || "No details"}</small></td>
                      <td data-label="Reported User">{r.targetUser ? `@${r.targetUser.username}` : r.targetUserId}</td>
                      <td data-label="Status"><span className={`restaurant-status-badge ${r.status.toLowerCase()}`}>{r.status}</span></td>
                      <td data-label="Action"><button type="button" className="restaurant-action-approve" onClick={() => void openReport(r.id)}>Review</button></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div style={{ padding: "12px 20px", display: "flex", flexWrap: "wrap", gap: 10 }}>
            <div className="restaurant-search"><input value={tagSearch} onChange={(e) => setTagSearch(e.target.value)} placeholder="Search hashtags…" /></div>
            <div className="restaurant-status-filter">
              <select value={tagStatus} onChange={(e) => setTagStatus(e.target.value)}>
                <option value="">All statuses</option>
                <option value="ACTIVE">ACTIVE</option>
                <option value="HIDDEN">HIDDEN</option>
                <option value="REMOVED">REMOVED</option>
              </select>
            </div>
          </div>
          <div className="restaurant-table-wrap">
            <table className="admin-restaurant-table">
              <thead><tr><th>Hashtag</th><th>Posts</th><th>Discovery Flags</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={5} style={{ textAlign: "center" }}>Loading hashtags…</td></tr>
                ) : hashtags.length === 0 ? (
                  <tr><td colSpan={5} style={{ textAlign: "center" }}>No hashtags found.</td></tr>
                ) : (
                  hashtags.map((h) => (
                    <tr key={h.id}>
                      <td data-label="Hashtag"><strong>#{h.tag}</strong>{h.mergedInto && <small>Merged into #{h.mergedInto}</small>}</td>
                      <td data-label="Posts">{h.postsCount}</td>
                      <td data-label="Discovery Flags"><small>{h.isFeatured ? "Featured" : "—"} · {h.isTrendingPinned ? "Pinned Trending" : "Normal"}</small></td>
                      <td data-label="Status"><span className={`restaurant-status-badge ${(h.status || "active").toLowerCase()}`}>{h.status}</span></td>
                      <td data-label="Actions">
                        <div className="restaurant-row-actions">
                          <button type="button" className="restaurant-action-secondary" onClick={() => { setEditingTag(h); setRenameTo(h.tag); setMergeInto(""); }}>Rename/Merge</button>
                          <button type="button" className="restaurant-action-secondary" onClick={() => void updateHashtag(h.id, { isFeatured: !h.isFeatured }, h.isFeatured ? "Unfeature hashtag" : "Feature hashtag")}>{h.isFeatured ? "Unfeature" : "Feature"}</button>
                          <button type="button" className="restaurant-action-secondary" onClick={() => void updateHashtag(h.id, { isTrendingPinned: !h.isTrendingPinned }, "Toggle trending pin")}>{h.isTrendingPinned ? "Unpin trend" : "Pin trend"}</button>
                          <button type="button" className="restaurant-action-reject" onClick={() => void updateHashtag(h.id, { status: h.status === "ACTIVE" ? "HIDDEN" : "ACTIVE" }, "Toggle hashtag visibility")}>{h.status === "ACTIVE" ? "Hide" : "Activate"}</button>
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

      {/* Report Review Modal */}
      {reportDetail && (
        <div className="restaurant-modal-backdrop" onClick={() => setReportDetail(null)}>
          <div className="restaurant-modal" onClick={(e) => e.stopPropagation()}>
            <div className="restaurant-modal-header">
              <div><span className="admin-eyebrow">PROCESS REPORT</span><h2>{reportDetail.report.targetType} · {reportDetail.report.category}</h2></div>
              <button type="button" onClick={() => setReportDetail(null)}>×</button>
            </div>
            <div className="restaurant-details-content">
              <p><strong>Reporter note:</strong> {reportDetail.report.description || "None"}</p>
              <div style={{ padding: 12, border: "1px solid var(--bw-border)", borderRadius: 10, margin: "10px 0", fontSize: 12 }}>
                <strong>Reported Content Preview:</strong>
                <pre style={{ whiteSpace: "pre-wrap", margin: "6px 0 0", fontSize: 11 }}>{JSON.stringify(reportDetail.targetContent, null, 2)?.slice(0, 800)}</pre>
              </div>
              <form onSubmit={(e) => void submitReportProcess(e)} style={{ display: "grid", gap: 10 }}>
                <label className="restaurant-reason-field"><span>Mark Status</span>
                  <select className="bw-input" value={processStatus} onChange={(e) => setProcessStatus(e.target.value as CommunityReportStatus)}>
                    <option value="PENDING">PENDING</option>
                    <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                    <option value="RESOLVED">RESOLVED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                </label>
                <label className="restaurant-reason-field"><span>Moderation Action</span>
                  <select className="bw-input" value={processAction} onChange={(e) => setProcessAction(e.target.value)}>
                    <option value="NONE">No additional user/content action</option>
                    <option value="REMOVE_CONTENT">Hide Reported Content</option>
                    <option value="WARN">Warn User</option>
                    <option value="RESTRICT_POSTING">Restrict Posting</option>
                    <option value="RESTRICT_COMMENTING">Restrict Commenting</option>
                    <option value="SUSPEND">Suspend Community Access</option>
                  </select>
                </label>
                <label className="restaurant-reason-field"><span>Decision Note / Reason</span>
                  <textarea value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} required />
                </label>
                <div className="restaurant-modal-actions">
                  <button type="button" className="restaurant-action-secondary" onClick={() => setReportDetail(null)}>Cancel</button>
                  <button type="submit" className="restaurant-action-approve" disabled={busy}>Save decision</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Rename / Merge Hashtag Modal */}
      {editingTag && (
        <div className="restaurant-modal-backdrop" onClick={() => setEditingTag(null)}>
          <div className="restaurant-modal restaurant-action-modal" onClick={(e) => e.stopPropagation()}>
            <div className="restaurant-modal-header" style={{ padding: "0 0 12px" }}>
              <div><span className="admin-eyebrow">HASHTAG TOOL</span><h2>#{editingTag.tag}</h2></div>
              <button type="button" onClick={() => setEditingTag(null)}>×</button>
            </div>
            <div style={{ display: "grid", gap: 12, marginTop: 12 }}>
              <div style={{ display: "grid", gap: 6 }}>
                <label style={{ fontSize: 12, fontWeight: 700 }}>Rename to:</label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <input className="bw-input" style={{ flex: "1 1 160px" }} value={renameTo} onChange={(e) => setRenameTo(e.target.value)} />
                  <button type="button" className="restaurant-action-approve" disabled={busy} onClick={() => void updateHashtag(editingTag.id, { renameTo }, `Rename #${editingTag.tag} to #${renameTo}`)}>Rename</button>
                </div>
              </div>
              <div style={{ display: "grid", gap: 6 }}>
                <label style={{ fontSize: 12, fontWeight: 700 }}>Or merge into existing tag:</label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  <input className="bw-input" style={{ flex: "1 1 160px" }} value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} placeholder="target_tag" />
                  <button type="button" className="restaurant-action-approve" disabled={busy || !mergeInto.trim()} onClick={() => void updateHashtag(editingTag.id, { mergeIntoTag: mergeInto }, `Merge #${editingTag.tag} into #${mergeInto}`)}>Merge</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

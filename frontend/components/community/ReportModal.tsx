"use client";

import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { submitReport } from "@/services/communityService";
import type { CommunityReportCategory } from "@/types/community";

const CATEGORIES: Array<{ value: CommunityReportCategory; label: string }> = [
  { value: "SPAM", label: "Spam or misleading promotion" },
  { value: "INAPPROPRIATE_CONTENT", label: "Inappropriate content" },
  { value: "HARASSMENT", label: "Harassment or abusive behavior" },
  { value: "FAKE_ACCOUNT", label: "Fake or impersonating account" },
  { value: "COPYRIGHT", label: "Copyright or stolen media" },
  { value: "OTHER", label: "Other safety concern" }
];

export function ReportModal({
  targetType,
  targetId,
  onClose,
  onSubmitted
}: {
  targetType: "POST" | "COMMENT" | "PROFILE";
  targetId: string;
  onClose: () => void;
  onSubmitted?: () => void;
}) {
  const [category, setCategory] = useState<CommunityReportCategory>("SPAM");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await submitReport({ targetType, targetId, category, description: description.trim() });
      setDone(true);
      if (onSubmitted) onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit report.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="community-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Report content">
      <div className="community-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Report {targetType.toLowerCase()}</h3>
          <button type="button" className="community-btn-secondary" style={{ minHeight: 34, padding: "0 10px" }} onClick={onClose} aria-label="Close report dialog">
            <X size={16} />
          </button>
        </div>

        {done ? (
          <div style={{ display: "grid", gap: 14 }}>
            <p style={{ margin: 0, color: "#087f78", fontWeight: 650 }}>
              Thank you. Your report has been submitted for Super Admin moderation review.
            </p>
            <button type="button" className="community-btn-primary" onClick={onClose}>Close</button>
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} style={{ display: "grid", gap: 14 }}>
            <label style={{ display: "grid", gap: 6, fontSize: 13, fontWeight: 650 }}>
              Reason
              <select
                className="bw-input"
                value={category}
                onChange={(e) => setCategory(e.target.value as CommunityReportCategory)}
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
            </label>

            <label style={{ display: "grid", gap: 6, fontSize: 13, fontWeight: 650 }}>
              Details (optional)
              <textarea
                className="bw-input"
                style={{ minHeight: 90, padding: 12, resize: "vertical" }}
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Provide context that helps moderators review this quickly..."
              />
            </label>

            {error && <p style={{ margin: 0, color: "#b81f2b", fontSize: 13 }} role="alert">{error}</p>}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" className="community-btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
              <button type="submit" className="community-btn-primary" disabled={busy}>
                {busy ? "Submitting…" : "Submit report"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

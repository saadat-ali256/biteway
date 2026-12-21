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
        <div className="csp-inline-669c1fc857ab">
          <h3 className="csp-inline-b36a4c5fa248">Report {targetType.toLowerCase()}</h3>
          <button type="button" className="community-btn-secondary csp-inline-d6ed3d8f48cb"  onClick={onClose} aria-label="Close report dialog">
            <X size={16} />
          </button>
        </div>

        {done ? (
          <div className="csp-inline-988f74ac5e00">
            <p className="csp-inline-e0a8138af561">
              Thank you. Your report has been submitted for Super Admin moderation review.
            </p>
            <button type="button" className="community-btn-primary" onClick={onClose}>Close</button>
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} className="csp-inline-988f74ac5e00">
            <label className="csp-inline-d9a88e91eed4">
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

            <label className="csp-inline-d9a88e91eed4">
              Details (optional)
              <textarea
                className="bw-input csp-inline-7909d38b3c32"

                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Provide context that helps moderators review this quickly..."
              />
            </label>

            {error && <p className="csp-inline-c1a569a6692d" role="alert">{error}</p>}

            <div className="csp-inline-820872603b31">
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

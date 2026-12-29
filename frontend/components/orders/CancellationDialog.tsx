"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useBodyScrollLock } from "@/utils/bodyScrollLock";
import "./cancellation-dialog.css";

interface CancellationDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  loading: boolean;
  error?: string;
  confirmationText?: string;
  onClose: () => void;
  onConfirm: (reason: string, confirmed: boolean) => void;
}

export function CancellationDialog({
  open,
  title,
  description,
  confirmLabel,
  loading,
  error,
  confirmationText,
  onClose,
  onConfirm
}: CancellationDialogProps) {
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);

  useBodyScrollLock(open);

  useEffect(() => {
    if (open) {
      setReason("");
      setConfirmed(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !loading) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [loading, onClose, open]);

  if (!open) return null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 5 || trimmed.length > 1000 || (confirmationText && !confirmed)) return;
    onConfirm(trimmed, confirmed);
  }

  return <div className="order-cancellation-overlay" onMouseDown={(event) => {
    if (event.target === event.currentTarget && !loading) onClose();
  }}>
    <section className="order-cancellation-dialog" role="dialog" aria-modal="true" aria-labelledby="order-cancellation-title">
      <header>
        <div><span className="commerce-eyebrow">CONFIRM ACTION</span><h2 id="order-cancellation-title">{title}</h2></div>
        <button type="button" aria-label="Close dialog" disabled={loading} onClick={onClose}>×</button>
      </header>
      <p>{description}</p>
      <form onSubmit={submit}>
        <label htmlFor="order-cancellation-reason">Reason <span>Required</span></label>
        <textarea
          id="order-cancellation-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          minLength={5}
          maxLength={1000}
          rows={4}
          required
          autoFocus
          placeholder="Enter at least 5 characters"
        />
        {confirmationText && <label className="order-cancellation-attestation">
          <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
          <span>{confirmationText}</span>
        </label>}
        {error && <p className="commerce-error" role="alert">{error}</p>}
        <footer>
          <button type="button" className="commerce-action secondary" disabled={loading} onClick={onClose}>Keep order</button>
          <button type="submit" className="commerce-action order-cancellation-confirm" disabled={loading || reason.trim().length < 5 || (Boolean(confirmationText) && !confirmed)}>
            {loading ? "Processing…" : confirmLabel}
          </button>
        </footer>
      </form>
    </section>
  </div>;
}

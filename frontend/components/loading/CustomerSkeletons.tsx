"use client";

import type { ReactNode } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";

export function SkeletonCardGrid({
  count = 4,
  columns = 4,
  compact = false
}: {
  count?: number;
  columns?: 2 | 3 | 4;
  compact?: boolean;
}) {
  return (
    <div
      className={`bw-skel-grid bw-skel-grid--cols-${columns}`}
      role="status"
      aria-label="Loading content"
    >
      {Array.from({ length: count }).map((_, index) => (
        <div className={`bw-skel-card${compact ? " bw-skel-card--compact" : ""}`} key={index} aria-hidden="true">
          <div className="bw-skel-thumb bw-shimmer" />
          <div className="bw-skel-body">
            <div className="bw-skel-line bw-skel-line--title bw-shimmer" />
            <div className="bw-skel-line bw-skel-line--mid bw-shimmer" />
            {!compact && <div className="bw-skel-line bw-skel-line--short bw-shimmer" />}
          </div>
        </div>
      ))}
    </div>
  );
}

export function SkeletonPillRow({ count = 8 }: { count?: number }) {
  return (
    <div className="bw-skel-pill-row" role="status" aria-label="Loading categories">
      {Array.from({ length: count }).map((_, index) => (
        <div className="bw-skel-pill bw-shimmer" key={index} aria-hidden="true" />
      ))}
    </div>
  );
}

export function SkeletonOrderList({ count = 3 }: { count?: number }) {
  return (
    <div className="bw-skel-order-list" role="status" aria-label="Loading orders">
      {Array.from({ length: count }).map((_, index) => (
        <div className="bw-skel-order-card" key={index} aria-hidden="true">
          <div className="bw-skel-order-top">
            <div className="bw-skel-avatar bw-shimmer" />
            <div className="bw-skel-order-meta">
              <div className="bw-skel-line bw-skel-line--mid bw-shimmer" />
              <div className="bw-skel-line bw-skel-line--short bw-shimmer" />
            </div>
            <div className="bw-skel-badge bw-shimmer" />
          </div>
          <div className="bw-skel-line bw-shimmer" />
          <div className="bw-skel-order-actions">
            <div className="bw-skel-btn bw-shimmer" />
            <div className="bw-skel-btn bw-shimmer" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SkeletonTwoColumnLayout() {
  return (
    <div className="bw-skel-two-col" role="status" aria-label="Loading page details">
      <div className="bw-skel-col-main">
        <div className="bw-skel-panel">
          <div className="bw-skel-line bw-skel-line--short bw-shimmer" />
          <div className="bw-skel-line bw-skel-line--title bw-shimmer" />
          <div className="bw-skel-line bw-shimmer" />
          <div className="bw-skel-line bw-skel-line--mid bw-shimmer" />
        </div>
        <div className="bw-skel-panel">
          <div className="bw-skel-line bw-skel-line--short bw-shimmer" />
          <div className="bw-skel-line bw-skel-line--title bw-shimmer" />
          <div className="bw-skel-line bw-shimmer" />
        </div>
      </div>
      <div className="bw-skel-panel">
        <div className="bw-skel-line bw-skel-line--short bw-shimmer" />
        <div className="bw-skel-line bw-skel-line--title bw-shimmer" />
        <div className="bw-skel-line bw-shimmer" />
        <div className="bw-skel-line bw-skel-line--mid bw-shimmer" />
        <div className="bw-skel-btn bw-skel-btn--wide bw-shimmer" />
      </div>
    </div>
  );
}

export function CustomerStateBanner({
  variant = "error",
  title,
  message,
  onRetry,
  retryLabel = "Try again",
  action
}: {
  variant?: "error" | "empty";
  title: string;
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  action?: ReactNode;
}) {
  return (
    <div
      className={`bw-state-card bw-state-card--${variant}`}
      role={variant === "error" ? "alert" : "status"}
    >
      <div className="bw-state-card__body">
        {variant === "error" && (
          <span className="bw-state-card__icon" aria-hidden="true">
            <AlertCircle size={19} />
          </span>
        )}
        <div>
          <strong>{title}</strong>
          <p>{message}</p>
        </div>
      </div>
      {(onRetry || action) && (
        <div className="bw-state-card__actions">
          {onRetry && (
            <button type="button" className="commerce-action secondary bw-state-retry-btn" onClick={onRetry}>
              <RefreshCw size={14} aria-hidden="true" />
              <span>{retryLabel}</span>
            </button>
          )}
          {action}
        </div>
      )}
    </div>
  );
}

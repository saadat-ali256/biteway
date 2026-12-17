"use client";

import { useEffect, useState, type FormEvent } from "react";
import { getOrderReview, submitOrderReview, type CustomerReview } from "@/services/marketplaceService";
import "./order-review-prompt.css";

type Props = {
  orderId: string;
  orderStatus: string;
};

export function OrderReviewPrompt({ orderId, orderStatus }: Props) {
  const [review, setReview] = useState<CustomerReview | null>(null);
  const [reviewLoaded, setReviewLoaded] = useState(false);
  const [reviewLoadError, setReviewLoadError] = useState("");
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [reviewMessage, setReviewMessage] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dismissedOrderId, setDismissedOrderId] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const completed = orderStatus === "DELIVERED" || orderStatus === "COMPLETED";

  useEffect(() => {
    if (!completed) {
      setReview(null);
      setReviewLoaded(false);
      setReviewLoadError("");
      return;
    }

    const controller = new AbortController();
    setReview(null);
    setReviewLoaded(false);
    setReviewLoadError("");
    getOrderReview(orderId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setReview(result);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setReviewLoadError(error instanceof Error ? error.message : "Unable to check your review.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setReviewLoaded(true);
      });

    return () => controller.abort();
  }, [completed, orderId, reloadCount]);

  useEffect(() => {
    if (completed && reviewLoaded && !review && !reviewLoadError && dismissedOrderId !== orderId) {
      setDialogOpen(true);
    } else if (!completed || review) {
      setDialogOpen(false);
    }
  }, [completed, dismissedOrderId, orderId, review, reviewLoadError, reviewLoaded]);

  useEffect(() => {
    if (!dialogOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !reviewBusy) closeDialog();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dialogOpen, reviewBusy]);

  function closeDialog() {
    setDialogOpen(false);
    setDismissedOrderId(orderId);
  }

  async function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setReviewBusy(true);
    setReviewError("");
    setReviewMessage("");
    try {
      const saved = await submitOrderReview(orderId, reviewRating, reviewComment.trim());
      setReview(saved);
      setReviewMessage("Thank you for your review!");
      setReviewComment("");
      setReviewRating(5);
      setDialogOpen(false);
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : "Unable to submit review.");
    } finally {
      setReviewBusy(false);
    }
  }

  if (!completed) return null;

  return <>
    <section className="order-review-prompt-panel" aria-labelledby={`order-review-title-${orderId}`}>
      <h2 id={`order-review-title-${orderId}`}>Order review</h2>
      {!reviewLoaded && <p role="status">Checking review status…</p>}
      {reviewLoadError && <div>
        <p className="order-review-error" role="alert">{reviewLoadError}</p>
        <button type="button" className="commerce-action secondary" onClick={() => setReloadCount((current) => current + 1)}>
          Try again
        </button>
      </div>}
      {review && <>
        <p><strong>{"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)} ({review.rating}/5)</strong></p>
        {review.comment && <p>{review.comment}</p>}
        {review.restaurantReply && <p className="customer-order-muted"><strong>Restaurant reply:</strong> {review.restaurantReply}</p>}
        {reviewMessage && <p className="commerce-success" role="status">{reviewMessage}</p>}
      </>}
      {reviewLoaded && !review && !reviewLoadError && <>
        <p>How was your order? Share a rating and optional comment with the restaurant.</p>
        <button type="button" className="commerce-action" onClick={() => setDialogOpen(true)}>
          Rate this order
        </button>
      </>}
    </section>

    {dialogOpen && !review && <div
      className="order-review-prompt-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !reviewBusy) closeDialog();
      }}
    >
      <section className="order-review-prompt-dialog" role="dialog" aria-modal="true" aria-labelledby={`order-review-dialog-title-${orderId}`}>
        <header>
          <div><span className="commerce-eyebrow">YOUR FEEDBACK</span><h2 id={`order-review-dialog-title-${orderId}`}>How was your order?</h2></div>
          <button type="button" aria-label="Close review prompt" disabled={reviewBusy} onClick={closeDialog}>×</button>
        </header>
        <p>Your rating helps other customers and the restaurant.</p>
        <form onSubmit={(event) => void submitReview(event)}>
          <label htmlFor={`order-review-rating-${orderId}`}>Rating</label>
          <select
            id={`order-review-rating-${orderId}`}
            value={reviewRating}
            onChange={(event) => setReviewRating(Number(event.target.value))}
            disabled={reviewBusy}
            autoFocus
          >
            <option value={5}>5 — Excellent</option>
            <option value={4}>4 — Good</option>
            <option value={3}>3 — Okay</option>
            <option value={2}>2 — Poor</option>
            <option value={1}>1 — Very poor</option>
          </select>
          <label htmlFor={`order-review-comment-${orderId}`}>Comment (optional)</label>
          <textarea
            id={`order-review-comment-${orderId}`}
            rows={3}
            maxLength={1000}
            value={reviewComment}
            onChange={(event) => setReviewComment(event.target.value)}
            disabled={reviewBusy}
          />
          {reviewError && <p className="order-review-error" role="alert">{reviewError}</p>}
          <footer>
            <button type="submit" className="commerce-action" disabled={reviewBusy}>
              {reviewBusy ? "Submitting…" : "Submit review"}
            </button>
          </footer>
        </form>
      </section>
    </div>}
  </>;
}

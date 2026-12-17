"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { Star } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import type { CustomerReview, RestaurantReviewsResult } from "@/services/marketplaceService";
import "./reviews.css";

type Props = {
  title: string;
  placeholder: string;
  reviewsData: RestaurantReviewsResult | null;
  loading?: boolean;
  loadError?: string;
  compact?: boolean;
  canSubmit?: boolean;
  canSubmitReason?: string;
  eligibilityLoading?: boolean;
  onSubmitReview: (rating: number, comment: string) => Promise<CustomerReview>;
  onReviewAdded: (created: CustomerReview) => void;
};

export function ReviewSection({
  title,
  placeholder,
  reviewsData,
  loading = false,
  loadError = "",
  compact = false,
  canSubmit = true,
  canSubmitReason = "Only customers with a completed order can review this restaurant.",
  eligibilityLoading = false,
  onSubmitReview,
  onReviewAdded
}: Props) {
  const { user } = useAuth();
  const [rating, setRating] = useState(5);
  const [hoverRating, setHoverRating] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitSuccess, setSubmitSuccess] = useState("");

  const activeStars = hoverRating ?? rating;
  const reviews = reviewsData?.reviews ?? [];
  const reviewCount = reviewsData?.reviewCount ?? 0;
  const averageRating = reviewsData?.averageRating ?? null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError("");
    setSubmitSuccess("");
    setSubmitting(true);
    try {
      const created = await onSubmitReview(rating, comment.trim());
      onReviewAdded(created);
      setComment("");
      setRating(5);
      setSubmitSuccess("Thank you! Your review has been posted.");
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Unable to submit your review.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className={`bw-reviews-section${compact ? " bw-reviews-section--compact" : ""}`} aria-label={title}>
      <div className="bw-reviews-header">
        {compact ? <h3>{title}</h3> : <h2>{title}</h2>}
        <span className="bw-reviews-summary">
          <Star size={14} fill="currentColor" aria-hidden="true" />
          {averageRating !== null
            ? `${averageRating.toFixed(1)} · ${reviewCount} ${reviewCount === 1 ? "review" : "reviews"}`
            : "No reviews yet"}
        </span>
      </div>

      {loading && <p className="bw-review-empty" role="status">Loading reviews…</p>}
      {loadError && <p className="bw-review-feedback error" role="alert">{loadError}</p>}

      {!loading && !loadError && reviews.length === 0 && (
        <p className="bw-review-empty">No reviews yet. Be the first to share your experience!</p>
      )}

      {!loading && reviews.length > 0 && (
        <div className="bw-reviews-list">
          {reviews.slice(0, compact ? 4 : 10).map((rev) => (
            <article key={rev.id} className="bw-review-card">
              <div className="bw-review-card-top">
                <strong>{rev.customerName || "Customer"}</strong>
                <span className="bw-review-stars-display" aria-label={`${rev.rating} out of 5 stars`}>
                  {[1, 2, 3, 4, 5].map((star) => (
                    <Star
                      key={star}
                      size={14}
                      fill={star <= rev.rating ? "currentColor" : "none"}
                      aria-hidden="true"
                    />
                  ))}
                </span>
              </div>
              {rev.comment && <p className="bw-review-comment">{rev.comment}</p>}
              {rev.restaurantReply && (
                <small className="bw-review-reply">Restaurant reply: {rev.restaurantReply}</small>
              )}
            </article>
          ))}
        </div>
      )}

      <form className="bw-review-form" onSubmit={handleSubmit}>
        <p className="bw-review-form-title">Write a review</p>
        {eligibilityLoading ? (
          <p className="bw-review-auth-note" role="status">Checking whether you can review this restaurant…</p>
        ) : !canSubmit ? (
          <p className="bw-review-auth-note">{canSubmitReason}</p>
        ) : !user ? (
          <p className="bw-review-auth-note">
            Please <Link href="/login">sign in</Link> to rate and leave a message.
          </p>
        ) : (
          <>
            <div className="bw-review-star-picker" role="group" aria-label="Select star rating">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  className={`bw-review-star-btn${star <= activeStars ? " active" : ""}`}
                  aria-label={`Rate ${star} out of 5 stars`}
                  aria-pressed={rating === star}
                  onMouseEnter={() => setHoverRating(star)}
                  onMouseLeave={() => setHoverRating(null)}
                  onClick={() => setRating(star)}
                >
                  <Star size={18} fill={star <= activeStars ? "currentColor" : "none"} aria-hidden="true" />
                </button>
              ))}
              <span className="bw-review-star-label">{rating} / 5</span>
            </div>
            <textarea
              className="bw-review-textarea"
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              maxLength={1000}
              placeholder={placeholder}
              aria-label="Review message"
            />
            {submitError && <p className="bw-review-feedback error" role="alert">{submitError}</p>}
            {submitSuccess && <p className="bw-review-feedback success" role="status">{submitSuccess}</p>}
            <div className="bw-review-form-footer">
              <button className="bw-review-submit" type="submit" disabled={submitting}>
                {submitting ? "Posting…" : "Post review"}
              </button>
            </div>
          </>
        )}
      </form>
    </section>
  );
}

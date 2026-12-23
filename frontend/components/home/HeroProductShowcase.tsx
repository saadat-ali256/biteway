"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, Sparkles, Star } from "lucide-react";
import { apiAssetUrl } from "@/services/apiClient";
import type { HeroShowcaseSlide } from "@/services/siteSettingsService";

interface HeroProductShowcaseProps {
  slides: HeroShowcaseSlide[];
  autoPlay: boolean;
  intervalMs: number;
  fallbackImageUrl: string;
  fallbackImageAlt: string;
  styles: Record<string, string>;
}

function price(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function HeroProductShowcase({
  slides,
  autoPlay,
  intervalMs,
  fallbackImageUrl,
  fallbackImageAlt,
  styles
}: HeroProductShowcaseProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const [fallbackFailed, setFallbackFailed] = useState(false);

  const safeIndex = slides.length > 0 ? activeIndex % slides.length : 0;
  const activeSlide = slides[safeIndex] ?? null;

  useEffect(() => {
    if (!autoPlay || paused || slides.length <= 1) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, Math.max(2000, intervalMs));
    return () => window.clearInterval(timer);
  }, [autoPlay, paused, intervalMs, slides.length]);

  const activeImgSrc = activeSlide?.imageUrl && !failedImages.has(activeSlide.id)
    ? apiAssetUrl(activeSlide.imageUrl)
    : !fallbackFailed
      ? fallbackImageUrl
      : "/images/biteway-carousel-burger.svg";

  const activeImgAlt = activeSlide
    ? `${activeSlide.title} from ${activeSlide.restaurantName}`
    : fallbackImageAlt;

  const ratingLabel = activeSlide?.averageRating != null
    ? activeSlide.averageRating.toFixed(1)
    : null;

  return (
    <div
      className={styles.heroVisual}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      {/* BiteWay Teal editorial doodle accents inspired by hand-drawn bursts & speech bubbles */}
      <svg className={styles.heroDoodles} viewBox="0 0 520 460" fill="none" aria-hidden="true">
        <g stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" opacity="0.58">
          <path d="M352 46 L362 20 M372 52 L392 32 M334 58 L322 32" />
          <path d="M446 210 L476 200 M448 232 L482 238 M438 252 L466 274" />
          <path d="M46 248 Q64 232 58 212 Q52 192 72 182" />
          <path d="M412 316 Q428 334 404 344 Q388 352 406 370" />
          <path d="M126 352 L106 374 M142 366 L128 394" />
        </g>
        <g fill="currentColor" opacity="0.48">
          <path d="M84 114 L88 126 L100 130 L88 134 L84 146 L80 134 L68 130 L80 126 Z" />
          <path d="M438 118 L442 128 L452 132 L442 136 L438 146 L434 136 L424 132 L434 128 Z" />
          <circle cx="96" cy="312" r="4" />
          <circle cx="430" cy="84" r="3.5" />
        </g>
      </svg>

      {/* Floating editorial rating speech bubble (primary) */}
      {activeSlide && ratingLabel && (
        <div
          key={`rating-${activeSlide.id}`}
          className={`${styles.heroSpeechBubble} ${styles.heroSpeechRating}`}
          aria-label={`Rated ${ratingLabel} out of 5 stars`}
        >
          <span className={styles.heroSpeechValue}>{ratingLabel}</span>
          <Star size={16} className={styles.heroSpeechStar} fill="#f59e0b" color="#f59e0b" aria-hidden="true" />
          {typeof activeSlide.reviewCount === "number" && activeSlide.reviewCount > 0 && (
            <small className={styles.heroSpeechCount}>({activeSlide.reviewCount})</small>
          )}
        </div>
      )}

      {/* Secondary floating speech bubble (badge / discount / pick) */}
      {activeSlide && (activeSlide.badgeText || activeSlide.discountPercent > 0) && (
        <div
          key={`badge-${activeSlide.id}`}
          className={`${styles.heroSpeechBubble} ${styles.heroSpeechBadge}`}
        >
          <Sparkles size={13} aria-hidden="true" />
          <span>{activeSlide.badgeText || `${activeSlide.discountPercent}% OFF`}</span>
        </div>
      )}

      {/* Animated circular spotlight stage for one-by-one dish photography */}
      <div className={styles.heroSpotlightStage}>
        <div className={styles.heroStageRing} aria-hidden="true" />
        {activeSlide ? (
          <Link
            key={activeSlide.id}
            href={activeSlide.href}
            className={styles.heroAnimatedSlide}
            aria-label={`Order ${activeSlide.title} from ${activeSlide.restaurantName}`}
          >
            <img
              className={styles.heroImage}
              src={activeImgSrc}
              alt={activeImgAlt}
              fetchPriority="high"
              onError={() => {
                if (activeSlide.imageUrl && !failedImages.has(activeSlide.id)) {
                  setFailedImages((prev) => new Set(prev).add(activeSlide.id));
                } else {
                  setFallbackFailed(true);
                }
              }}
            />
          </Link>
        ) : (
          <div className={styles.heroAnimatedSlide}>
            <img
              className={styles.heroImage}
              src={activeImgSrc}
              alt={activeImgAlt}
              fetchPriority="high"
              onError={() => setFallbackFailed(true)}
            />
          </div>
        )}
      </div>

      {/* Bottom dish summary + sequential switcher */}
      {activeSlide && (
        <div key={`card-${activeSlide.id}`} className={styles.heroShowcaseDeck}>
          <Link
            className={styles.heroDishCard}
            href={activeSlide.href}
            aria-label={`Explore ${activeSlide.title} from ${activeSlide.restaurantName}`}
          >
            <span className={styles.heroDishMeta}>
              <small>From {activeSlide.restaurantName}</small>
              <strong>{activeSlide.title}</strong>
              {activeSlide.subtitle && (
                <span className={styles.heroDishSubtitle}>{activeSlide.subtitle}</span>
              )}
            </span>
            <span className={styles.heroDishPriceWrap}>
              {activeSlide.discountPercent > 0 && activeSlide.originalPriceCents > activeSlide.priceCents && (
                <s>{price(activeSlide.originalPriceCents)}</s>
              )}
              <b>{price(activeSlide.priceCents)}</b>
              <span className={styles.heroDishCta}>Order →</span>
            </span>
          </Link>

          {slides.length > 1 && (
            <div className={styles.heroSlideControls} aria-label="Featured dish carousel controls">
              <button
                type="button"
                className={styles.heroSlideArrow}
                onClick={() => setActiveIndex((prev) => (prev - 1 + slides.length) % slides.length)}
                aria-label="Previous featured dish"
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <div className={styles.heroSlideDots} role="tablist" aria-label="Featured hero dishes">
                {slides.map((slide, idx) => (
                  <button
                    key={slide.id}
                    type="button"
                    role="tab"
                    aria-selected={idx === safeIndex}
                    aria-label={`Show ${slide.title}`}
                    className={`${styles.heroSlideDot}${idx === safeIndex ? ` ${styles.heroSlideDotActive}` : ""}`}
                    onClick={() => setActiveIndex(idx)}
                  />
                ))}
              </div>
              <button
                type="button"
                className={styles.heroSlideArrow}
                onClick={() => setPaused((p) => !p)}
                aria-label={paused ? "Resume automatic slide rotation" : "Pause automatic slide rotation"}
                title={paused ? "Play" : "Pause"}
              >
                {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className={styles.heroSlideArrow}
                onClick={() => setActiveIndex((prev) => (prev + 1) % slides.length)}
                aria-label="Next featured dish"
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

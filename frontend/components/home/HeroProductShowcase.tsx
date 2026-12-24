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
  deliveryUnavailableMessage?: string;
  onChangeLocation?: () => void;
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
  deliveryUnavailableMessage = "",
  onChangeLocation,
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
      {/* Hand-drawn chalk-style sparkles, swirl loop, burst lines & board accent strokes */}
      <svg className={styles.heroDoodles} viewBox="0 0 520 460" fill="none" aria-hidden="true">
        <g stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" opacity="0.8">
          {/* Top-center burst lines */}
          <path d="M276 48 L280 22 M296 54 L310 30 M256 54 L244 28" />
          {/* Right burst lines */}
          <path d="M440 218 L470 208 M442 238 L476 244 M432 258 L460 278" />
          {/* Left swirl & burst */}
          <path d="M44 242 C60 224 64 202 50 194 C38 186 30 204 44 214 C56 222 72 212 78 196" />
          <path d="M74 278 L46 286 M80 296 L56 312 M68 262 L44 256" />
          {/* Bottom board chalk underline accents matching reference */}
          <path d="M72 346 L236 376" opacity="0.85" />
          <path d="M444 328 L466 316" opacity="0.72" />
        </g>
        {/* 4-point chalk stars */}
        <g fill="currentColor" opacity="0.78">
          <path d="M92 152 L96 162 L106 166 L96 170 L92 180 L88 170 L78 166 L88 162 Z" />
          <path d="M428 166 L432 178 L444 182 L432 186 L428 198 L424 186 L412 182 L424 178 Z" />
          <circle cx="116" cy="242" r="3" opacity="0.6" />
          <circle cx="404" cy="96" r="3" opacity="0.6" />
        </g>
      </svg>

      {/* Rising translucent hot aroma steam plumes above the dish */}
      <div className={styles.heroSteamWrap} aria-hidden="true">
        <svg className={styles.heroSteamSvg} viewBox="0 0 220 150" fill="none">
          <defs>
            <linearGradient id="bwSteamGrad" x1="0" y1="150" x2="0" y2="0" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
              <stop offset="35%" stopColor="#ffffff" stopOpacity="0.32" />
              <stop offset="75%" stopColor="#e6fffa" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            className={styles.heroSteamWispOne}
            d="M95 144 C78 112 118 92 102 60 C86 30 62 24 72 8 C80 -4 106 10 98 28"
            stroke="url(#bwSteamGrad)"
            strokeWidth="12"
            strokeLinecap="round"
          />
          <path
            className={styles.heroSteamWispTwo}
            d="M128 144 C146 110 108 88 128 54 C146 24 170 28 164 12 C158 -2 132 12 140 28"
            stroke="url(#bwSteamGrad)"
            strokeWidth="10"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Floating chalk-outlined rating speech bubble (left) */}
      {activeSlide && ratingLabel && (
        <div
          key={`rating-${activeSlide.id}`}
          className={`${styles.heroSpeechBubble} ${styles.heroSpeechRating}`}
          aria-label={`Rated ${ratingLabel} out of 5 stars`}
        >
          <span className={styles.heroSpeechValue}>{ratingLabel}</span>
          <Star size={17} className={styles.heroSpeechStar} fill="#fbbf24" color="#fbbf24" aria-hidden="true" />
          {typeof activeSlide.reviewCount === "number" && activeSlide.reviewCount > 0 && (
            <small className={styles.heroSpeechCount}>({activeSlide.reviewCount})</small>
          )}
        </div>
      )}

      {/* Secondary floating chalk speech bubble (right: curated badge / discount / rating highlight) */}
      {activeSlide && (activeSlide.badgeText || activeSlide.discountPercent > 0 || ratingLabel) && (
        <div
          key={`badge-${activeSlide.id}`}
          className={`${styles.heroSpeechBubble} ${styles.heroSpeechBadge}`}
        >
          {activeSlide.badgeText || activeSlide.discountPercent > 0 ? (
            <>
              <Sparkles size={13} color="#fbbf24" aria-hidden="true" />
              <span>{activeSlide.badgeText || `${activeSlide.discountPercent}% OFF`}</span>
            </>
          ) : (
            <>
              <span className={styles.heroSpeechValue}>{ratingLabel}</span>
              <Star size={16} className={styles.heroSpeechStar} fill="#fbbf24" color="#fbbf24" aria-hidden="true" />
            </>
          )}
        </div>
      )}

      {/* Organic wooden-platter spotlight stage for sequential one-by-one dish showcase */}
      <div className={styles.heroSpotlightStage}>
        {activeSlide && !deliveryUnavailableMessage ? (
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

        {/* Warm dark-walnut wooden serving board pedestal under the product */}
        <svg className={styles.heroServingBoard} viewBox="0 0 380 86" fill="none" aria-hidden="true">
          <ellipse cx="190" cy="60" rx="172" ry="18" fill="rgb(4 47 46 / 45%)" />
          <path d="M24 38 L292 20 C316 18 338 22 354 30 C366 36 364 46 346 49 L92 67 C68 69 40 62 24 52 C14 46 14 40 24 38 Z" fill="#3a2214" />
          <path d="M24 38 L292 20 C316 18 338 22 354 30 L354 38 C364 43 361 52 344 55 L92 73 C68 75 40 68 24 58 C16 52 16 44 24 38 Z" fill="#26150b" />
          <path d="M32 39 L290 22 C312 20 332 23 346 30 L94 60 C72 62 46 56 32 47 Z" fill="#4f301d" />
          <ellipse cx="188" cy="40" rx="112" ry="11" fill="rgb(15 23 42 / 24%)" />
        </svg>
      </div>

      {/* Bottom dish summary + sequential switcher */}
      {activeSlide && (
        <div key={`card-${activeSlide.id}`} className={styles.heroShowcaseDeck}>
          {deliveryUnavailableMessage ? (
            <div className={styles.heroDishCard} role="status">
              <span className={styles.heroDishMeta}>
                <small>From {activeSlide.restaurantName}</small>
                <strong>{activeSlide.title}</strong>
                <span className={styles.heroDishSubtitle}>{deliveryUnavailableMessage}</span>
              </span>
              <span className={styles.heroDishPriceWrap}>
                <b>{price(activeSlide.priceCents)}</b>
                {onChangeLocation ? (
                  <button type="button" className="bw-loc-btn-secondary" onClick={onChangeLocation}>
                    Change Location
                  </button>
                ) : (
                  <span className={styles.heroDishCta}>Out of radius</span>
                )}
              </span>
            </div>
          ) : (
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
          )}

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
      {!activeSlide && deliveryUnavailableMessage && (
        <div className={styles.heroShowcaseDeck}>
          <div className={styles.heroDishCard} role="status">
            <span className={styles.heroDishMeta}>
              <small>DELIVERY UNAVAILABLE</small>
              <strong>No nearby featured products</strong>
              <span className={styles.heroDishSubtitle}>{deliveryUnavailableMessage}</span>
            </span>
            {onChangeLocation && (
              <span className={styles.heroDishPriceWrap}>
                <button type="button" className="bw-loc-btn-secondary" onClick={onChangeLocation}>
                  Change Location
                </button>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

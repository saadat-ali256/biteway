"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import { apiAssetUrl, ApiError } from "@/services/apiClient";
import {
  getAdminHeroShowcase,
  saveAdminHeroShowcase,
  searchAdminHeroShowcaseCatalog,
  uploadHeroShowcaseImage,
  type HeroShowcaseCatalogItem,
  type HeroShowcaseSettings,
  type HeroShowcaseSlide
} from "@/services/siteSettingsService";
import "./hero-showcase-admin.css";

const MAX_SHOWCASE_ITEMS = 10;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function price(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function fileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Unable to read the selected image."));
        return;
      }
      resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Unable to read the selected image."));
    reader.readAsDataURL(file);
  });
}

export function AdminHeroShowcaseManager({
  onUnauthorized
}: {
  onUnauthorized: () => void;
}) {
  const [settings, setSettings] = useState<HeroShowcaseSettings>({
    enabled: true,
    autoPlay: true,
    intervalMs: 4200,
    items: []
  });
  const [catalog, setCatalog] = useState<HeroShowcaseCatalogItem[]>([]);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [loadingShowcase, setLoadingShowcase] = useState(true);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingSlideId, setUploadingSlideId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  function handleError(err: unknown, fallback: string) {
    if (err instanceof ApiError && err.status === 401) {
      onUnauthorized();
      return;
    }
    setError(err instanceof Error ? err.message : fallback);
  }

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      getAdminHeroShowcase(controller.signal),
      searchAdminHeroShowcaseCatalog("", controller.signal)
    ])
      .then(([loadedShowcase, loadedCatalog]) => {
        setSettings(loadedShowcase);
        setCatalog(loadedCatalog);
      })
      .catch((err) => {
        if (!(err instanceof Error && err.name === "AbortError")) {
          handleError(err, "Unable to load hero showcase manager.");
        }
      })
      .finally(() => {
        setLoadingShowcase(false);
        setLoadingCatalog(false);
      });
    return () => controller.abort();
  }, []);

  async function runCatalogSearch(query: string) {
    setLoadingCatalog(true);
    setError("");
    try {
      setCatalog(await searchAdminHeroShowcaseCatalog(query));
    } catch (err) {
      handleError(err, "Unable to search restaurant catalog.");
    } finally {
      setLoadingCatalog(false);
    }
  }

  function addCatalogItem(entry: HeroShowcaseCatalogItem) {
    setError("");
    setSuccess("");
    if (settings.items.length >= MAX_SHOWCASE_ITEMS) {
      setError(`You can feature at most ${MAX_SHOWCASE_ITEMS} products in the hero showcase.`);
      return;
    }
    if (settings.items.some((s) => s.menuItemId === entry.menuItemId)) {
      setError(`${entry.name} is already in the hero showcase.`);
      return;
    }
    const newSlide: HeroShowcaseSlide = {
      id: `hero-${entry.menuItemId}-${Date.now()}`,
      menuItemId: entry.menuItemId,
      restaurantId: entry.restaurantId,
      restaurantName: entry.restaurantName,
      itemName: entry.name,
      title: entry.name,
      subtitle: entry.description,
      badgeText: entry.discountPercent > 0 ? `${entry.discountPercent}% OFF` : null,
      customTitle: null,
      customSubtitle: null,
      imageUrl: entry.imageUrl,
      customImageUrl: null,
      menuImageUrl: entry.imageUrl,
      priceCents: entry.priceCents,
      originalPriceCents: entry.originalPriceCents,
      discountPercent: entry.discountPercent,
      averageRating: entry.averageRating,
      reviewCount: entry.reviewCount,
      ratingOverride: null,
      reviewCountOverride: null,
      verifiedAverageRating: entry.averageRating,
      verifiedReviewCount: entry.reviewCount,
      isAvailable: true,
      isActive: true,
      displayOrder: settings.items.length,
      href: `/restaurants/${encodeURIComponent(entry.restaurantId)}?item=${encodeURIComponent(entry.menuItemId)}`
    };
    setSettings((curr) => ({ ...curr, items: [...curr.items, newSlide] }));
  }

  function moveSlide(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= settings.items.length) return;
    setSettings((curr) => {
      const next = [...curr.items];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...curr, items: next.map((s, idx) => ({ ...s, displayOrder: idx })) };
    });
  }

  function updateSlide(id: string, patch: Partial<HeroShowcaseSlide>) {
    setSettings((curr) => ({
      ...curr,
      items: curr.items.map((slide) => (slide.id === id ? { ...slide, ...patch } : slide))
    }));
  }

  function removeSlide(id: string) {
    setSettings((curr) => ({
      ...curr,
      items: curr.items.filter((slide) => slide.id !== id).map((s, idx) => ({ ...s, displayOrder: idx }))
    }));
  }

  async function handleCustomImageUpload(slideId: string, event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!selected) return;
    setError("");
    setSuccess("");
    if (!ALLOWED_IMAGE_TYPES.has(selected.type)) {
      setError("Choose a JPEG, PNG, or WebP dish photo.");
      return;
    }
    if (selected.size < 1 || selected.size > MAX_IMAGE_BYTES) {
      setError("Hero dish photos must be smaller than 10 MB.");
      return;
    }
    setUploadingSlideId(slideId);
    try {
      const uploadedUrl = await uploadHeroShowcaseImage({
        fileName: selected.name,
        mimeType: selected.type,
        base64: await fileAsBase64(selected)
      });
      updateSlide(slideId, { customImageUrl: uploadedUrl, imageUrl: uploadedUrl });
      setSuccess("Custom dish image uploaded. Click Save Hero Showcase to publish.");
    } catch (err) {
      handleError(err, "Unable to upload hero dish image.");
    } finally {
      setUploadingSlideId(null);
    }
  }

  async function handleSave() {
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const saved = await saveAdminHeroShowcase({
        enabled: settings.enabled,
        autoPlay: settings.autoPlay,
        intervalMs: Math.max(2000, Math.min(15000, Math.round(settings.intervalMs))),
        items: settings.items.map((item) => ({
          id: item.id,
          menuItemId: item.menuItemId,
          customTitle: item.customTitle?.trim() || null,
          customSubtitle: item.customSubtitle?.trim() || null,
          badgeText: item.badgeText?.trim() || null,
          ratingOverride: item.ratingOverride ?? null,
          reviewCountOverride: item.reviewCountOverride ?? null,
          customImageUrl: item.customImageUrl ?? null,
          isActive: item.isActive
        }))
      });
      setSettings(saved);
      setSuccess(`Saved Hero Showcase with ${saved.items.length} product(s).`);
    } catch (err) {
      handleError(err, "Unable to save hero showcase settings.");
    } finally {
      setSaving(false);
    }
  }

  const selectedIds = new Set(settings.items.map((i) => i.menuItemId));

  return (
    <section className="admin-homepage-content-form" aria-labelledby="admin-hero-showcase-title">
      <div className="admin-homepage-content-heading">
        <div>
          <span className="admin-eyebrow">ANIMATED HERO PRODUCTS</span>
          <h2 id="admin-hero-showcase-title">Hero Showcase Products &amp; Ratings</h2>
          <p>
            Select real menu products to animate one by one in the homepage hero spotlight. Customize display titles, highlight badges, ratings, or dish photos while keeping live pricing accurate.
          </p>
        </div>
        <button
          type="button"
          className="admin-primary-button"
          disabled={loadingShowcase || saving || uploadingSlideId !== null}
          onClick={() => void handleSave()}
        >
          {saving ? "Saving…" : "Save Hero Showcase"}
        </button>
      </div>

      {error && <p className="admin-error-message" role="alert">{error}</p>}
      {success && <p className="admin-success-message" role="status">{success}</p>}

      <div className="bw-hero-admin-controls">
        <label className="admin-homepage-toggle">
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => setSettings((curr) => ({ ...curr, enabled: e.target.checked }))}
          />
          <span>Show animated product showcase in Hero</span>
        </label>
        <label className="admin-homepage-toggle">
          <input
            type="checkbox"
            checked={settings.autoPlay}
            onChange={(e) => setSettings((curr) => ({ ...curr, autoPlay: e.target.checked }))}
          />
          <span>Auto-rotate dishes one by one</span>
        </label>
        <label className="bw-hero-admin-interval">
          <span>Slide duration (sec)</span>
          <input
            type="number"
            min={2}
            max={15}
            step={0.5}
            value={Number((settings.intervalMs / 1000).toFixed(1))}
            onChange={(e) => {
              const sec = Number(e.target.value);
              if (Number.isFinite(sec)) {
                setSettings((curr) => ({ ...curr, intervalMs: Math.round(sec * 1000) }));
              }
            }}
          />
        </label>
        <span className="admin-carousel-count">{settings.items.length}/{MAX_SHOWCASE_ITEMS} selected</span>
      </div>

      <div className="bw-hero-admin-picker">
        <div className="bw-hero-admin-search-row">
          <input
            type="search"
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void runCatalogSearch(catalogSearch);
              }
            }}
            placeholder="Search products by dish name, restaurant, or category…"
            aria-label="Search menu products for hero showcase"
          />
          <button
            type="button"
            className="admin-homepage-edit"
            disabled={loadingCatalog}
            onClick={() => void runCatalogSearch(catalogSearch)}
          >
            {loadingCatalog ? "Searching…" : "Search catalog"}
          </button>
        </div>

        {loadingCatalog ? (
          <p className="admin-carousel-empty">Loading approved restaurant dishes…</p>
        ) : catalog.length === 0 ? (
          <p className="admin-carousel-empty">No matching live dishes found across approved restaurants.</p>
        ) : (
          <div className="bw-hero-admin-catalog-grid">
            {catalog.map((item) => {
              const alreadyAdded = selectedIds.has(item.menuItemId);
              return (
                <article key={item.menuItemId} className="bw-hero-admin-catalog-card">
                  {item.imageUrl
                    ? <img src={apiAssetUrl(item.imageUrl)} alt={item.name} />
                    : <span className="bw-hero-admin-thumb-fallback" aria-hidden="true">🍽️</span>}
                  <div className="bw-hero-admin-catalog-meta">
                    <strong>{item.name}</strong>
                    <small>{item.restaurantName}</small>
                    <small>
                      {price(item.priceCents)}
                      {item.averageRating != null ? ` · ★ ${item.averageRating.toFixed(1)} (${item.reviewCount})` : ""}
                    </small>
                  </div>
                  <button
                    type="button"
                    className={alreadyAdded ? "admin-homepage-remove" : "admin-homepage-edit"}
                    disabled={alreadyAdded || settings.items.length >= MAX_SHOWCASE_ITEMS}
                    onClick={() => addCatalogItem(item)}
                  >
                    {alreadyAdded ? "Added" : "+ Add"}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {loadingShowcase ? (
        <p className="admin-carousel-empty">Loading selected hero products…</p>
      ) : settings.items.length === 0 ? (
        <p className="admin-carousel-empty">
          No custom products pinned yet. The homepage hero automatically cycles trending dishes with photos until you select products above.
        </p>
      ) : (
        <div className="bw-hero-admin-queue">
          {settings.items.map((slide, index) => {
            const previewUrl = slide.customImageUrl || slide.menuImageUrl;
            return (
              <article key={slide.id} className="bw-hero-admin-slide-card">
                <div className="bw-hero-admin-slide-top">
                  <div className="bw-hero-admin-slide-identity">
                    <span className="bw-hero-admin-slide-order">{index + 1}</span>
                    {previewUrl
                      ? <img src={apiAssetUrl(previewUrl)} alt={slide.itemName} />
                      : <span className="bw-hero-admin-thumb-fallback" aria-hidden="true">🍽️</span>}
                    <div>
                      <strong>{slide.itemName}</strong>{" "}
                      <small>· {slide.restaurantName} · {price(slide.priceCents)}</small>
                      {!slide.isAvailable && (
                        <small style={{ color: "#b91c1c", display: "block" }}>
                          Currently unavailable on restaurant menu (hidden on public hero until back in stock)
                        </small>
                      )}
                    </div>
                  </div>
                  <div className="bw-hero-admin-slide-actions">
                    <label className="admin-homepage-toggle">
                      <input
                        type="checkbox"
                        checked={slide.isActive}
                        onChange={(e) => updateSlide(slide.id, { isActive: e.target.checked })}
                      />
                      <span>Active</span>
                    </label>
                    <button
                      type="button"
                      className="admin-homepage-remove"
                      disabled={index === 0}
                      onClick={() => moveSlide(index, -1)}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      className="admin-homepage-remove"
                      disabled={index === settings.items.length - 1}
                      onClick={() => moveSlide(index, 1)}
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      className="admin-homepage-remove"
                      onClick={() => removeSlide(slide.id)}
                    >
                      Remove
                    </button>
                  </div>
                </div>

                <div className="bw-hero-admin-fields">
                  <label className="admin-homepage-field">
                    <span>Display title (optional override)</span>
                    <input
                      maxLength={80}
                      value={slide.customTitle ?? ""}
                      placeholder={slide.itemName}
                      onChange={(e) => updateSlide(slide.id, { customTitle: e.target.value })}
                    />
                  </label>
                  <label className="admin-homepage-field">
                    <span>Tagline / subtitle (optional)</span>
                    <input
                      maxLength={140}
                      value={slide.customSubtitle ?? ""}
                      placeholder="Short highlight for customers"
                      onChange={(e) => updateSlide(slide.id, { customSubtitle: e.target.value })}
                    />
                  </label>
                  <label className="admin-homepage-field">
                    <span>Highlight speech badge (optional)</span>
                    <input
                      maxLength={32}
                      value={slide.badgeText ?? ""}
                      placeholder="e.g. Chef Pick or 20% OFF"
                      onChange={(e) => updateSlide(slide.id, { badgeText: e.target.value })}
                    />
                  </label>
                  <label className="admin-homepage-field">
                    <span>
                      Hero Rating (1.0–5.0, live:{" "}
                      {slide.verifiedAverageRating != null ? `★ ${slide.verifiedAverageRating.toFixed(1)}` : "None"})
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      step={0.1}
                      value={slide.ratingOverride ?? ""}
                      placeholder={slide.verifiedAverageRating != null ? String(slide.verifiedAverageRating) : "e.g. 4.9"}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        updateSlide(slide.id, { ratingOverride: raw === "" ? null : Number(raw) });
                      }}
                    />
                  </label>
                  <label className="admin-homepage-field">
                    <span>Review count override (live: {slide.verifiedReviewCount})</span>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      step={1}
                      value={slide.reviewCountOverride ?? ""}
                      placeholder={String(slide.verifiedReviewCount)}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        updateSlide(slide.id, { reviewCountOverride: raw === "" ? null : Math.round(Number(raw)) });
                      }}
                    />
                  </label>
                  <label className="admin-homepage-field">
                    <span>Custom hero dish image (optional)</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={uploadingSlideId === slide.id}
                      onChange={(e) => void handleCustomImageUpload(slide.id, e)}
                    />
                    <small>
                      {uploadingSlideId === slide.id
                        ? "Uploading…"
                        : slide.customImageUrl
                          ? "Using custom hero image"
                          : "Using restaurant menu photo"}
                    </small>
                  </label>
                </div>

                {slide.customImageUrl && (
                  <div className="bw-hero-admin-image-row">
                    <button
                      type="button"
                      className="admin-homepage-remove"
                      onClick={() => updateSlide(slide.id, { customImageUrl: null, imageUrl: slide.menuImageUrl })}
                    >
                      Use default menu item image
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

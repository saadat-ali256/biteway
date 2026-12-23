"use client";

import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminHeroShowcaseManager } from "@/components/admin/AdminHeroShowcaseManager";
import { defaultHomepageContent } from "@/constants/home";
import { apiAssetUrl, ApiError } from "@/services/apiClient";
import {
  deleteHomepagePromotion,
  deleteHomepageAdVideo,
  getHomepageSettings,
  saveHomepageContent,
  setHomepageAdVideoEnabled,
  uploadHomepageAdVideo,
  uploadHomepagePromotion,
  uploadHomepageCategoryImage,
  uploadHeroImage,
  updateHomepagePromotion,
  type HomepageContent,
  type HomepageAdVideo,
  type HomepagePromotion,
  type HomepagePromotionUpdate
} from "@/services/siteSettingsService";

const MAX_CAROUSEL_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_HOMEPAGE_AD_VIDEO_BYTES = 30 * 1024 * 1024;
const MAX_HOMEPAGE_PROMOTIONS = 12;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_AD_VIDEO_TYPES = new Set(["video/mp4", "video/webm"]);

interface HomepagePromotionDraft {
  id: string;
  file: File | null;
  altText: string;
  linkUrl: string;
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

function HomepageTextField({
  label,
  value,
  maxLength,
  onChange,
  multiline = false
}: {
  label: string;
  value: string;
  maxLength: number;
  onChange: (value: string) => void;
  multiline?: boolean;
}) {
  return <label className="admin-homepage-field">
    <span>{label}</span>
    {multiline
      ? <textarea value={value} maxLength={maxLength} required rows={3} onChange={(event) => onChange(event.target.value)} />
      : <input value={value} maxLength={maxLength} required onChange={(event) => onChange(event.target.value)} />}
    <small>{value.length}/{maxLength}</small>
  </label>;
}

export function AdminHomepageEditor() {
  const router = useRouter();
  const { clearUser } = useAuth();
  const promotionFileInputRef = useRef<HTMLInputElement>(null);
  const reorderImageInputRef = useRef<HTMLInputElement>(null);
  const adVideoInputRef = useRef<HTMLInputElement>(null);
  const [promotions, setPromotions] = useState<HomepagePromotion[]>([]);
  const [editingPromotion, setEditingPromotion] = useState<HomepagePromotionDraft | null>(null);
  const [promotionFile, setPromotionFile] = useState<File | null>(null);
  const [reorderImageFile, setReorderImageFile] = useState<File | null>(null);
  const [reorderImageUrl, setReorderImageUrl] = useState<string | null>(null);
  const [adVideoFile, setAdVideoFile] = useState<File | null>(null);
  const [adVideos, setAdVideos] = useState<HomepageAdVideo[]>([]);
  const [adVideoEnabled, setAdVideoEnabled] = useState(false);
  const [promotionAltText, setPromotionAltText] = useState("");
  const [promotionLinkUrl, setPromotionLinkUrl] = useState("");
  const [content, setContent] = useState<HomepageContent>(defaultHomepageContent);
  const [loading, setLoading] = useState(true);
  const [savingPromotion, setSavingPromotion] = useState(false);
  const [savingPromotionEdit, setSavingPromotionEdit] = useState(false);
  const [savingReorderImage, setSavingReorderImage] = useState(false);
  const [savingAdVideo, setSavingAdVideo] = useState(false);
  const [savingAdVideoVisibility, setSavingAdVideoVisibility] = useState(false);
  const [deletingAdVideo, setDeletingAdVideo] = useState(false);
  const [uploadingCategoryIndex, setUploadingCategoryIndex] = useState<number | null>(null);
  const [deletingPromotionId, setDeletingPromotionId] = useState<string | null>(null);
  const [savingContent, setSavingContent] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  function showRequestError(requestError: unknown, fallback: string) {
    if (requestError instanceof ApiError && requestError.status === 401) {
      clearUser();
      router.replace("/login");
      return;
    }
    setError(requestError instanceof Error ? requestError.message : fallback);
  }

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    getHomepageSettings(controller.signal)
      .then((settings) => {
        if (active) {
          setPromotions(settings.promotions);
          setContent(settings.content);
          setReorderImageUrl(settings.imageUrl);
          setAdVideos(settings.adVideos);
          setAdVideoEnabled(settings.adVideoEnabled);
        }
      })
      .catch((requestError) => {
        if (active && !(requestError instanceof Error && requestError.name === "AbortError")) {
          setError(requestError instanceof Error ? requestError.message : "Unable to load homepage settings.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  function selectPromotionImage(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setError("");
    setSuccess("");
    if (!selected) {
      setPromotionFile(null);
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.has(selected.type)) {
      setPromotionFile(null);
      event.target.value = "";
      setError("Choose a JPEG, PNG, or WebP carousel image.");
      return;
    }
    if (selected.size < 1 || selected.size > MAX_CAROUSEL_IMAGE_BYTES) {
      setPromotionFile(null);
      event.target.value = "";
      setError("Carousel images must be smaller than 10 MB.");
      return;
    }
    setPromotionFile(selected);
  }

  function selectReorderImage(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setError("");
    setSuccess("");
    if (!selected) {
      setReorderImageFile(null);
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.has(selected.type)) {
      setReorderImageFile(null);
      event.target.value = "";
      setError("Choose a JPEG, PNG, or WebP homepage image.");
      return;
    }
    if (selected.size < 1 || selected.size > MAX_CAROUSEL_IMAGE_BYTES) {
      setReorderImageFile(null);
      event.target.value = "";
      setError("Homepage images must be smaller than 10 MB.");
      return;
    }
    setReorderImageFile(selected);
  }

  async function saveReorderImage() {
    if (!reorderImageFile) {
      setError("Choose a homepage image before uploading it.");
      return;
    }
    setSavingReorderImage(true);
    setError("");
    setSuccess("");
    try {
      const settings = await uploadHeroImage({
        fileName: reorderImageFile.name,
        mimeType: reorderImageFile.type,
        base64: await fileAsBase64(reorderImageFile)
      });
      setReorderImageUrl(settings.imageUrl);
      setReorderImageFile(null);
      if (reorderImageInputRef.current) reorderImageInputRef.current.value = "";
      setSuccess("Homepage hero and reorder image updated and published.");
    } catch (requestError) {
      showRequestError(requestError, "Unable to update the homepage reorder image.");
    } finally {
      setSavingReorderImage(false);
    }
  }

  function selectAdVideo(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setError("");
    setSuccess("");
    if (!selected) {
      setAdVideoFile(null);
      return;
    }
    if (!ALLOWED_AD_VIDEO_TYPES.has(selected.type)) {
      setAdVideoFile(null);
      event.target.value = "";
      setError("Choose an MP4 or WebM video.");
      return;
    }
    if (selected.size < 1 || selected.size > MAX_HOMEPAGE_AD_VIDEO_BYTES) {
      setAdVideoFile(null);
      event.target.value = "";
      setError("Homepage ad videos must be smaller than 30 MB.");
      return;
    }
    setAdVideoFile(selected);
  }

  async function saveAdVideo() {
    if (!adVideoFile) {
      setError("Choose a video before uploading it.");
      return;
    }
    setSavingAdVideo(true);
    setError("");
    setSuccess("");
    try {
      const video = await uploadHomepageAdVideo({
        fileName: adVideoFile.name,
        mimeType: adVideoFile.type,
        base64: await fileAsBase64(adVideoFile)
      });
      setAdVideos((current) => [...current, video]);
      setAdVideoEnabled(true);
      setAdVideoFile(null);
      if (adVideoInputRef.current) adVideoInputRef.current.value = "";
      setSuccess("Video added to the homepage playlist.");
    } catch (requestError) {
      showRequestError(requestError, "Unable to upload the homepage ad video.");
    } finally {
      setSavingAdVideo(false);
    }
  }

  async function toggleAdVideoVisibility(enabled: boolean) {
    setSavingAdVideoVisibility(true);
    setError("");
    setSuccess("");
    try {
      setAdVideoEnabled(await setHomepageAdVideoEnabled(enabled));
      setSuccess(enabled ? "Homepage ad video enabled." : "Homepage ad video hidden.");
    } catch (requestError) {
      showRequestError(requestError, "Unable to update homepage ad video visibility.");
    } finally {
      setSavingAdVideoVisibility(false);
    }
  }

  async function removeAdVideo(video: HomepageAdVideo) {
    if (!window.confirm(`Remove "${video.fileName}" from the homepage playlist?`)) return;
    setDeletingAdVideo(true);
    setError("");
    setSuccess("");
    try {
      await deleteHomepageAdVideo(video.id);
      const remainingVideos = adVideos.filter((item) => item.id !== video.id);
      setAdVideos(remainingVideos);
      if (remainingVideos.length === 0) setAdVideoEnabled(false);
      setSuccess("Video removed from the homepage playlist.");
    } catch (requestError) {
      showRequestError(requestError, "Unable to remove the homepage ad video.");
    } finally {
      setDeletingAdVideo(false);
    }
  }

  function selectReplacementImage(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    setError("");
    setSuccess("");
    if (!selected) {
      setEditingPromotion((current) => current ? { ...current, file: null } : null);
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.has(selected.type)) {
      event.target.value = "";
      setEditingPromotion((current) => current ? { ...current, file: null } : null);
      setError("Choose a JPEG, PNG, or WebP carousel image.");
      return;
    }
    if (selected.size < 1 || selected.size > MAX_CAROUSEL_IMAGE_BYTES) {
      event.target.value = "";
      setEditingPromotion((current) => current ? { ...current, file: null } : null);
      setError("Carousel images must be smaller than 10 MB.");
      return;
    }
    setEditingPromotion((current) => current ? { ...current, file: selected } : null);
  }

  async function addPromotion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!promotionFile) {
      setError("Choose a carousel image before adding it.");
      return;
    }
    if (promotions.length >= MAX_HOMEPAGE_PROMOTIONS) {
      setError(`The carousel can have at most ${MAX_HOMEPAGE_PROMOTIONS} images.`);
      return;
    }
    setSavingPromotion(true);
    setError("");
    setSuccess("");
    try {
      const promotion = await uploadHomepagePromotion({
        fileName: promotionFile.name,
        mimeType: promotionFile.type,
        base64: await fileAsBase64(promotionFile),
        altText: promotionAltText,
        linkUrl: promotionLinkUrl
      });
      setPromotions((current) => [...current, promotion]);
      setPromotionFile(null);
      setPromotionAltText("");
      setPromotionLinkUrl("");
      if (promotionFileInputRef.current) promotionFileInputRef.current.value = "";
      setSuccess("Carousel image added and published.");
    } catch (requestError) {
      showRequestError(requestError, "Unable to add the carousel image.");
    } finally {
      setSavingPromotion(false);
    }
  }

  async function removePromotion(promotion: HomepagePromotion) {
    if (!window.confirm(`Remove this homepage image: ${promotion.altText}?`)) return;
    setDeletingPromotionId(promotion.id);
    setError("");
    setSuccess("");
    try {
      await deleteHomepagePromotion(promotion.id);
      setPromotions((current) => current.filter((item) => item.id !== promotion.id));
      setEditingPromotion((current) => current?.id === promotion.id ? null : current);
      setSuccess("Carousel image removed.");
    } catch (requestError) {
      showRequestError(requestError, "Unable to remove the carousel image.");
    } finally {
      setDeletingPromotionId(null);
    }
  }

  async function savePromotionEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingPromotion) return;
    setSavingPromotionEdit(true);
    setError("");
    setSuccess("");
    try {
      const input: HomepagePromotionUpdate = {
        ...(editingPromotion.file ? {
          fileName: editingPromotion.file.name,
          mimeType: editingPromotion.file.type,
          base64: await fileAsBase64(editingPromotion.file)
        } : {}),
        altText: editingPromotion.altText,
        linkUrl: editingPromotion.linkUrl
      };
      const updatedPromotion = await updateHomepagePromotion(editingPromotion.id, input);
      setPromotions((current) => current.map((item) => item.id === updatedPromotion.id ? updatedPromotion : item));
      setEditingPromotion(null);
      setSuccess("Carousel image updated.");
    } catch (requestError) {
      showRequestError(requestError, "Unable to update the carousel image.");
    } finally {
      setSavingPromotionEdit(false);
    }
  }

  async function saveContent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingContent(true);
    setError("");
    setSuccess("");
    try {
      setContent(await saveHomepageContent(content));
      setSuccess("Homepage content saved and published.");
    } catch (requestError) {
      showRequestError(requestError, "Unable to save homepage content.");
    } finally {
      setSavingContent(false);
    }
  }

  function updateText(field: Exclude<keyof HomepageContent, "categories" | "steps" | "reorderBannerEnabled">, value: string) {
    setContent((current) => ({ ...current, [field]: value }));
  }

  function updateCategory(index: number, field: "name" | "emoji", value: string) {
    setContent((current) => ({
      ...current,
      categories: current.categories.map((category, itemIndex) => itemIndex === index ? { ...category, [field]: value } : category)
    }));
  }

  function updateStep(index: number, field: "title" | "description", value: string) {
    setContent((current) => ({
      ...current,
      steps: current.steps.map((step, itemIndex) => itemIndex === index ? { ...step, [field]: value } : step)
    }));
  }

  async function uploadCategoryImage(index: number, event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!selected) return;
    setError("");
    setSuccess("");
    if (!ALLOWED_IMAGE_TYPES.has(selected.type)) {
      setError("Choose a JPEG, PNG, or WebP category image.");
      return;
    }
    if (selected.size < 1 || selected.size > MAX_CAROUSEL_IMAGE_BYTES) {
      setError("Category images must be smaller than 10 MB.");
      return;
    }

    setUploadingCategoryIndex(index);
    try {
      const imageUrl = await uploadHomepageCategoryImage({
        fileName: selected.name,
        mimeType: selected.type,
        base64: await fileAsBase64(selected)
      });
      setContent((current) => ({
        ...current,
        categories: current.categories.map((category, itemIndex) =>
          itemIndex === index ? { ...category, imageUrl } : category
        )
      }));
      setSuccess(`${content.categories[index]?.name || "Category"} image uploaded. Save homepage to publish it.`);
    } catch (requestError) {
      showRequestError(requestError, "Unable to upload the category image.");
    } finally {
      setUploadingCategoryIndex(null);
    }
  }

  return <div className="admin-homepage-editor">
    {error && <p className="admin-error-message" role="alert">{error}</p>}
    {success && <p className="admin-success-message" role="status">{success}</p>}

    <AdminHeroShowcaseManager
      onUnauthorized={() => {
        clearUser();
        router.replace("/login");
      }}
    />

    <section className="admin-homepage-content-form" aria-labelledby="admin-carousel-title">
      <div className="admin-homepage-content-heading">
        <div><span className="admin-eyebrow">HOMEPAGE CAROUSEL</span><h2 id="admin-carousel-title">Manage carousel images</h2>
          <p>Upload up to {MAX_HOMEPAGE_PROMOTIONS} images. The homepage scrolls these complete image tiles in a row; edit each image, description, or link below.</p></div>
        <span className="admin-carousel-count">{promotions.length}/{MAX_HOMEPAGE_PROMOTIONS} images</span>
      </div>

      <form className="admin-carousel-upload-form" onSubmit={(event) => void addPromotion(event)}>
        <label className="admin-carousel-field">
          <span>Image (JPEG, PNG, or WebP)</span>
          <input ref={promotionFileInputRef} type="file" accept="image/jpeg,image/png,image/webp" required onChange={selectPromotionImage} disabled={loading || savingPromotion || promotions.length >= MAX_HOMEPAGE_PROMOTIONS} />
          <small>{promotionFile ? `Selected: ${promotionFile.name}` : "Choose a food or promotion image."}</small>
        </label>
        <label className="admin-carousel-field">
          <span>Image description</span>
          <input value={promotionAltText} maxLength={120} required onChange={(event) => setPromotionAltText(event.target.value)} placeholder="Describe the image for accessibility" disabled={savingPromotion} />
        </label>
        <label className="admin-carousel-field">
          <span>Optional link URL</span>
          <input value={promotionLinkUrl} maxLength={300} onChange={(event) => setPromotionLinkUrl(event.target.value)} placeholder="/menu or http://192.168.1.10:3000/menu" disabled={savingPromotion} />
          <small>Use a same-site path, or a localhost/private LAN IP URL during local development. Leave blank for no link.</small>
        </label>
        <button className="admin-primary-button" type="submit" disabled={!promotionFile || !promotionAltText.trim() || loading || savingPromotion || promotions.length >= MAX_HOMEPAGE_PROMOTIONS}>
          {savingPromotion ? "Uploading…" : "Add carousel image"}
        </button>
      </form>

      {promotions.length > 0
        ? <div className="admin-carousel-grid">
          {promotions.map((promotion) => <article className="admin-carousel-item" key={promotion.id}>
            <img src={apiAssetUrl(promotion.imageUrl)} alt={promotion.altText} />
            {editingPromotion?.id === promotion.id
              ? <form className="admin-carousel-edit-form" onSubmit={(event) => void savePromotionEdit(event)}>
                <label className="admin-carousel-field">
                  <span>Replace image (optional)</span>
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={selectReplacementImage} disabled={savingPromotionEdit} />
                  <small>{editingPromotion.file ? `Selected: ${editingPromotion.file.name}` : "Leave empty to keep the current image."}</small>
                </label>
                <label className="admin-carousel-field">
                  <span>Image description</span>
                  <input value={editingPromotion.altText} maxLength={120} required onChange={(event) => setEditingPromotion((current) => current ? { ...current, altText: event.target.value } : null)} disabled={savingPromotionEdit} />
                </label>
                <label className="admin-carousel-field">
                  <span>Optional link URL</span>
                  <input value={editingPromotion.linkUrl} maxLength={300} onChange={(event) => setEditingPromotion((current) => current ? { ...current, linkUrl: event.target.value } : null)} placeholder="/menu or http://192.168.1.10:3000/menu" disabled={savingPromotionEdit} />
                  <small>Use a same-site path or localhost/private LAN IP URL during local development.</small>
                </label>
                <div className="admin-carousel-edit-actions">
                  <button className="admin-homepage-remove" type="button" disabled={savingPromotionEdit} onClick={() => setEditingPromotion(null)}>Cancel</button>
                  <button className="admin-primary-button" type="submit" disabled={savingPromotionEdit || !editingPromotion.altText.trim()}>
                    {savingPromotionEdit ? "Saving…" : "Save changes"}
                  </button>
                </div>
              </form>
              : <div className="admin-carousel-item-copy">
                <strong>{promotion.altText}</strong>
                <small>{promotion.linkUrl ?? "No link"}</small>
                <div className="admin-carousel-item-actions">
                  <button
                    className="admin-homepage-edit"
                    type="button"
                    disabled={savingPromotion || savingPromotionEdit || deletingPromotionId !== null || editingPromotion !== null}
                    onClick={() => {
                      setError("");
                      setSuccess("");
                      setEditingPromotion({
                        id: promotion.id,
                        file: null,
                        altText: promotion.altText,
                        linkUrl: promotion.linkUrl ?? ""
                      });
                    }}
                  >
                    Edit
                  </button>
                  <button
                    className="admin-homepage-remove"
                    type="button"
                    disabled={savingPromotion || savingPromotionEdit || deletingPromotionId !== null || editingPromotion !== null}
                    onClick={() => void removePromotion(promotion)}
                  >
                    {deletingPromotionId === promotion.id ? "Removing…" : "Remove"}
                  </button>
                </div>
              </div>}
          </article>)}
        </div>
        : <p className="admin-carousel-empty">No custom images yet. The homepage is showing original BiteWay starter artwork.</p>}
    </section>

    <form className="admin-homepage-content-form" onSubmit={(event) => void saveContent(event)}>
      <div className="admin-homepage-content-heading">
        <div><span className="admin-eyebrow">HOMEPAGE CONTENT</span><h2>Edit homepage sections</h2><p>Changes are published to the public homepage after saving.</p></div>
        <button className="admin-primary-button" type="submit" disabled={loading || savingContent || uploadingCategoryIndex !== null}>
          {savingContent ? "Publishing…" : "Save homepage"}
        </button>
      </div>

      <section className="admin-homepage-section">
        <h3>Hero and menu search</h3>
        <p className="admin-homepage-section-description">These fields control the public homepage headline, introductory copy, and menu search form.</p>
        <div className="admin-homepage-fields">
          <HomepageTextField label="Eyebrow" value={content.heroEyebrow} maxLength={80} onChange={(value) => updateText("heroEyebrow", value)} />
          <HomepageTextField label="Heading" value={content.heroTitle} maxLength={100} onChange={(value) => updateText("heroTitle", value)} />
          <HomepageTextField label="Heading highlight" value={content.heroHighlight} maxLength={100} onChange={(value) => updateText("heroHighlight", value)} />
          <HomepageTextField label="Description" value={content.heroDescription} maxLength={240} multiline onChange={(value) => updateText("heroDescription", value)} />
          <HomepageTextField label="Search placeholder" value={content.searchPlaceholder} maxLength={100} onChange={(value) => updateText("searchPlaceholder", value)} />
          <HomepageTextField label="Search button label" value={content.searchButtonLabel} maxLength={40} onChange={(value) => updateText("searchButtonLabel", value)} />
          <HomepageTextField label="Search helper text" value={content.heroNote} maxLength={180} onChange={(value) => updateText("heroNote", value)} />
        </div>
      </section>

      <section className="admin-homepage-section admin-homepage-reorder-control">
        <div className="admin-homepage-section-heading">
          <div>
            <span className="admin-eyebrow">HOMEPAGE HERO IMAGE</span>
            <h3>Hero and reorder image</h3>
          </div>
          <span className="admin-carousel-count">HERO</span>
        </div>
        <p className="admin-homepage-section-description">This image is used in the homepage hero and the optional reorder banner. Save changes with the Save homepage button above.</p>
        <label className="admin-homepage-toggle">
          <input
            type="checkbox"
            checked={content.reorderBannerEnabled}
            onChange={(event) => setContent((current) => ({ ...current, reorderBannerEnabled: event.target.checked }))}
          />
          <span>Show this section on the homepage</span>
        </label>
        <div className="admin-homepage-fields">
          <HomepageTextField label="Eyebrow" value={content.reorderBannerEyebrow} maxLength={80} onChange={(value) => updateText("reorderBannerEyebrow", value)} />
          <HomepageTextField label="Heading" value={content.reorderBannerTitle} maxLength={100} onChange={(value) => updateText("reorderBannerTitle", value)} />
          <HomepageTextField label="Button label" value={content.reorderBannerButtonLabel} maxLength={50} onChange={(value) => updateText("reorderBannerButtonLabel", value)} />
          <HomepageTextField label="Button path (same-site)" value={content.reorderBannerLinkUrl} maxLength={300} onChange={(value) => updateText("reorderBannerLinkUrl", value)} />
          <HomepageTextField label="Image description" value={content.reorderBannerImageAlt} maxLength={120} onChange={(value) => updateText("reorderBannerImageAlt", value)} />
          <label className="admin-homepage-field">
            <span>Hero and banner image (JPEG, PNG, or WebP)</span>
            <input ref={reorderImageInputRef} type="file" accept="image/jpeg,image/png,image/webp" disabled={loading || savingReorderImage} onChange={selectReorderImage} />
            <small>{reorderImageFile ? `Selected: ${reorderImageFile.name}` : "Upload an original BiteWay food image, up to 10 MB."}</small>
          </label>
        </div>
        <div className="admin-homepage-image-tools">
          <img
            className="admin-homepage-reorder-preview"
            src={reorderImageUrl ? apiAssetUrl(reorderImageUrl) : "/images/biteway-carousel-burger.svg"}
            alt={content.reorderBannerImageAlt}
          />
          <button className="admin-primary-button" type="button" disabled={loading || savingReorderImage || !reorderImageFile} onClick={() => void saveReorderImage()}>
            {savingReorderImage ? "Uploading…" : "Upload banner image"}
          </button>
        </div>
      </section>

      <section className="admin-homepage-section">
        <h3>Menu categories</h3>
        <p className="admin-homepage-section-description">Use the same name as a live menu category; the uploaded image overrides its menu-item image and emoji. Add or rename entries here, then save homepage to publish. Manage menu item categories in <Link href="/admin/restaurants">Restaurants</Link>.</p>
        <div className="admin-homepage-fields">
          <HomepageTextField label="Eyebrow" value={content.categoriesEyebrow} maxLength={80} onChange={(value) => updateText("categoriesEyebrow", value)} />
          <HomepageTextField label="Heading" value={content.categoriesTitle} maxLength={100} onChange={(value) => updateText("categoriesTitle", value)} />
        </div>
        <div className="admin-homepage-category-list">
          {content.categories.map((category, index) => <div className="admin-homepage-repeat-row" key={`category-${index}`}>
            <HomepageTextField label={`Category ${index + 1}`} value={category.name} maxLength={60} onChange={(value) => updateCategory(index, "name", value)} />
            <div className="admin-homepage-category-image-editor">
              <div className="admin-homepage-category-image-preview">
                {category.imageUrl
                  ? <img src={apiAssetUrl(category.imageUrl)} alt="" />
                  : <span aria-hidden="true">{category.emoji}</span>}
              </div>
              <label className="admin-homepage-field">
                <span>Category image (JPEG, PNG, or WebP)</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" disabled={loading || savingContent || uploadingCategoryIndex !== null} onChange={(event) => void uploadCategoryImage(index, event)} />
                <small>{uploadingCategoryIndex === index ? "Uploading…" : category.imageUrl ? "Choose another image to replace it." : "Choose an image up to 10 MB."}</small>
              </label>
              {category.imageUrl && <button className="admin-homepage-remove" type="button" disabled={loading || savingContent || uploadingCategoryIndex !== null} onClick={() => setContent((current) => ({
                ...current,
                categories: current.categories.map((item, itemIndex) => itemIndex === index ? { ...item, imageUrl: null } : item)
              }))}>Use menu image</button>}
            </div>
            <button className="admin-homepage-remove" type="button" aria-label={`Remove ${category.name} category`} disabled={content.categories.length <= 1 || uploadingCategoryIndex !== null} onClick={() => setContent((current) => ({ ...current, categories: current.categories.filter((_, itemIndex) => itemIndex !== index) }))}>Remove</button>
          </div>)}
          <button className="admin-homepage-add" type="button" disabled={content.categories.length >= 12 || uploadingCategoryIndex !== null} onClick={() => setContent((current) => ({ ...current, categories: [...current.categories, { name: "", emoji: "🍽️", imageUrl: null }] }))}>Add category</button>
        </div>
      </section>

      <section className="admin-homepage-section">
        <h3>Guest account banner</h3>
        <p>Shown to visitors who are not signed in.</p>
        <div className="admin-homepage-fields">
          <HomepageTextField label="Eyebrow" value={content.accountBannerEyebrow} maxLength={80} onChange={(value) => updateText("accountBannerEyebrow", value)} />
          <HomepageTextField label="Heading" value={content.accountBannerTitle} maxLength={100} onChange={(value) => updateText("accountBannerTitle", value)} />
          <HomepageTextField label="Description" value={content.accountBannerDescription} maxLength={240} multiline onChange={(value) => updateText("accountBannerDescription", value)} />
          <HomepageTextField label="Button label" value={content.accountBannerButtonLabel} maxLength={50} onChange={(value) => updateText("accountBannerButtonLabel", value)} />
        </div>
      </section>

      <section className="admin-homepage-section">
        <h3>Featured dishes</h3>
        <p className="admin-homepage-section-description">Dish cards, prices and availability come from active restaurant menus. Manage those items in <Link href="/admin/restaurants">Restaurants</Link>.</p>
        <div className="admin-homepage-fields">
          <HomepageTextField label="Eyebrow" value={content.featuredEyebrow} maxLength={80} onChange={(value) => updateText("featuredEyebrow", value)} />
          <HomepageTextField label="Heading" value={content.featuredTitle} maxLength={100} onChange={(value) => updateText("featuredTitle", value)} />
          <HomepageTextField label="Menu link label" value={content.featuredBrowseLabel} maxLength={50} onChange={(value) => updateText("featuredBrowseLabel", value)} />
        </div>
      </section>

      <section className="admin-homepage-section">
        <h3>Explore menu</h3>
        <div className="admin-homepage-fields">
          <HomepageTextField label="Eyebrow" value={content.exploreEyebrow} maxLength={80} onChange={(value) => updateText("exploreEyebrow", value)} />
          <HomepageTextField label="Heading" value={content.exploreTitle} maxLength={100} onChange={(value) => updateText("exploreTitle", value)} />
          <HomepageTextField label="Menu link label" value={content.exploreBrowseLabel} maxLength={50} onChange={(value) => updateText("exploreBrowseLabel", value)} />
        </div>
      </section>

      <section className="admin-homepage-section">
        <h3>Restaurant discovery section</h3>
        <div className="admin-homepage-fields">
          <HomepageTextField label="Eyebrow" value={content.restaurantsEyebrow} maxLength={80} onChange={(value) => updateText("restaurantsEyebrow", value)} />
          <HomepageTextField label="Heading" value={content.restaurantsTitle} maxLength={100} onChange={(value) => updateText("restaurantsTitle", value)} />
          <HomepageTextField label="Browse link label" value={content.restaurantsBrowseLabel} maxLength={50} onChange={(value) => updateText("restaurantsBrowseLabel", value)} />
        </div>
      </section>

      <section className="admin-homepage-section">
        <h3>How BiteWay works</h3>
        <div className="admin-homepage-fields">
          <HomepageTextField label="Eyebrow" value={content.howItWorksEyebrow} maxLength={80} onChange={(value) => updateText("howItWorksEyebrow", value)} />
          <HomepageTextField label="Heading" value={content.howItWorksTitle} maxLength={100} onChange={(value) => updateText("howItWorksTitle", value)} />
          <HomepageTextField label="Description" value={content.howItWorksDescription} maxLength={240} multiline onChange={(value) => updateText("howItWorksDescription", value)} />
        </div>
        {content.steps.map((step, index) => <div className="admin-homepage-fields" key={`homepage-step-${index}`}>
          <HomepageTextField label={`Step ${index + 1} title`} value={step.title} maxLength={80} onChange={(value) => updateStep(index, "title", value)} />
          <HomepageTextField label={`Step ${index + 1} description`} value={step.description} maxLength={180} onChange={(value) => updateStep(index, "description", value)} />
        </div>)}
      </section>

      <section className="admin-homepage-section">
        <h3>Homepage advertisement video</h3>
        <p className="admin-homepage-section-description">Shown after the homepage content and before the new-restaurant rail when enabled. Videos play one after another in upload order and repeat. Each MP4 or WebM video can be up to 30 MB.</p>
        {adVideos.length > 0 && <ol className="admin-homepage-video-list">
          {adVideos.map((video, index) => <li className="admin-homepage-video-item" key={video.id}>
            <div className="admin-homepage-video-entry">
              <strong>{index + 1}. {video.fileName}</strong>
              <button
                className="admin-homepage-remove"
                type="button"
                disabled={savingAdVideo || savingAdVideoVisibility || deletingAdVideo}
                onClick={() => void removeAdVideo(video)}
              >
                {deletingAdVideo ? "Removing…" : "Remove"}
              </button>
            </div>
            <details>
              <summary>Preview video</summary>
              <video className="admin-homepage-video-preview" src={apiAssetUrl(video.url)} controls preload="none" playsInline />
            </details>
          </li>)}
        </ol>}
        <div className="admin-homepage-video-tools">
          <label className="admin-homepage-field">
            <span>Add video to playlist (MP4 or WebM)</span>
            <input
              ref={adVideoInputRef}
              type="file"
              accept="video/mp4,video/webm"
              disabled={loading || savingAdVideo || deletingAdVideo}
              onChange={selectAdVideo}
            />
            <small>{adVideoFile ? `Selected: ${adVideoFile.name}` : "Choose one video up to 30 MB. Add more videos one at a time."}</small>
          </label>
          <div className="admin-homepage-video-actions">
            <button
              className="admin-primary-button"
              type="button"
              disabled={!adVideoFile || loading || savingAdVideo || deletingAdVideo}
              onClick={() => void saveAdVideo()}
            >
              {savingAdVideo ? "Uploading…" : "Add video"}
            </button>
            <label className="admin-homepage-toggle">
              <input
                type="checkbox"
                checked={adVideoEnabled}
                disabled={adVideos.length === 0 || savingAdVideoVisibility || deletingAdVideo}
                onChange={(event) => void toggleAdVideoVisibility(event.target.checked)}
              />
              <span>{savingAdVideoVisibility ? "Updating…" : "Show video on homepage"}</span>
            </label>
          </div>
        </div>
      </section>

      <section className="admin-homepage-section">
        <h3>Footer</h3>
        <HomepageTextField label="Footer text" value={content.footerText} maxLength={160} onChange={(value) => updateText("footerText", value)} />
      </section>
    </form>
  </div>;
}

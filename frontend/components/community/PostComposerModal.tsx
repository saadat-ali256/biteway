"use client";

import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, ImagePlus, Store, Trash2, X } from "lucide-react";
import { apiAssetUrl } from "@/services/apiClient";
import {
  createCommunityPost,
  getCommunityConfig,
  getTagEligibleRestaurants,
  updateCommunityPost,
  uploadCommunityPostImage
} from "@/services/communityService";
import type { CommunityPost, PublicCommunityConfig } from "@/types/community";

interface SelectedPhoto {
  localId: string;
  imageId: string | null;
  previewUrl: string;
  progress: number;
  uploading: boolean;
  error?: string;
}

export function PostComposerModal({
  editingPost,
  onClose,
  onPublished
}: {
  editingPost?: CommunityPost | null;
  onClose: () => void;
  onPublished: (post: CommunityPost, isEdit: boolean) => void;
}) {
  const isEdit = Boolean(editingPost);
  const [config, setConfig] = useState<PublicCommunityConfig | null>(null);
  const [caption, setCaption] = useState(editingPost?.caption ?? "");
  const [hashtagsText, setHashtagsText] = useState(
    editingPost?.hashtags?.map((t) => `#${t}`).join(" ") ?? ""
  );
  const [taggedRestaurantId, setTaggedRestaurantId] = useState(editingPost?.taggedRestaurant?.id ?? "");
  const [restaurants, setRestaurants] = useState<Array<{ id: string; name: string; cuisineCategory: string | null }>>([]);
  const [photos, setPhotos] = useState<SelectedPhoto[]>(() =>
    (editingPost?.images ?? []).map((img) => ({
      localId: img.imageId,
      imageId: img.imageId,
      previewUrl: apiAssetUrl(img.thumbnailUrl || img.url),
      progress: 100,
      uploading: false
    }))
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    getCommunityConfig(controller.signal).then(setConfig).catch(() => undefined);
    getTagEligibleRestaurants("", controller.signal).then(setRestaurants).catch(() => undefined);
    return () => controller.abort();
  }, []);

  const maxImages = config?.maxImagesPerPost ?? 6;
  const maxCaptionLength = config?.maxCaptionLength ?? 2200;

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    setError("");
    const remainingSlots = maxImages - photos.length;
    if (files.length > remainingSlots) {
      setError(`You can upload up to ${maxImages} images per post (${remainingSlots} slots remaining).`);
      return;
    }

    for (const file of files) {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        setError(`${file.name}: Only JPEG, PNG, and WebP images are accepted.`);
        continue;
      }
      const maxMb = config?.maxImageSizeMb ?? 5;
      if (file.size > maxMb * 1024 * 1024) {
        setError(`${file.name} exceeds the ${maxMb} MB file size limit.`);
        continue;
      }

      const localId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const objectUrl = URL.createObjectURL(file);
      setPhotos((prev) => [
        ...prev,
        { localId, imageId: null, previewUrl: objectUrl, progress: 5, uploading: true }
      ]);

      try {
        const uploaded = await uploadCommunityPostImage(file, (percent) => {
          setPhotos((prev) =>
            prev.map((p) => (p.localId === localId ? { ...p, progress: percent } : p))
          );
        });
        setPhotos((prev) =>
          prev.map((p) =>
            p.localId === localId
              ? {
                  ...p,
                  imageId: uploaded.imageId,
                  previewUrl: apiAssetUrl(uploaded.thumbnailUrl || uploaded.url),
                  progress: 100,
                  uploading: false
                }
              : p
          )
        );
        URL.revokeObjectURL(objectUrl);
      } catch (uploadErr) {
        const msg = uploadErr instanceof Error ? uploadErr.message : "Upload failed.";
        setPhotos((prev) =>
          prev.map((p) =>
            p.localId === localId ? { ...p, uploading: false, error: msg } : p
          )
        );
      }
    }
  }

  function removePhoto(localId: string) {
    setPhotos((prev) => prev.filter((p) => p.localId !== localId));
  }

  function movePhoto(index: number, delta: -1 | 1) {
    setPhotos((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");

    if (photos.some((p) => p.uploading)) {
      setError("Please wait until all selected images finish uploading.");
      return;
    }
    const validPhotos = photos.filter((p) => p.imageId && !p.error);
    if (!caption.trim() && validPhotos.length === 0) {
      setError("Add a caption or upload at least one food photo.");
      return;
    }

    const hashtags = hashtagsText
      .split(/[\s,]+/)
      .map((t) => t.trim().replace(/^#+/, "").toLowerCase())
      .filter(Boolean);

    setBusy(true);
    try {
      const saved = isEdit && editingPost
        ? await updateCommunityPost(editingPost.id, {
            caption: caption.trim(),
            hashtags,
            imageIds: validPhotos.map((p) => p.imageId!),
            taggedRestaurantId: taggedRestaurantId || null
          })
        : await createCommunityPost({
            caption: caption.trim(),
            hashtags,
            imageIds: validPhotos.map((p) => p.imageId!),
            taggedRestaurantId: taggedRestaurantId || null
          });
      onPublished(saved, isEdit);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to publish post.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="community-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={isEdit ? "Edit post" : "Create post"}>
      <div className="community-modal csp-inline-56b644f75882" onClick={(e) => e.stopPropagation()} >
        <div className="csp-inline-0894d515e723">
          <div>
            <span className="csp-inline-48b599fd7256">
              {isEdit ? "EDIT POST" : "SHARE A BITE"}
            </span>
            <h2 className="csp-inline-a0b31c7a39b2">
              {isEdit ? "Update your food post" : "Create a community post"}
            </h2>
          </div>
          <button type="button" className="community-btn-secondary csp-inline-d6ed3d8f48cb"  onClick={onClose} aria-label="Close composer">
            <X size={16} />
          </button>
        </div>

        <form onSubmit={(e) => void submit(e)} className="csp-inline-988f74ac5e00">
          {/* Images Upload & Reorder */}
          <div>
            <div className="csp-inline-06a2d1ed8812">
              <span className="csp-inline-1d1309a7972b">
                Food Photos ({photos.length}/{maxImages})
              </span>
              <label className="community-btn-secondary csp-inline-08a8e8f5ac13" >
                <ImagePlus size={15} /> Add photos
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className="csp-inline-78092e90d7aa"
                  onChange={(e) => void handleFileSelect(e)}
                  disabled={photos.length >= maxImages || busy}
                />
              </label>
            </div>

            {photos.length > 0 && (
              <div className="csp-inline-393125727701">
                {photos.map((photo, index) => (
                  <div
                    key={photo.localId}
                    className="csp-inline-07fd943d99d2"
                  >
                    <img
                      src={photo.previewUrl}
                      alt={`Upload preview ${index + 1}`}
                      className="csp-inline-97742fae182f"
                    />
                    {photo.uploading && (
                      <div className="csp-inline-724c9f8a5cbd">
                        Uploading {photo.progress}%
                      </div>
                    )}
                    {photo.error && (
                      <div className="csp-inline-7039900e4666">
                        {photo.error}
                      </div>
                    )}
                    <div className="csp-inline-5162489444c8">
                      <div className="csp-inline-8a0d73d3cd87">
                        <button type="button" className="community-btn-secondary csp-inline-28a4b36b7cdc"  onClick={() => movePhoto(index, -1)} disabled={index === 0} aria-label="Move image left">
                          <ArrowLeft size={12} />
                        </button>
                        <button type="button" className="community-btn-secondary csp-inline-28a4b36b7cdc"  onClick={() => movePhoto(index, 1)} disabled={index === photos.length - 1} aria-label="Move image right">
                          <ArrowRight size={12} />
                        </button>
                      </div>
                      <button type="button" className="community-btn-danger csp-inline-28a4b36b7cdc"  onClick={() => removePhoto(photo.localId)} aria-label="Remove image">
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <label className="csp-inline-5c8ad433eeae">
            <span>Caption <small className="csp-inline-f0eabb0031fe">({caption.length}/{maxCaptionLength})</small></span>
            <textarea
              className="bw-input csp-inline-f534f66bfcd6"

              maxLength={maxCaptionLength}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="What's on your plate today? Mention dishes or #hashtags..."
            />
          </label>

          <label className="csp-inline-5c8ad433eeae">
            Hashtags (space or comma separated)
            <input
              className="bw-input"
              value={hashtagsText}
              onChange={(e) => setHashtagsText(e.target.value)}
              placeholder="#streetfood #pizza #bitewaypicks"
            />
          </label>

          <label className="csp-inline-5c8ad433eeae">
            <span className="csp-inline-545df6bcbfd7">
              <Store size={15} color="#087f78" /> Tag an approved restaurant (optional)
            </span>
            <select
              className="bw-input"
              value={taggedRestaurantId}
              onChange={(e) => setTaggedRestaurantId(e.target.value)}
            >
              <option value="">No restaurant tagged</option>
              {restaurants.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}{r.cuisineCategory ? ` · ${r.cuisineCategory}` : ""}
                </option>
              ))}
            </select>
          </label>

          {error && <p className="csp-inline-a6805cd0d5fa" role="alert">{error}</p>}

          <div className="csp-inline-820872603b31">
            <button type="button" className="community-btn-secondary" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="community-btn-primary" disabled={busy || photos.some((p) => p.uploading)}>
              {busy ? (isEdit ? "Saving…" : "Publishing…") : (isEdit ? "Save changes" : "Publish post")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

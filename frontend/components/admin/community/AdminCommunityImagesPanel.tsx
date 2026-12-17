"use client";

import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { apiAssetUrl } from "@/services/apiClient";
import {
  adminCleanupUnusedImages,
  adminListImages,
  adminRemoveImage,
  adminReplaceImage
} from "@/services/communityAdminService";

export function AdminCommunityImagesPanel() {
  const [images, setImages] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await adminListImages({ search: search.trim() || undefined, unusedOnly });
      setImages(res.images);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load images.");
    } finally {
      setLoading(false);
    }
  }, [search, unusedOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRemove(imageId: string) {
    setBusy(true);
    try {
      await adminRemoveImage(imageId, "Removed inappropriate image via Admin Image Center");
      setNotice("Image removed safely and unlinked from posts/profiles.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove image.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReplace(imageId: string, e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      await adminReplaceImage(imageId, file, "Replaced image via Admin Image Center");
      setNotice("Image replaced successfully.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to replace image.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCleanupUnused() {
    setBusy(true);
    try {
      const res = await adminCleanupUnusedImages("Super Admin unused image storage cleanup");
      setNotice(`Cleanup finished: ${res.deletedDbCount} unused DB images and ${res.deletedOrphanFiles} orphaned files deleted.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cleanup failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-restaurant-panel">
      <div className="restaurant-toolbar">
        <div>
          <h2>Image Management</h2>
          <p>Inspect uploaded images, remove inappropriate media, replace files, and clean up unused storage.</p>
        </div>
        <div className="restaurant-filters">
          <div className="restaurant-search">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search filename, key, or user…" />
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            <input type="checkbox" checked={unusedOnly} onChange={(e) => setUnusedOnly(e.target.checked)} />
            Unused only
          </label>
          <button type="button" className="restaurant-action-approve" disabled={busy} onClick={() => void handleCleanupUnused()}>
            Clean unused files
          </button>
        </div>
      </div>

      {error && <div className="admin-error" style={{ margin: 16 }} role="alert"><span>{error}</span></div>}
      {notice && <div className="restaurant-success"><span>✓</span> {notice} <button type="button" onClick={() => setNotice("")}>×</button></div>}

      <div style={{ padding: 20, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 14 }}>
        {loading ? (
          <p>Loading images…</p>
        ) : images.length === 0 ? (
          <p style={{ color: "var(--bw-muted)" }}>No images matched your filter.</p>
        ) : (
          images.map((img) => (
            <div key={img.id} style={{ border: "1px solid var(--bw-border)", borderRadius: 12, overflow: "hidden", background: "#fff", display: "grid" }}>
              {img.url ? (
                <img src={apiAssetUrl(img.thumbnailUrl || img.url)} alt={img.originalName} style={{ width: "100%", height: 150, objectFit: "cover" }} />
              ) : (
                <div style={{ height: 150, display: "grid", placeItems: "center", background: "#f5f5f5", fontSize: 12 }}>Removed</div>
              )}
              <div style={{ padding: 10, display: "grid", gap: 5, fontSize: 11 }}>
                <strong>{img.originalName}</strong>
                <span style={{ color: "var(--bw-muted)" }}>
                  {img.kind} · {img.mimeType} · {Math.round(img.sizeBytes / 1024)} KB ({img.width}×{img.height})
                </span>
                {img.owner && <span style={{ color: "var(--bw-muted)" }}>@{img.owner.username} ({img.owner.roleBadge})</span>}
                <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                  <label className="restaurant-action-secondary" style={{ padding: "5px 8px", borderRadius: 6, cursor: "pointer", fontSize: 10 }}>
                    Replace
                    <input type="file" accept="image/jpeg,image/png,image/webp" style={{ display: "none" }} onChange={(e) => void handleReplace(img.id, e)} />
                  </label>
                  {img.status === "ACTIVE" && (
                    <button type="button" className="restaurant-action-reject" disabled={busy} onClick={() => void handleRemove(img.id)}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

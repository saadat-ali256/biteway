"use client";

import { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Camera, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminProfileAvatar } from "@/components/admin/AdminProfileAvatar";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { uploadMyAvatar } from "@/services/communityService";
import { updateMyAdminProfile } from "@/services/adminProfileService";
import { apiAssetUrl } from "@/services/apiClient";
import type { AuthUser } from "@/types/auth";

export function AdminProfileEditor({
  user,
  onClose
}: {
  user: AuthUser;
  onClose: () => void;
}) {
  const { refresh } = useAuth();
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone ?? "");
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!photo) {
      setPhotoPreview(null);
      return;
    }
    const previewUrl = URL.createObjectURL(photo);
    setPhotoPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [photo]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, saving]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    let detailsSaved = false;
    try {
      await updateMyAdminProfile({ name: name.trim(), phone: phone.trim() });
      detailsSaved = true;
      if (photo) await uploadMyAvatar(photo);
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : "Unable to update your profile.";
      if (detailsSaved) {
        await refresh();
        setError(`Your name and phone were saved, but the profile photo could not be uploaded. ${message}`);
      } else {
        setError(message);
      }
      setSaving(false);
      return;
    }

    const updatedUser = await refresh();
    setSaving(false);
    if (!updatedUser) {
      setError("Your profile was saved, but the updated account could not be loaded. Please refresh the page.");
      return;
    }
    onClose();
  }

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const selectedFile = event.target.files?.[0] ?? null;
    if (selectedFile && !["image/jpeg", "image/png", "image/webp"].includes(selectedFile.type)) {
      setError("Choose a JPG, PNG, or WebP image.");
      event.target.value = "";
      return;
    }
    setError("");
    setPhoto(selectedFile);
  }

  const avatarSrc = photoPreview ?? (user.avatarUrl ? apiAssetUrl(user.avatarUrl) : null);

  return (
    <div
      className="admin-profile-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <section
        className="admin-profile-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-profile-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="admin-profile-dialog-header">
          <div>
            <span className="admin-eyebrow">ACCOUNT</span>
            <h2 id="admin-profile-title">Edit admin profile</h2>
          </div>
          <button type="button" aria-label="Close profile editor" onClick={onClose} disabled={saving}>
            <X size={18} />
          </button>
        </header>

        <form className="admin-profile-form" onSubmit={handleSubmit}>
          <div className="admin-profile-photo-row">
            {avatarSrc ? (
              <span className="admin-profile-photo-preview">
                <img src={avatarSrc} alt="" />
                <i aria-hidden="true" />
              </span>
            ) : (
              <AdminProfileAvatar user={user} className="admin-profile-photo-preview" />
            )}
            <div className="admin-profile-photo-copy">
              <strong>Profile picture</strong>
              <span>JPG, PNG, or WebP</span>
              <label className="admin-profile-photo-button">
                <Camera size={14} />
                <span>Change photo</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoChange} />
              </label>
            </div>
          </div>

          <label className="admin-profile-field">
            <span>Full name</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
              minLength={2}
              maxLength={60}
              autoComplete="name"
              required
            />
          </label>

          <label className="admin-profile-field">
            <span>Phone number</span>
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              maxLength={25}
              autoComplete="tel"
              type="tel"
            />
          </label>

          <label className="admin-profile-field">
            <span>Email address</span>
            <input value={user.email} readOnly aria-describedby="admin-profile-email-note" />
            <small id="admin-profile-email-note">Email changes require a separate verification step.</small>
          </label>

          {error && <p className="admin-profile-error" role="alert">{error}</p>}

          <footer className="admin-profile-actions">
            <button type="button" className="admin-profile-cancel" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="admin-profile-submit" disabled={saving}>
              {saving && <BiteWayLoading variant="button" message="Saving profile" />}
              <span>{saving ? "Saving..." : "Save changes"}</span>
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

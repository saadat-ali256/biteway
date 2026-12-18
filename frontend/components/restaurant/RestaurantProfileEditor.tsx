"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { apiAssetUrl } from "@/services/apiClient";
import { AssetImage } from "@/components/common/AssetImage";
import {
  OPERATING_DAYS,
  deleteRestaurantGalleryImage,
  updateAdminManagedRestaurantProfile,
  updateRestaurantOwnerProfile,
  uploadRestaurantGalleryImage
} from "@/services/restaurantOwnerService";
import type {
  OperatingHours,
  RestaurantOwnerDashboard,
  RestaurantProfileInput
} from "@/services/restaurantOwnerService";

type Props = {
  dashboard: RestaurantOwnerDashboard;
  adminRestaurantId?: string;
  onUpdated: (dashboard: RestaurantOwnerDashboard) => void;
};

function ImagePreview({ src, alt, placeholder, unavailableLabel }: {
  src: string | null;
  alt: string;
  placeholder: string;
  unavailableLabel: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src) return <i aria-hidden="true">{placeholder}</i>;
  if (failedSrc === src) return <i role="status">{unavailableLabel}</i>;
  return <img src={src} alt={alt} onError={() => setFailedSrc(src)} />;
}

function defaultSchedule(): OperatingHours {
  return Object.fromEntries(OPERATING_DAYS.map(({ key }) => [key, { open: "", close: "", closed: false }])) as OperatingHours;
}

function initialSchedule(dashboard: RestaurantOwnerDashboard): OperatingHours {
  return dashboard.restaurant.operatingSchedule ?? defaultSchedule();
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

export function RestaurantProfileEditor({ dashboard, adminRestaurantId, onUpdated }: Props) {
  const [name, setName] = useState(dashboard.restaurant.name);
  const [description, setDescription] = useState(dashboard.restaurant.description ?? "");
  const [address, setAddress] = useState(dashboard.restaurant.address);
  const [contactPhone, setContactPhone] = useState(dashboard.restaurant.contactPhone ?? "");
  const [contactEmail, setContactEmail] = useState(dashboard.restaurant.contactEmail ?? "");
  const [cuisineCategory, setCuisineCategory] = useState(dashboard.restaurant.cuisineCategory ?? "");
  const [deliveryCoverageKm, setDeliveryCoverageKm] = useState(String(dashboard.restaurant.deliveryCoverageKm ?? 10));
  const [deliveryArea, setDeliveryArea] = useState(dashboard.restaurant.deliveryArea ?? "");
  const [defaultPrepMinutes, setDefaultPrepMinutes] = useState(String(dashboard.restaurant.defaultPrepMinutes ?? 25));
  const [schedule, setSchedule] = useState<OperatingHours>(() => initialSchedule(dashboard));
  const [isAvailable, setIsAvailable] = useState(dashboard.restaurant.isAvailable);
  const [restaurantLocation, setRestaurantLocation] = useState<{ latitude: number; longitude: number } | null>(
    dashboard.restaurant.location ?? { latitude: 31.5204, longitude: 74.3587 }
  );
  const [locationStatus, setLocationStatus] = useState("");
  const [logo, setLogo] = useState<File | null>(null);
  const [coverImage, setCoverImage] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  function updateProfile(input: Partial<RestaurantProfileInput>) {
    return adminRestaurantId
      ? updateAdminManagedRestaurantProfile(adminRestaurantId, input)
      : updateRestaurantOwnerProfile(input);
  }

  useEffect(() => {
    setName(dashboard.restaurant.name);
    setDescription(dashboard.restaurant.description ?? "");
    setAddress(dashboard.restaurant.address);
    setContactPhone(dashboard.restaurant.contactPhone ?? "");
    setContactEmail(dashboard.restaurant.contactEmail ?? "");
    setCuisineCategory(dashboard.restaurant.cuisineCategory ?? "");
    setDeliveryCoverageKm(String(dashboard.restaurant.deliveryCoverageKm ?? 10));
    setDeliveryArea(dashboard.restaurant.deliveryArea ?? "");
    setDefaultPrepMinutes(String(dashboard.restaurant.defaultPrepMinutes ?? 25));
    setSchedule(initialSchedule(dashboard));
    setIsAvailable(dashboard.restaurant.isAvailable);
    setLogo(null);
    setCoverImage(null);
  }, [dashboard]);

  useEffect(() => {
    if (!logo) {
      setLogoPreview(null);
      return;
    }
    const url = URL.createObjectURL(logo);
    setLogoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logo]);

  useEffect(() => {
    if (!coverImage) {
      setCoverPreview(null);
      return;
    }
    const url = URL.createObjectURL(coverImage);
    setCoverPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [coverImage]);

  function updateHours(day: keyof OperatingHours, field: "open" | "close" | "closed", value: string | boolean) {
    setSchedule((current) => ({ ...current, [day]: { ...current[day], [field]: value } }));
  }

  async function saveSelectedImage(kind: "logo" | "coverImage", file: File) {
    const label = kind === "logo" ? "Logo" : "Cover image";
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      setError(`${label} must be a JPEG, PNG, or WebP image under 10 MB.`);
      return;
    }

    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const image = { fileName: file.name, mimeType: file.type, base64: await fileAsBase64(file) };
      const updated = await updateProfile({
        documents: kind === "logo" ? { logo: image } : { coverImage: image }
      });
      if (kind === "logo" && !updated.restaurant.logoUrl) {
        throw new Error("The server did not save the selected logo. Please try again.");
      }
      if (kind === "coverImage" && !updated.restaurant.coverImageUrl) {
        throw new Error("The server did not save the selected cover image. Please try again.");
      }
      onUpdated(updated);
      setSuccess(`${label} saved to your restaurant profile.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : `Unable to save the ${label.toLowerCase()}.`);
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const savedSchedule = initialSchedule(dashboard);
      const scheduleChanged = OPERATING_DAYS.some(({ key }) =>
        schedule[key].open !== savedSchedule[key].open ||
        schedule[key].close !== savedSchedule[key].close ||
        schedule[key].closed !== savedSchedule[key].closed
      );
      for (const [label, file] of [["Logo", logo], ["Cover image", coverImage]] as const) {
        if (file && (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024)) {
          throw new Error(`${label} must be a JPEG, PNG, or WebP image under 10 MB.`);
        }
      }
      if (scheduleChanged) {
        for (const { key, label } of OPERATING_DAYS) {
          const hours = schedule[key];
          if (!hours.closed && (!hours.open || !hours.close || hours.open === hours.close)) {
            throw new Error(`Enter valid opening and closing times for ${label}, or mark the restaurant closed.`);
          }
        }
      }
      const input: RestaurantProfileInput = {
        name: name.trim(),
        description: description.trim(),
        address: address.trim(),
        contactPhone: contactPhone.trim(),
        contactEmail: contactEmail.trim(),
        cuisineCategory: cuisineCategory.trim(),
        deliveryCoverageKm: Math.max(1, Math.min(100, Number(deliveryCoverageKm) || 10)),
        deliveryArea: deliveryArea.trim(),
        defaultPrepMinutes: Math.max(5, Math.min(180, Number(defaultPrepMinutes) || 25)),
        isAvailable,
        ...(restaurantLocation ? { location: restaurantLocation } : {}),
        ...(scheduleChanged ? { operatingSchedule: schedule } : {}),
        ...((logo || coverImage) ? {
          documents: {
            ...(logo ? { logo: { fileName: logo.name, mimeType: logo.type, base64: await fileAsBase64(logo) } } : {}),
            ...(coverImage ? { coverImage: { fileName: coverImage.name, mimeType: coverImage.type, base64: await fileAsBase64(coverImage) } } : {})
          }
        } : {})
      };
      const updated = await updateProfile(input);
      if (logo && !updated.restaurant.logoUrl) {
        throw new Error("The server did not save the selected logo. Please try again.");
      }
      if (coverImage && !updated.restaurant.coverImageUrl) {
        throw new Error("The server did not save the selected cover image. Please try again.");
      }
      onUpdated(updated);
      setSuccess(logo || coverImage ? "Restaurant profile and images saved." : "Restaurant profile saved.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to save the restaurant profile.");
    } finally {
      setBusy(false);
    }
  }

  const logoSrc = logoPreview ?? (dashboard.restaurant.logoUrl ? apiAssetUrl(dashboard.restaurant.logoUrl) : null);
  const coverSrc = coverPreview ?? (dashboard.restaurant.coverImageUrl ? apiAssetUrl(dashboard.restaurant.coverImageUrl) : null);

  return <section id="restaurant-profile" className="owner-profile-editor">
    <div className="owner-profile-editor-heading"><div><span>{adminRestaurantId ? "ADMIN MANAGEMENT" : "ACCOUNT"}</span><h2>Edit restaurant profile</h2><p>{adminRestaurantId ? "Changes are saved directly to this restaurant profile." : "Restaurant approval and account security settings can only be changed by an administrator."}</p></div></div>
    {error && <p className="owner-operations-error" role="alert">{error}</p>}
    {success && <p className="owner-operations-success" role="status">{success}</p>}
    <form onSubmit={(event) => void saveProfile(event)}>
      <div className="owner-profile-image-grid">
        <label className="owner-image-upload">
          <span>Restaurant logo / profile image</span>
          <ImagePreview src={logoSrc} alt="Restaurant logo preview" placeholder="B." unavailableLabel="Logo preview unavailable" />
          <span className="owner-image-select">{logo ? "Change selected logo" : "Choose logo image"}</span>
          <small className="owner-image-file">{logo?.name ?? (logoSrc ? "Saved logo" : "No logo selected")}</small>
          <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose restaurant logo" disabled={busy} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.currentTarget.value = ""; setLogo(file); if (file) void saveSelectedImage("logo", file); }} />
        </label>
        <label className="owner-image-upload cover">
          <ImagePreview src={coverSrc} alt="Restaurant cover preview" placeholder="Cover image" unavailableLabel="Cover preview unavailable" />
          <span>Restaurant background / cover image</span>
          <span className="owner-image-select">{coverImage ? "Change selected cover" : "Choose cover image"}</span>
          <small className="owner-image-file">{coverImage?.name ?? (coverSrc ? "Saved cover image" : "No cover selected")}</small>
          <input type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose restaurant cover image" disabled={busy} onChange={(event) => { const file = event.target.files?.[0] ?? null; event.currentTarget.value = ""; setCoverImage(file); if (file) void saveSelectedImage("coverImage", file); }} />
        </label>
      </div>
      <p className="owner-image-save-hint">Choosing a logo or cover saves it to your restaurant profile automatically.</p>
      {(logo || coverImage) && <div className="owner-image-actions"><button className="owner-primary" type="submit" disabled={busy}>{busy ? "Saving images…" : error ? "Retry image save" : "Save selected images"}</button></div>}
      <div className="owner-profile-fields">
        <label>Restaurant name<input required minLength={2} maxLength={150} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>Cuisine category<input maxLength={100} value={cuisineCategory} onChange={(event) => setCuisineCategory(event.target.value)} /></label>
        <label className="wide">Description<textarea maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        <label className="wide">Address<input required minLength={5} maxLength={300} value={address} onChange={(event) => setAddress(event.target.value)} /></label>
        <label>Contact phone<input required minLength={7} maxLength={25} value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} /></label>
        <label>Contact email<input required type="email" value={contactEmail} onChange={(event) => setContactEmail(event.target.value)} /></label>
        <label>Delivery coverage (km)<input type="number" min="1" max="100" value={deliveryCoverageKm} onChange={(event) => setDeliveryCoverageKm(event.target.value)} /></label>
        <label>Default prep time (mins)<input type="number" min="5" max="180" value={defaultPrepMinutes} onChange={(event) => setDefaultPrepMinutes(event.target.value)} /></label>
        <label className="wide">Delivery area / zones<input maxLength={200} placeholder="e.g. Downtown, Gulberg, Model Town" value={deliveryArea} onChange={(event) => setDeliveryArea(event.target.value)} /></label>
        <div className="wide" style={{ display: "grid", gap: 6 }}>
          <span style={{ fontSize: 13, fontWeight: 700 }}>Restaurant GPS location (for nearest rider matching)</span>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <small>{restaurantLocation ? `${restaurantLocation.latitude.toFixed(4)}, ${restaurantLocation.longitude.toFixed(4)}` : "Not set"}</small>
            <button
              type="button"
              className="owner-action-pill"
              onClick={() => {
                if (typeof window !== "undefined" && window.isSecureContext && navigator.geolocation) {
                  navigator.geolocation.getCurrentPosition(
                    ({ coords }) => {
                      setRestaurantLocation({ latitude: coords.latitude, longitude: coords.longitude });
                      setLocationStatus("Restaurant GPS location updated.");
                    },
                    () => {
                      setRestaurantLocation({ latitude: 31.5204, longitude: 74.3587 });
                      setLocationStatus("Using default area location (31.5204, 74.3587).");
                    },
                    { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
                  );
                } else {
                  setRestaurantLocation({ latitude: 31.5204, longitude: 74.3587 });
                  setLocationStatus("Using default area location (31.5204, 74.3587).");
                }
              }}
            >
              Update restaurant location
            </button>
          </div>
          {locationStatus && <small style={{ color: "#075e59" }}>{locationStatus}</small>}
        </div>
      </div>
      {!adminRestaurantId && (
        <section className="owner-schedule-panel" aria-label="Restaurant gallery">
          <div>
            <h3>Restaurant photo gallery ({dashboard.restaurant.galleryImages?.length ?? 0}/8)</h3>
            <p>Upload interior or dish showcase photos for your restaurant listing.</p>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            {(dashboard.restaurant.galleryImages ?? []).map((img) => (
              <div key={img.documentId} style={{ display: "grid", gap: 4, width: 110 }}>
                <AssetImage
                  path={img.url}
                  alt={img.originalName}
                  style={{ width: 110, height: 76, objectFit: "cover", borderRadius: 10, border: "1px solid #e6dfd7" }}
                  fallback={<div style={{ width: 110, height: 76, borderRadius: 10, border: "1px dashed #c8bbae", display: "grid", placeItems: "center", fontSize: 11, color: "#6e655f" }}>Image unavailable</div>}
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError("");
                    try {
                      const updated = await deleteRestaurantGalleryImage(img.documentId);
                      onUpdated(updated);
                      setSuccess("Gallery photo removed.");
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Unable to remove gallery image.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >Remove</button>
              </div>
            ))}
            {(dashboard.restaurant.galleryImages?.length ?? 0) < 8 && (
              <label className="owner-image-select" style={{ cursor: "pointer", padding: "8px 14px", border: "1px dashed #c8bbae", borderRadius: 10 }}>
                + Add gallery photo
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: "none" }}
                  disabled={busy}
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.currentTarget.value = "";
                    if (!file) return;
                    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
                      setError("Gallery photo must be JPEG, PNG, or WebP under 10 MB.");
                      return;
                    }
                    setBusy(true);
                    setError("");
                    setSuccess("");
                    try {
                      const updated = await uploadRestaurantGalleryImage({
                        fileName: file.name,
                        mimeType: file.type,
                        base64: await fileAsBase64(file)
                      });
                      onUpdated(updated);
                      setSuccess("Gallery photo added.");
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Unable to upload gallery image.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </label>
            )}
          </div>
        </section>
      )}
      <section className="owner-schedule-panel"><div><h3>Weekly opening hours</h3><p>Hours are displayed to customers. Use the availability switch to pause or resume new orders.</p>{!dashboard.restaurant.operatingSchedule && dashboard.restaurant.operatingHours && <p>Current saved hours: {dashboard.restaurant.operatingHours}</p>}</div>
        <div className="owner-schedule-list">{OPERATING_DAYS.map(({ key, label }) => <div key={key}>
          <strong>{label}</strong>
          <label className="owner-day-closed"><input type="checkbox" checked={schedule[key].closed} onChange={(event) => updateHours(key, "closed", event.target.checked)} /> Closed</label>
          <label>Opens<input type="time" value={schedule[key].open} disabled={schedule[key].closed} onChange={(event) => updateHours(key, "open", event.target.value)} /></label>
          <label>Closes<input type="time" value={schedule[key].close} disabled={schedule[key].closed} onChange={(event) => updateHours(key, "close", event.target.value)} /></label>
        </div>)}</div>
      </section>
      <label className="owner-availability-control"><input type="checkbox" checked={isAvailable} onChange={(event) => setIsAvailable(event.target.checked)} /><span><strong>Accept new orders</strong><small>{isAvailable ? "Customers can place orders now." : "Your restaurant will be unavailable for new customer orders."}</small></span></label>
      <div className="owner-profile-form-actions"><button className="owner-primary" disabled={busy}>{busy ? "Saving profile…" : "Save profile"}</button></div>
    </form>
  </section>;
}

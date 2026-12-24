"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { InteractiveLocationMap, type SelectedMapPoint } from "@/components/location/InteractiveLocationMap";
import { apiClient } from "@/services/apiClient";
import "@/components/payouts/payout-ui.css";

export interface RestaurantBranchRecord {
  id: string;
  name: string;
  address: string;
  phone: string;
  deliveryRadiusKm?: number;
  location: { latitude: number; longitude: number } | null;
  isActive: boolean;
}

export function RestaurantBranchesPanel() {
  const [branches, setBranches] = useState<RestaurantBranchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [deliveryRadiusKm, setDeliveryRadiusKm] = useState("5");
  const [branchPin, setBranchPin] = useState<{ latitude: number; longitude: number } | null>(null);

  const loadBranches = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const res = await apiClient.get<{ success: boolean; data: RestaurantBranchRecord[] }>("/api/restaurant-owner/branches", signal);
      setBranches(res.data);
      setError("");
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : "Unable to load branches.");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadBranches(controller.signal);
    return () => controller.abort();
  }, [loadBranches]);

  function openCreateForm() {
    setEditingBranchId(null);
    setName("");
    setAddress("");
    setPhone("");
    setDeliveryRadiusKm("5");
    setBranchPin(null);
    setError("");
    setNotice("");
    setShowForm(true);
  }

  function openEditForm(branch: RestaurantBranchRecord) {
    setEditingBranchId(branch.id);
    setName(branch.name);
    setAddress(branch.address);
    setPhone(branch.phone ?? "");
    setDeliveryRadiusKm(String(Math.min(5, branch.deliveryRadiusKm ?? 5)));
    setBranchPin(branch.location);
    setError("");
    setNotice("");
    setShowForm(true);
  }

  function handleBranchMapChange(next: SelectedMapPoint) {
    setBranchPin({ latitude: next.latitude, longitude: next.longitude });
    if (next.geocoded?.displayName) {
      setAddress(next.geocoded.displayName.slice(0, 300));
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (!branchPin) {
      setError("Please place the branch pin on the map, search an address, or detect GPS before saving.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        name: name.trim(),
        address: address.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        latitude: branchPin.latitude,
        longitude: branchPin.longitude,
        deliveryRadiusKm: Math.max(0.5, Math.min(5, Number(deliveryRadiusKm) || 5)),
        isActive: true
      };
      if (editingBranchId) {
        await apiClient.patch(`/api/restaurant-owner/branches/${encodeURIComponent(editingBranchId)}`, payload);
        setNotice("Branch location and delivery settings updated.");
      } else {
        await apiClient.post("/api/restaurant-owner/branches", payload);
        setNotice("Branch added with independent pin coordinates and radius.");
      }
      setEditingBranchId(null);
      setShowForm(false);
      await loadBranches();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save branch.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(branch: RestaurantBranchRecord) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await apiClient.patch(`/api/restaurant-owner/branches/${encodeURIComponent(branch.id)}`, {
        isActive: !branch.isActive
      });
      await loadBranches();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update branch.");
    } finally {
      setBusy(false);
    }
  }

  async function removeBranch(branchId: string) {
    if (busy || !window.confirm("Remove this branch?")) return;
    setBusy(true);
    setError("");
    try {
      await apiClient.delete(`/api/restaurant-owner/branches/${encodeURIComponent(branchId)}`);
      await loadBranches();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove branch.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="payout-panel csp-inline-d1ce17b43adb" aria-label="Restaurant branches">
      <div className="payout-panel-head">
        <div>
          <span className="payout-eyebrow">MULTI-BRANCH ROUTING</span>
          <h3>Restaurant Branches</h3>
          <p>Each branch keeps its own address, movable map pin, and delivery radius (up to 5 km).</p>
        </div>
        <button
          type="button"
          className="payout-btn-primary"
          onClick={() => (showForm ? setShowForm(false) : openCreateForm())}
        >
          {showForm ? "Cancel" : "+ Add branch"}
        </button>
      </div>

      {error && <p className="payout-msg-error" role="alert">{error}</p>}
      {notice && <p className="payout-msg-success" role="status">{notice}</p>}

      {showForm && (
        <form className="payout-form-grid" onSubmit={(e) => void handleSubmit(e)}>
          <label>
            Branch name
            <input required minLength={2} maxLength={120} placeholder="e.g. DHA Phase 5 Branch" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Branch phone (optional)
            <input maxLength={30} placeholder="+92 300 1234567" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <label className="csp-inline-d7ae553bc555">
            Branch address
            <input required minLength={5} maxLength={300} placeholder="Street, block, area, city" value={address} onChange={(e) => setAddress(e.target.value)} />
          </label>
          <label>
            Delivery radius (0.5–5 km)
            <input
              type="number"
              step="0.5"
              min="0.5"
              max="5"
              value={deliveryRadiusKm}
              onChange={(e) => setDeliveryRadiusKm(e.target.value)}
            />
          </label>
          <div className="csp-inline-d7ae553bc555">
            <InteractiveLocationMap
              value={branchPin}
              radiusKm={Math.max(0.5, Math.min(5, Number(deliveryRadiusKm) || 5))}
              compact
              gpsButtonLabel="Detect Branch GPS"
              searchPlaceholder="Search branch street or plaza"
              pinHint="Move or drag this pin independently of the main restaurant."
              onChange={handleBranchMapChange}
            />
          </div>
          <div className="csp-inline-f6ae60762483">
            <button type="submit" className="payout-btn-primary" disabled={busy || !branchPin}>
              {busy ? "Saving…" : editingBranchId ? "Confirm & Save Branch" : "Confirm & Add Branch"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="csp-inline-e7bbc1ed139d">Loading branches…</p>
      ) : branches.length === 0 ? (
        <p className="csp-inline-e7bbc1ed139d">No additional branches added yet. Main restaurant location is used for orders.</p>
      ) : (
        <div className="payout-accounts-list">
          {branches.map((b) => (
            <div key={b.id} className={`payout-account-row${b.isActive ? " default" : ""}`}>
              <div className="payout-account-meta">
                <strong>
                  {b.name}{" "}
                  <span className={`payout-status-badge ${b.isActive ? "paid" : "rejected"}`}>
                    {b.isActive ? "Active" : "Paused"}
                  </span>
                </strong>
                <small>{b.address}{b.phone ? ` · ${b.phone}` : ""}</small>
                <small>
                  {b.location ? `Pin: ${b.location.latitude.toFixed(5)}, ${b.location.longitude.toFixed(5)}` : "Pin not set"}
                  {` · Radius: ${b.deliveryRadiusKm ?? 5} km`}
                </small>
              </div>
              <div className="payout-account-actions">
                <button type="button" className="payout-btn-secondary" disabled={busy} onClick={() => openEditForm(b)}>
                  Edit Pin
                </button>
                <button type="button" className="payout-btn-secondary" disabled={busy} onClick={() => void toggleActive(b)}>
                  {b.isActive ? "Pause" : "Activate"}
                </button>
                <button type="button" className="payout-btn-danger" disabled={busy} onClick={() => void removeBranch(b.id)}>
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

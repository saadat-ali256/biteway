"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiClient } from "@/services/apiClient";
import "@/components/payouts/payout-ui.css";

export interface RestaurantBranchRecord {
  id: string;
  name: string;
  address: string;
  phone: string;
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

  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");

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

  function useCurrentGps() {
    if (typeof window === "undefined" || !navigator.geolocation) {
      setError("Geolocation is unavailable in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude.toFixed(6));
        setLongitude(pos.coords.longitude.toFixed(6));
        setNotice("Branch GPS coordinates captured.");
        setError("");
      },
      () => setError("Unable to read GPS coordinates. You can enter latitude and longitude manually."),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function handleAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const hasCoords = latitude.trim() !== "" && longitude.trim() !== "";
      await apiClient.post("/api/restaurant-owner/branches", {
        name: name.trim(),
        address: address.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(hasCoords ? { latitude: Number(latitude), longitude: Number(longitude) } : {}),
        isActive: true
      });
      setName("");
      setAddress("");
      setPhone("");
      setLatitude("");
      setLongitude("");
      setShowForm(false);
      setNotice("Branch added. Nearest-branch order routing is active.");
      await loadBranches();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add branch.");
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
    <section className="payout-panel" aria-label="Restaurant branches" style={{ marginTop: 16 }}>
      <div className="payout-panel-head">
        <div>
          <span className="payout-eyebrow">MULTI-BRANCH ROUTING</span>
          <h3>Restaurant Branches</h3>
          <p>Add multiple branches with GPS coordinates. Orders automatically route to the branch closest to the customer.</p>
        </div>
        <button type="button" className="payout-btn-primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Cancel" : "+ Add branch"}
        </button>
      </div>

      {error && <p className="payout-msg-error" role="alert">{error}</p>}
      {notice && <p className="payout-msg-success" role="status">{notice}</p>}

      {showForm && (
        <form className="payout-form-grid" onSubmit={(e) => void handleAdd(e)}>
          <label>
            Branch name
            <input required minLength={2} maxLength={120} placeholder="e.g. DHA Phase 5 Branch" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Branch phone (optional)
            <input maxLength={30} placeholder="+92 300 1234567" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <label style={{ gridColumn: "1 / -1" }}>
            Branch address
            <input required minLength={5} maxLength={300} placeholder="Street, block, area, city" value={address} onChange={(e) => setAddress(e.target.value)} />
          </label>
          <label>
            Latitude (for nearest-order matching)
            <input type="number" step="any" placeholder="31.5204" value={latitude} onChange={(e) => setLatitude(e.target.value)} />
          </label>
          <label>
            Longitude
            <input type="number" step="any" placeholder="74.3587" value={longitude} onChange={(e) => setLongitude(e.target.value)} />
          </label>
          <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="payout-btn-secondary" onClick={useCurrentGps}>
              Use current GPS location
            </button>
            <button type="submit" className="payout-btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save branch"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p style={{ margin: 0, color: "#5c7572", fontSize: 13 }}>Loading branches…</p>
      ) : branches.length === 0 ? (
        <p style={{ margin: 0, color: "#5c7572", fontSize: 13 }}>No additional branches added yet. Main restaurant address is used for all orders.</p>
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
                  {b.location ? `GPS: ${b.location.latitude.toFixed(4)}, ${b.location.longitude.toFixed(4)}` : "GPS not set"}
                </small>
              </div>
              <div className="payout-account-actions">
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

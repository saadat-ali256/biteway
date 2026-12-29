"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MapPin } from "lucide-react";
import { CustomerStateBanner, SkeletonOrderList } from "@/components/loading/CustomerSkeletons";
import {
  createAddress,
  deleteAddress,
  listAddresses,
  setDefaultAddress,
  updateAddress,
  type CustomerAddress,
  type CustomerAddressInput
} from "@/services/addressService";

const EMPTY_FORM: CustomerAddressInput = {
  label: "HOME",
  customLabel: "",
  recipientName: "",
  phone: "",
  country: "",
  city: "",
  area: "",
  streetAddress: "",
  building: "",
  apartment: "",
  postalCode: "",
  deliveryInstructions: "",
  isDefault: false
};

function addressHeading(address: CustomerAddress): string {
  if (address.label === "CUSTOM" && address.customLabel) return address.customLabel;
  return address.label.charAt(0) + address.label.slice(1).toLowerCase();
}

export function SavedAddressesSection() {
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CustomerAddressInput>(EMPTY_FORM);

  const refreshAddresses = useCallback(async () => {
    setLoadError("");
    setLoading(true);
    try {
      setAddresses(await listAddresses());
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Unable to load saved addresses.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAddresses();
  }, [refreshAddresses]);

  function openNewForm() {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, isDefault: addresses.length === 0 });
    setFormOpen(true);
    setActionError("");
    setNotice("");
  }

  function openEditForm(addr: CustomerAddress) {
    setEditingId(addr.id);
    setForm({
      label: addr.label,
      customLabel: addr.customLabel ?? "",
      recipientName: addr.recipientName,
      phone: addr.phone,
      country: addr.country ?? "",
      city: addr.city ?? "",
      area: addr.area ?? "",
      streetAddress: addr.streetAddress,
      building: addr.building ?? "",
      apartment: addr.apartment ?? "",
      postalCode: addr.postalCode ?? "",
      deliveryInstructions: addr.deliveryInstructions ?? "",
      isDefault: addr.isDefault
    });
    setFormOpen(true);
    setActionError("");
    setNotice("");
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setActionError("");
    setNotice("");
    const payload: CustomerAddressInput = {
      label: form.label,
      ...(form.label === "CUSTOM" && form.customLabel?.trim() ? { customLabel: form.customLabel.trim() } : {}),
      recipientName: form.recipientName.trim(),
      phone: form.phone.trim(),
      ...(form.country?.trim() ? { country: form.country.trim() } : {}),
      ...(form.city?.trim() ? { city: form.city.trim() } : {}),
      ...(form.area?.trim() ? { area: form.area.trim() } : {}),
      streetAddress: form.streetAddress.trim(),
      ...(form.building?.trim() ? { building: form.building.trim() } : {}),
      ...(form.apartment?.trim() ? { apartment: form.apartment.trim() } : {}),
      ...(form.postalCode?.trim() ? { postalCode: form.postalCode.trim() } : {}),
      ...(form.deliveryInstructions?.trim() ? { deliveryInstructions: form.deliveryInstructions.trim() } : {}),
      isDefault: form.isDefault
    };
    try {
      if (editingId) {
        await updateAddress(editingId, payload);
        setNotice("Delivery address updated.");
      } else {
        await createAddress(payload);
        setNotice("New delivery address saved.");
      }
      setFormOpen(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
      await refreshAddresses();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to save delivery address.");
    } finally {
      setSaving(false);
    }
  }

  async function handleMakeDefault(id: string) {
    if (busyId) return;
    setBusyId(id);
    setActionError("");
    setNotice("");
    try {
      await setDefaultAddress(id);
      await refreshAddresses();
      setNotice("Default delivery address updated.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to update default address.");
    } finally {
      setBusyId("");
    }
  }

  async function handleDelete(id: string) {
    if (busyId) return;
    setBusyId(id);
    setActionError("");
    setNotice("");
    try {
      await deleteAddress(id);
      setConfirmDeleteId("");
      await refreshAddresses();
      setNotice("Saved address removed.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Unable to delete this address.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="account-addresses" aria-labelledby="saved-addresses-title">
      <div className="account-address-heading">
        <h2 id="saved-addresses-title">Saved delivery addresses</h2>
        <span>{addresses.length} saved</span>
        <button
          type="button"
          className="account-address-add"
          onClick={() => (formOpen ? setFormOpen(false) : openNewForm())}
        >
          {formOpen ? "Close form" : "Add address"}
        </button>
      </div>
      <p className="account-address-empty">
        Manage your saved drop-off addresses for faster checkout. Exact delivery eligibility is checked at checkout.
      </p>

      {loading && <SkeletonOrderList count={2} />}
      {!loading && loadError && (
        <CustomerStateBanner
          title="Saved addresses could not be loaded"
          message={loadError}
          onRetry={() => void refreshAddresses()}
        />
      )}
      {actionError && <p className="auth-message error" role="alert">{actionError}</p>}
      {notice && <p className="account-card-notice" role="status">{notice}</p>}

      {!loading && !loadError && addresses.length === 0 && !formOpen && (
        <p className="account-address-empty">No saved addresses yet. Add your home or work address for quick checkout.</p>
      )}

      {!loading && addresses.map((addr) => (
        <article className="account-address-card" key={addr.id}>
          <div>
            <strong>
              <MapPin size={14} aria-hidden="true" /> {addressHeading(addr)}
            </strong>
            {addr.isDefault && <span>DEFAULT</span>}
            <p>
              {addr.recipientName} · {addr.phone}
              <br />
              {[addr.streetAddress, addr.building, addr.apartment, addr.area, addr.city, addr.postalCode].filter(Boolean).join(", ")}
            </p>
            {addr.deliveryInstructions && <small>Note: {addr.deliveryInstructions}</small>}
          </div>
          <div className="account-address-actions">
            {!addr.isDefault && (
              <button type="button" disabled={busyId !== ""} onClick={() => void handleMakeDefault(addr.id)}>
                {busyId === addr.id ? "Updating…" : "Set default"}
              </button>
            )}
            <button type="button" disabled={busyId !== ""} onClick={() => openEditForm(addr)}>Edit</button>
            {confirmDeleteId === addr.id ? (
              <>
                <button type="button" disabled={busyId !== ""} onClick={() => void handleDelete(addr.id)}>
                  {busyId === addr.id ? "Removing…" : "Confirm delete"}
                </button>
                <button type="button" disabled={busyId !== ""} onClick={() => setConfirmDeleteId("")}>Cancel</button>
              </>
            ) : (
              <button type="button" disabled={busyId !== ""} onClick={() => setConfirmDeleteId(addr.id)}>Remove</button>
            )}
          </div>
        </article>
      ))}

      {formOpen && (
        <form className="account-address-form" onSubmit={(event) => void handleSave(event)}>
          <h3>{editingId ? "Edit delivery address" : "Add delivery address"}</h3>
          <div className="account-address-fields">
            <label>
              Label
              <select
                value={form.label}
                onChange={(e) => setForm((prev) => ({ ...prev, label: e.target.value as CustomerAddressInput["label"] }))}
              >
                <option value="HOME">Home</option>
                <option value="WORK">Work</option>
                <option value="CUSTOM">Custom</option>
              </select>
            </label>
            {form.label === "CUSTOM" && (
              <label>
                Custom label
                <input
                  value={form.customLabel ?? ""}
                  onChange={(e) => setForm((prev) => ({ ...prev, customLabel: e.target.value }))}
                  maxLength={40}
                  required
                  placeholder="e.g. Parents' house"
                />
              </label>
            )}
            <label>
              Recipient name
              <input
                value={form.recipientName}
                onChange={(e) => setForm((prev) => ({ ...prev, recipientName: e.target.value }))}
                minLength={2}
                maxLength={80}
                required
              />
            </label>
            <label>
              Phone number
              <input
                value={form.phone}
                onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value }))}
                minLength={7}
                maxLength={25}
                required
              />
            </label>
            <label>
              Street address
              <input
                value={form.streetAddress}
                onChange={(e) => setForm((prev) => ({ ...prev, streetAddress: e.target.value }))}
                minLength={4}
                maxLength={200}
                required
              />
            </label>
            <label>
              Area / neighborhood
              <input
                value={form.area ?? ""}
                onChange={(e) => setForm((prev) => ({ ...prev, area: e.target.value }))}
                maxLength={100}
              />
            </label>
            <label>
              City
              <input
                value={form.city ?? ""}
                onChange={(e) => setForm((prev) => ({ ...prev, city: e.target.value }))}
                maxLength={80}
              />
            </label>
            <label>
              Building / house
              <input
                value={form.building ?? ""}
                onChange={(e) => setForm((prev) => ({ ...prev, building: e.target.value }))}
                maxLength={80}
              />
            </label>
            <label>
              Apartment / floor
              <input
                value={form.apartment ?? ""}
                onChange={(e) => setForm((prev) => ({ ...prev, apartment: e.target.value }))}
                maxLength={60}
              />
            </label>
            <label>
              Postal code
              <input
                value={form.postalCode ?? ""}
                onChange={(e) => setForm((prev) => ({ ...prev, postalCode: e.target.value }))}
                maxLength={20}
              />
            </label>
            <label>
              Delivery instructions
              <textarea
                value={form.deliveryInstructions ?? ""}
                onChange={(e) => setForm((prev) => ({ ...prev, deliveryInstructions: e.target.value }))}
                maxLength={300}
                placeholder="Gate code, landmark, leave at door…"
              />
            </label>
            <label className="account-address-default">
              <input
                type="checkbox"
                checked={form.isDefault}
                onChange={(e) => setForm((prev) => ({ ...prev, isDefault: e.target.checked }))}
              />
              Set as default delivery address
            </label>
          </div>
          <button type="submit" className="auth-submit" disabled={saving}>
            {saving ? "Saving…" : editingId ? "Update address" : "Save address"}
          </button>
        </form>
      )}
    </section>
  );
}

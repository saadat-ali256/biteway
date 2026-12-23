"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Eye, Plus, Trash2 } from "lucide-react";
import {
  createAdminManagedCustomizationGroup,
  createOwnedCustomizationGroup,
  deleteOwnedCustomizationGroup,
  getAdminManagedCustomizationGroups,
  getAdminRestaurantMenu,
  getOwnedCustomizationGroups,
  getOwnedMenu,
  updateAdminManagedCustomizationGroup,
  updateOwnedCustomizationGroup,
  type OwnerCustomizationGroup,
  type OwnerCustomizationGroupInput,
  type OwnerMenuItem
} from "@/services/restaurantOperationsService";
import { RestaurantMenuItemDialog } from "@/components/restaurant/RestaurantMenuItemDialog";
import type { CustomizationCategoryType, PublicCustomizationGroup, RestaurantMenu } from "@/types/api";
import "@/components/restaurant/customization-ui.css";

const CATEGORY_OPTIONS: Array<{ value: CustomizationCategoryType; label: string }> = [
  { value: "SIZE_VARIANT", label: "Sizes & Variants" },
  { value: "TOPPING", label: "Extra Toppings" },
  { value: "SAUCE", label: "Sauces & Dips" },
  { value: "EXTRA_INGREDIENT", label: "Extra Ingredients" },
  { value: "INGREDIENT_REMOVAL", label: "Ingredient Removals" },
  { value: "PREPARATION", label: "Preparation Preferences" },
  { value: "SPICE_LEVEL", label: "Spice Levels" },
  { value: "DRINK", label: "Drink Customization" },
  { value: "SIDE_ITEM", label: "Side Items" },
  { value: "CUSTOM", label: "Custom Options" }
];

type OptionDraft = {
  id?: string;
  name: string;
  description: string;
  priceDollars: string;
  isDefault: boolean;
  isAvailable: boolean;
  isActive: boolean;
};

type GroupForm = {
  name: string;
  description: string;
  categoryType: CustomizationCategoryType;
  selectionType: "SINGLE" | "MULTI";
  isRequired: boolean;
  minSelections: string;
  maxSelections: string;
  displayOrder: string;
  isActive: boolean;
  options: OptionDraft[];
  menuItemIds: string[];
};

const EMPTY_OPTION: OptionDraft = {
  name: "",
  description: "",
  priceDollars: "0.00",
  isDefault: false,
  isAvailable: true,
  isActive: true
};

const EMPTY_GROUP_FORM: GroupForm = {
  name: "",
  description: "",
  categoryType: "CUSTOM",
  selectionType: "MULTI",
  isRequired: false,
  minSelections: "0",
  maxSelections: "3",
  displayOrder: "0",
  isActive: true,
  options: [{ ...EMPTY_OPTION }],
  menuItemIds: []
};

const TEMPLATES: Array<{ label: string; preset: Omit<GroupForm, "menuItemIds"> }> = [
  {
    label: "Burger Size",
    preset: {
      name: "Choose Size",
      description: "Pick your burger size",
      categoryType: "SIZE_VARIANT",
      selectionType: "SINGLE",
      isRequired: true,
      minSelections: "1",
      maxSelections: "1",
      displayOrder: "1",
      isActive: true,
      options: [
        { name: "Regular", description: "", priceDollars: "0.00", isDefault: true, isAvailable: true, isActive: true },
        { name: "Large", description: "", priceDollars: "1.00", isDefault: false, isAvailable: true, isActive: true },
        { name: "Jumbo", description: "", priceDollars: "2.25", isDefault: false, isAvailable: true, isActive: true }
      ]
    }
  },
  {
    label: "Extra Toppings",
    preset: {
      name: "Extra Toppings",
      description: "Customize your dish with extra toppings",
      categoryType: "TOPPING",
      selectionType: "MULTI",
      isRequired: false,
      minSelections: "0",
      maxSelections: "4",
      displayOrder: "2",
      isActive: true,
      options: [
        { name: "Extra Cheese", description: "", priceDollars: "0.80", isDefault: false, isAvailable: true, isActive: true },
        { name: "Extra Patty", description: "", priceDollars: "1.80", isDefault: false, isAvailable: true, isActive: true },
        { name: "Jalapeños", description: "", priceDollars: "0.40", isDefault: false, isAvailable: true, isActive: true },
        { name: "Pickles", description: "", priceDollars: "0.30", isDefault: false, isAvailable: true, isActive: true }
      ]
    }
  },
  {
    label: "Sauces & Dips",
    preset: {
      name: "Choose Sauces",
      description: "Pick up to 3 sauces",
      categoryType: "SAUCE",
      selectionType: "MULTI",
      isRequired: false,
      minSelections: "0",
      maxSelections: "3",
      displayOrder: "3",
      isActive: true,
      options: [
        { name: "Garlic Mayo", description: "", priceDollars: "0.00", isDefault: true, isAvailable: true, isActive: true },
        { name: "BBQ Sauce", description: "", priceDollars: "0.00", isDefault: false, isAvailable: true, isActive: true },
        { name: "Chipotle Dip", description: "", priceDollars: "0.50", isDefault: false, isAvailable: true, isActive: true }
      ]
    }
  },
  {
    label: "Spice Level",
    preset: {
      name: "Choose Spice Level",
      description: "Required spice preference",
      categoryType: "SPICE_LEVEL",
      selectionType: "SINGLE",
      isRequired: true,
      minSelections: "1",
      maxSelections: "1",
      displayOrder: "4",
      isActive: true,
      options: [
        { name: "Mild", description: "", priceDollars: "0.00", isDefault: false, isAvailable: true, isActive: true },
        { name: "Medium", description: "", priceDollars: "0.00", isDefault: true, isAvailable: true, isActive: true },
        { name: "Spicy", description: "", priceDollars: "0.00", isDefault: false, isAvailable: true, isActive: true }
      ]
    }
  }
];

function money(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function parseCents(raw: string): number {
  const clean = raw.trim();
  if (!/^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.test(clean)) return NaN;
  const [whole, frac = ""] = clean.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

export function MenuCustomizationsPanel({ adminRestaurantId }: { adminRestaurantId?: string }) {
  const [groups, setGroups] = useState<OwnerCustomizationGroup[]>([]);
  const [menuItems, setMenuItems] = useState<OwnerMenuItem[]>([]);
  const [restaurantInfo, setRestaurantInfo] = useState<{ id: string; name: string }>({ id: "", name: "Restaurant" });
  const [editingGroupId, setEditingGroupId] = useState("");
  const [form, setForm] = useState<GroupForm>(EMPTY_GROUP_FORM);
  const [groupSearch, setGroupSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [productSearch, setProductSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [livePreviewSelectedIds, setLivePreviewSelectedIds] = useState<string[]>([]);

  const loadData = useCallback(async () => {
    const [groupRes, menuRes] = await Promise.all([
      adminRestaurantId ? getAdminManagedCustomizationGroups(adminRestaurantId) : getOwnedCustomizationGroups(),
      adminRestaurantId ? getAdminRestaurantMenu(adminRestaurantId) : getOwnedMenu()
    ]);
    setGroups(groupRes.groups);
    setMenuItems(menuRes.items);
    setRestaurantInfo({ id: menuRes.restaurant.id, name: menuRes.restaurant.name });
  }, [adminRestaurantId]);

  useEffect(() => {
    loadData()
      .catch((e) => setError(e instanceof Error ? e.message : "Unable to load customization groups."))
      .finally(() => setLoading(false));
  }, [loadData]);

  function startEdit(group: OwnerCustomizationGroup) {
    setEditingGroupId(group.id);
    setError("");
    setSuccess("");
    setForm({
      name: group.name,
      description: group.description,
      categoryType: group.categoryType,
      selectionType: group.selectionType,
      isRequired: group.isRequired,
      minSelections: String(group.minSelections),
      maxSelections: String(group.maxSelections),
      displayOrder: String(group.displayOrder),
      isActive: group.isActive,
      menuItemIds: group.attachedMenuItemIds,
      options: group.options.map((opt) => ({
        id: opt.id,
        name: opt.name,
        description: opt.description,
        priceDollars: (opt.priceCents / 100).toFixed(2),
        isDefault: opt.isDefault,
        isAvailable: opt.isAvailable,
        isActive: opt.isActive
      }))
    });
  }

  function resetForm() {
    setEditingGroupId("");
    setForm(EMPTY_GROUP_FORM);
  }

  function moveOption(index: number, delta: -1 | 1) {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= form.options.length) return;
    const copy = [...form.options];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIndex, 0, item);
    setForm((prev) => ({ ...prev, options: copy }));
  }

  async function saveGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (!form.name.trim()) {
      setError("Enter a group name.");
      return;
    }
    if (form.options.length === 0) {
      setError("Add at least one option to this customization group.");
      return;
    }
    const builtOptions: OwnerCustomizationGroupInput["options"] = [];
    for (let i = 0; i < form.options.length; i += 1) {
      const opt = form.options[i];
      const cents = parseCents(opt.priceDollars);
      if (!opt.name.trim() || !Number.isSafeInteger(cents) || cents < 0) {
        setError(`Option #${i + 1} needs a valid name and non-negative USD price (0.00 for free).`);
        return;
      }
      builtOptions.push({
        ...(opt.id ? { id: opt.id } : {}),
        name: opt.name.trim(),
        description: opt.description.trim(),
        priceCents: cents,
        isDefault: opt.isDefault,
        isAvailable: opt.isAvailable,
        isActive: opt.isActive,
        displayOrder: i
      });
    }

    const minSel = Math.max(0, Math.round(Number(form.minSelections) || 0));
    const maxSel = form.selectionType === "SINGLE" ? 1 : Math.max(1, Math.round(Number(form.maxSelections) || 1));
    const effMin = form.isRequired ? Math.max(1, minSel) : minSel;
    if (effMin > maxSel) {
      setError("Minimum selections cannot exceed maximum selections.");
      return;
    }

    const payload: OwnerCustomizationGroupInput = {
      name: form.name.trim(),
      description: form.description.trim(),
      categoryType: form.categoryType,
      selectionType: form.selectionType,
      isRequired: form.isRequired,
      minSelections: effMin,
      maxSelections: maxSel,
      displayOrder: Math.max(0, Math.round(Number(form.displayOrder) || 0)),
      isActive: form.isActive,
      menuItemIds: form.menuItemIds,
      options: builtOptions
    };

    setBusy(true);
    try {
      if (editingGroupId) {
        if (adminRestaurantId) await updateAdminManagedCustomizationGroup(adminRestaurantId, editingGroupId, payload);
        else await updateOwnedCustomizationGroup(editingGroupId, payload);
        setSuccess(`Saved "${payload.name}" and synced product assignments.`);
      } else {
        if (adminRestaurantId) await createAdminManagedCustomizationGroup(adminRestaurantId, payload);
        else await createOwnedCustomizationGroup(payload);
        setSuccess(`Created "${payload.name}" and attached it to ${payload.menuItemIds?.length ?? 0} product(s).`);
      }
      resetForm();
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save customization group.");
    } finally {
      setBusy(false);
    }
  }

  async function removeGroup(group: OwnerCustomizationGroup) {
    if (adminRestaurantId) return;
    if (!window.confirm(`Delete "${group.name}"? This detaches it from all menu items.`)) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await deleteOwnedCustomizationGroup(group.id);
      if (editingGroupId === group.id) resetForm();
      await loadData();
      setSuccess(`Deleted customization group "${group.name}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to delete customization group.");
    } finally {
      setBusy(false);
    }
  }

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    return groups.filter((group) => {
      if (categoryFilter !== "ALL" && group.categoryType !== categoryFilter) return false;
      if (!q) return true;
      return (
        group.name.toLowerCase().includes(q) ||
        group.options.some((opt) => opt.name.toLowerCase().includes(q)) ||
        group.attachedMenuItems.some((m) => m.name.toLowerCase().includes(q))
      );
    });
  }, [categoryFilter, groupSearch, groups]);

  const filteredMenuItems = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return menuItems.filter((m) => !q || m.name.toLowerCase().includes(q) || m.category.toLowerCase().includes(q));
  }, [menuItems, productSearch]);

  const previewGroup: PublicCustomizationGroup = useMemo(() => ({
    id: editingGroupId || "preview-group",
    name: form.name.trim() || "Preview Group",
    description: form.description.trim(),
    categoryType: form.categoryType,
    selectionType: form.selectionType,
    isRequired: form.isRequired,
    minSelections: form.isRequired ? Math.max(1, Number(form.minSelections) || 1) : Number(form.minSelections) || 0,
    maxSelections: form.selectionType === "SINGLE" ? 1 : Math.max(1, Number(form.maxSelections) || 1),
    displayOrder: Number(form.displayOrder) || 0,
    options: form.options
      .filter((o) => o.isActive && o.name.trim())
      .map((o, idx) => ({
        id: o.id || `opt-${idx}`,
        name: o.name.trim(),
        description: o.description.trim(),
        priceCents: Number.isFinite(parseCents(o.priceDollars)) ? parseCents(o.priceDollars) : 0,
        isDefault: o.isDefault,
        isAvailable: o.isAvailable,
        displayOrder: idx
      }))
  }), [editingGroupId, form]);

  const previewProduct = useMemo(() => {
    const attached = menuItems.find((item) => form.menuItemIds.includes(item.id)) ?? menuItems[0];
    return {
      id: attached?.id ?? "preview-item",
      name: attached?.name ?? "Sample Dish",
      description: attached?.description ?? "Preview how customers select variants, add-ons, and see live prices.",
      category: attached?.category ?? "Menu",
      price: attached?.price ?? 650,
      isAvailable: true,
      customizationGroups: previewGroup.options.length ? [previewGroup] : [],
      isCustomizable: previewGroup.options.length > 0,
      imageUrl: attached?.imageUrl ?? null,
      selectedOptions: [] as never[]
    };
  }, [form.menuItemIds, menuItems, previewGroup]);

  const previewMenu: RestaurantMenu = useMemo(() => ({
    restaurant: {
      id: restaurantInfo.id || "preview-rest",
      name: restaurantInfo.name || "Restaurant",
      description: null,
      address: "",
      cuisineCategory: null,
      operatingHours: null,
      status: "APPROVED",
      isAvailable: true,
      logoUrl: null,
      coverImageUrl: null
    },
    items: [previewProduct]
  }), [previewProduct, restaurantInfo]);

  if (loading) return <section className="owner-operations"><p role="status">Loading menu customizations…</p></section>;

  return (
    <section className="owner-operations">
      <div className="owner-operations-heading">
        <div>
          <span>MENU CUSTOMIZATIONS &amp; ADD-ONS</span>
          <h2>Customization Groups, Variants &amp; Add-ons</h2>
        </div>
        <button
          type="button"
          className="owner-action-pill"
          disabled={previewGroup.options.length === 0}
          onClick={() => setPreviewing(true)}
        >
          <Eye size={14} style={{ marginRight: 5 }} /> Preview customer modal
        </button>
      </div>

      {error && <p className="owner-operations-error" role="alert">{error}</p>}
      {success && <p className="owner-operations-success" role="status">{success}</p>}

      <div className="bw-cust-badges" aria-label="Starter customization templates">
        {TEMPLATES.map((tpl) => (
          <button
            key={tpl.label}
            type="button"
            className="owner-action-pill"
            disabled={busy}
            onClick={() => {
              setEditingGroupId("");
              setForm((prev) => ({ ...tpl.preset, menuItemIds: prev.menuItemIds }));
            }}
          >
            + Template: {tpl.label}
          </button>
        ))}
      </div>

      <div className="bw-builder-layout">
        <form className="bw-builder-card owner-menu-form" onSubmit={(e) => void saveGroup(e)}>
          <h3>{editingGroupId ? "Edit customization group" : "Create customization group"}</h3>

          <label>
            Group name
            <input
              required
              maxLength={80}
              placeholder="e.g. Choose Size, Extra Toppings, Sauces"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>

          <label>
            Description (optional)
            <input
              maxLength={300}
              placeholder="Helpful note shown to customers"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </label>

          <div className="bw-builder-grid-2">
            <label>
              Category
              <select
                value={form.categoryType}
                onChange={(e) => setForm({ ...form, categoryType: e.target.value as CustomizationCategoryType })}
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </label>

            <label>
              Selection mode
              <select
                value={form.selectionType}
                onChange={(e) => {
                  const sel = e.target.value as "SINGLE" | "MULTI";
                  setForm((prev) => ({
                    ...prev,
                    selectionType: sel,
                    maxSelections: sel === "SINGLE" ? "1" : prev.maxSelections === "1" ? "3" : prev.maxSelections
                  }));
                }}
              >
                <option value="SINGLE">Single-select (Radio)</option>
                <option value="MULTI">Multi-select (Checkbox)</option>
              </select>
            </label>
          </div>

          <div className="bw-builder-grid-2">
            <label>
              Minimum selections
              <input
                type="number"
                min={0}
                max={50}
                value={form.minSelections}
                onChange={(e) => setForm({ ...form, minSelections: e.target.value })}
              />
            </label>
            <label>
              Maximum selections
              <input
                type="number"
                min={1}
                max={50}
                disabled={form.selectionType === "SINGLE"}
                value={form.selectionType === "SINGLE" ? "1" : form.maxSelections}
                onChange={(e) => setForm({ ...form, maxSelections: e.target.value })}
              />
            </label>
          </div>

          <div className="bw-builder-grid-2">
            <label>
              Display order
              <input
                type="number"
                min={0}
                value={form.displayOrder}
                onChange={(e) => setForm({ ...form, displayOrder: e.target.value })}
              />
            </label>
            <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 6 }}>
              <label style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <input
                  type="checkbox"
                  checked={form.isRequired}
                  onChange={(e) => setForm((prev) => ({
                    ...prev,
                    isRequired: e.target.checked,
                    minSelections: e.target.checked && Number(prev.minSelections) < 1 ? "1" : prev.minSelections
                  }))}
                />
                <span>Required selection</span>
              </label>
              <label style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />
                <span>Group active for customers</span>
              </label>
            </div>
          </div>

          <div>
            <div className="owner-operations-heading" style={{ marginBottom: 8 }}>
              <strong>Options ({form.options.length})</strong>
              <button
                type="button"
                className="owner-action-pill"
                onClick={() => setForm((prev) => ({ ...prev, options: [...prev.options, { ...EMPTY_OPTION }] }))}
              >
                <Plus size={14} /> Add option
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {form.options.map((opt, index) => (
                <div key={opt.id ?? `new-${index}`} className="bw-builder-option-row">
                  <div className="bw-builder-grid-2">
                    <label>
                      Option name
                      <input
                        required
                        maxLength={80}
                        placeholder="e.g. Extra Cheese"
                        value={opt.name}
                        onChange={(e) => {
                          const next = [...form.options];
                          next[index] = { ...opt, name: e.target.value };
                          setForm({ ...form, options: next });
                        }}
                      />
                    </label>
                    <label>
                      Price USD (0.00 = Free)
                      <input
                        required
                        type="number"
                        min="0"
                        step="0.01"
                        value={opt.priceDollars}
                        onChange={(e) => {
                          const next = [...form.options];
                          next[index] = { ...opt, priceDollars: e.target.value };
                          setForm({ ...form, options: next });
                        }}
                      />
                    </label>
                  </div>
                  <input
                    maxLength={200}
                    placeholder="Option description (optional)"
                    value={opt.description}
                    onChange={(e) => {
                      const next = [...form.options];
                      next[index] = { ...opt, description: e.target.value };
                      setForm({ ...form, options: next });
                    }}
                  />
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                      <label style={{ flexDirection: "row", alignItems: "center", gap: 5, fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={opt.isDefault}
                          onChange={(e) => {
                            const next = form.options.map((row, idx) =>
                              form.selectionType === "SINGLE" && e.target.checked
                                ? { ...row, isDefault: idx === index }
                                : idx === index
                                  ? { ...row, isDefault: e.target.checked }
                                  : row
                            );
                            setForm({ ...form, options: next });
                          }}
                        />
                        Default
                      </label>
                      <label style={{ flexDirection: "row", alignItems: "center", gap: 5, fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={opt.isAvailable}
                          onChange={(e) => {
                            const next = [...form.options];
                            next[index] = { ...opt, isAvailable: e.target.checked };
                            setForm({ ...form, options: next });
                          }}
                        />
                        In stock
                      </label>
                      <label style={{ flexDirection: "row", alignItems: "center", gap: 5, fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={opt.isActive}
                          onChange={(e) => {
                            const next = [...form.options];
                            next[index] = { ...opt, isActive: e.target.checked };
                            setForm({ ...form, options: next });
                          }}
                        />
                        Enabled
                      </label>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button type="button" className="owner-action-pill" aria-label={`Move ${opt.name || "option"} up`} disabled={index === 0} onClick={() => moveOption(index, -1)}><ArrowUp size={12} /></button>
                      <button type="button" className="owner-action-pill" aria-label={`Move ${opt.name || "option"} down`} disabled={index === form.options.length - 1} onClick={() => moveOption(index, 1)}><ArrowDown size={12} /></button>
                      <button
                        type="button"
                        className="owner-action-pill deactivate"
                        aria-label={`Remove ${opt.name || "option"}`}
                        disabled={form.options.length <= 1}
                        onClick={() => setForm({ ...form, options: form.options.filter((_, idx) => idx !== index) })}
                      ><Trash2 size={12} /></button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="owner-operations-heading" style={{ marginBottom: 6 }}>
              <strong>Attach to products ({form.menuItemIds.length} selected)</strong>
            </div>
            <input
              type="search"
              placeholder="Filter restaurant products…"
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              style={{ marginBottom: 8 }}
            />
            {menuItems.length === 0 ? (
              <p className="owner-category-empty">Add menu items first, or save this reusable group and attach items later.</p>
            ) : (
              <div className="bw-builder-product-grid">
                {filteredMenuItems.map((item) => {
                  const checked = form.menuItemIds.includes(item.id);
                  return (
                    <label key={item.id} className="bw-builder-product-check">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => setForm((prev) => ({
                          ...prev,
                          menuItemIds: e.target.checked
                            ? [...prev.menuItemIds, item.id]
                            : prev.menuItemIds.filter((id) => id !== item.id)
                        }))}
                      />
                      <span>{item.name} ({money(item.price)})</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="owner-menu-form-actions">
            <button type="submit" className="owner-primary" disabled={busy}>
              {busy ? "Saving…" : editingGroupId ? "Save customization group" : "Create customization group"}
            </button>
            {editingGroupId && (
              <button type="button" onClick={resetForm} disabled={busy}>Cancel</button>
            )}
          </div>
        </form>

        <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
        <section className="bw-builder-card bw-live-preview-box" aria-label="Live customization customer preview">
          <div className="owner-operations-heading" style={{ marginBottom: 4 }}>
            <div>
              <span>LIVE CUSTOMER PREVIEW</span>
              <h3>Interactive preview on menu</h3>
            </div>
            <button
              type="button"
              className="owner-action-pill"
              disabled={previewGroup.options.length === 0}
              onClick={() => setPreviewing(true)}
            >
              <Eye size={14} style={{ marginRight: 5 }} /> Full modal
            </button>
          </div>
          {(() => {
            const activeIds = livePreviewSelectedIds.filter((id) => previewGroup.options.some((o) => o.id === id && o.isAvailable));
            const extraCents = previewGroup.options
              .filter((o) => activeIds.includes(o.id))
              .reduce((sum, o) => sum + o.priceCents, 0);
            const liveUnitCents = previewProduct.price + extraCents;
            const maxAllow = previewGroup.selectionType === "SINGLE" ? 1 : Math.max(1, previewGroup.maxSelections);
            return (
              <div className="bw-live-custom-preview">
                <div className="bw-live-card-top">
                  <strong>{previewProduct.name}</strong>
                  <b>Base {money(previewProduct.price)}</b>
                </div>
                <div className="bw-custom-group" style={{ marginTop: 8 }}>
                  <div className="bw-custom-group-head">
                    <div>
                      <h3 style={{ fontSize: 14 }}>
                        {previewGroup.name}
                        <span className={`bw-chip ${previewGroup.isRequired ? "bw-chip--required" : "bw-chip--optional"}`}>
                          {previewGroup.isRequired ? "Required" : "Optional"}
                        </span>
                      </h3>
                      {previewGroup.description && <p>{previewGroup.description}</p>}
                    </div>
                    <span className="bw-custom-group-rule">
                      {previewGroup.selectionType === "SINGLE" ? "Select 1" : `Up to ${maxAllow}`}
                    </span>
                  </div>
                  {previewGroup.options.length === 0 ? (
                    <small style={{ color: "#64748b" }}>Add at least one option on the left to preview customer choices here.</small>
                  ) : (
                    <div className="bw-custom-options" style={{ gridTemplateColumns: "1fr" }}>
                      {previewGroup.options.map((opt) => {
                        const checked = activeIds.includes(opt.id);
                        return (
                          <label
                            key={opt.id}
                            className={`bw-custom-option${checked ? " is-selected" : ""}${!opt.isAvailable ? " is-disabled" : ""}`}
                          >
                            <span className="bw-custom-option-left">
                              <input
                                type={previewGroup.selectionType === "SINGLE" ? "radio" : "checkbox"}
                                name="bw-live-preview-opt"
                                checked={checked}
                                disabled={!opt.isAvailable}
                                onChange={() => {
                                  if (previewGroup.selectionType === "SINGLE") {
                                    setLivePreviewSelectedIds([opt.id]);
                                  } else {
                                    setLivePreviewSelectedIds((prev) =>
                                      prev.includes(opt.id)
                                        ? prev.filter((id) => id !== opt.id)
                                        : prev.length < maxAllow
                                          ? [...prev, opt.id]
                                          : prev
                                    );
                                  }
                                }}
                              />
                              <span className="bw-custom-option-name">{opt.name}</span>
                            </span>
                            {!opt.isAvailable ? (
                              <span className="bw-custom-option-oos">Out of stock</span>
                            ) : (
                              <span className={`bw-custom-option-price${opt.priceCents === 0 ? " is-free" : ""}`}>
                                {opt.priceCents === 0 ? "Free" : `+${money(opt.priceCents)}`}
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div className="bw-live-preview-total">
                  <span>Live customer total</span>
                  <strong>{money(liveUnitCents)}</strong>
                </div>
              </div>
            );
          })()}
        </section>

        <section className="bw-builder-card">
          <div className="owner-operations-heading">
            <h3>Saved customization groups ({filteredGroups.length})</h3>
          </div>
          <div className="bw-builder-grid-2">
            <input
              type="search"
              aria-label="Search customization groups or options"
              placeholder="Search groups, options, products…"
              value={groupSearch}
              onChange={(e) => setGroupSearch(e.target.value)}
            />
            <select
              aria-label="Filter by customization category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="ALL">All categories</option>
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>

          {filteredGroups.length === 0 ? (
            <p className="owner-category-empty">No customization groups created yet. Use a starter template or create your own on the left.</p>
          ) : (
            <div className="owner-menu-list">
              {filteredGroups.map((group) => (
                <article key={group.id} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                    <div>
                      <strong>{group.name}</strong>
                      <div className="bw-cust-badges">
                        <span className="bw-chip bw-chip--optional">{CATEGORY_OPTIONS.find((c) => c.value === group.categoryType)?.label ?? group.categoryType}</span>
                        <span className={`bw-chip ${group.isRequired ? "bw-chip--required" : "bw-chip--optional"}`}>
                          {group.isRequired ? `Required (${group.minSelections}–${group.maxSelections})` : `Optional (up to ${group.maxSelections})`}
                        </span>
                        {group.adminDisabled ? (
                          <span className="bw-chip" style={{ background: "#fee2e2", color: "#991b1b" }}>Disabled by Admin</span>
                        ) : !group.isActive ? (
                          <span className="bw-chip" style={{ background: "#f1f5f9", color: "#64748b" }}>Inactive</span>
                        ) : null}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      <button type="button" className="owner-action-pill" disabled={busy} onClick={() => startEdit(group)}>Edit</button>
                      {!adminRestaurantId && (
                        <button type="button" className="owner-action-pill deactivate" disabled={busy} onClick={() => void removeGroup(group)}>Delete</button>
                      )}
                    </div>
                  </div>
                  {group.adminDisabledReason && (
                    <small className="owner-operations-error">Admin notice: {group.adminDisabledReason}</small>
                  )}
                  <small style={{ color: "#475569" }}>
                    Options:{" "}
                    {group.options
                      .map((o) => `${o.name} (${o.priceCents === 0 ? "Free" : `+${money(o.priceCents)}`}${!o.isAvailable ? " · Out of stock" : ""}${!o.isActive ? " · Disabled" : ""})`)
                      .join(", ")}
                  </small>
                  <small style={{ color: "#0f766e" }}>
                    Attached products ({group.attachedMenuItems.length}):{" "}
                    {group.attachedMenuItems.length ? group.attachedMenuItems.map((i) => i.name).join(", ") : "None yet"}
                  </small>
                </article>
              ))}
            </div>
          )}
        </section>
        </div>
      </div>

      {previewing && (
        <RestaurantMenuItemDialog
          menu={previewMenu}
          item={previewProduct}
          mode="preview"
          onClose={() => setPreviewing(false)}
        />
      )}
    </section>
  );
}

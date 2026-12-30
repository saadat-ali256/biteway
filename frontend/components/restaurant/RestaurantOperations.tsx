"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  bulkUpdateMenuItems,
  createMenuItem,
  createAdminMenuCategory,
  createAdminMenuItem,
  createMenuCategory,
  cancelAdminRestaurantOrder,
  cancelOwnedOrder,
  deactivateMenuItem,
  getOwnedMenu,
  getAdminRestaurantMenu,
  getAdminRestaurantOrders,
  getOwnedOrders,
  confirmPickupCashCollection,
  updateAdminMenuItem,
  updateMenuItem,
  updateAdminRestaurantOrderStatus,
  updateOwnedOrderStatus
} from "@/services/restaurantOperationsService";
import type { MenuItemInput, OwnerMenuItem, OwnerOrder } from "@/services/restaurantOperationsService";
import { apiAssetUrl } from "@/services/apiClient";
import { AssetImage } from "@/components/common/AssetImage";
import { CancellationDialog } from "@/components/orders/CancellationDialog";
import { OrderItemSnapshotBreakdown } from "@/components/orders/OrderItemSnapshotBreakdown";
import {
  getAdminManagedCustomizationGroups,
  getOwnedCustomizationGroups,
  type OwnerCustomizationGroup
} from "@/services/restaurantOperationsService";
import { Download, Eye, Sparkles } from "lucide-react";
import { RestaurantMenuItemDialog } from "@/components/restaurant/RestaurantMenuItemDialog";
import type { PublicCustomizationGroup, RestaurantMenu, RestaurantMenuItem } from "@/types/api";
import { NOTIFICATION_RECEIVED_EVENT } from "@/services/notificationService";
import type { AppNotification } from "@/services/notificationService";
import { acquireSharedSocket, releaseSharedSocket } from "@/services/socketClient";
import { openLiveChatBox } from "@/services/floatingDockEvents";
import {
  computeOrderConfiguredItemSavings,
  formatConfiguredDiscountPercent,
  formatDiscountWithAmount,
  formatPercentOff,
  summarizeConfiguredDiscounts
} from "@/utils/discount";

type MenuForm = {
  name: string;
  description: string;
  category: string;
  price: string;
  isAvailable: boolean;
  ingredientsText: string;
  allergensText: string;
  cuisineTagsText: string;
  dietaryTagsText: string;
  spiceLevel: "NONE" | "MILD" | "MEDIUM" | "HOT";
  isDeal: boolean;
  discountPercent: string;
  addonsText: string;
  customizationGroupIds: string[];
  image: File | null;
};
const EMPTY_FORM: MenuForm = {
  name: "",
  description: "",
  category: "",
  price: "",
  isAvailable: true,
  ingredientsText: "",
  allergensText: "",
  cuisineTagsText: "",
  dietaryTagsText: "",
  spiceLevel: "NONE",
  isDeal: false,
  discountPercent: "0",
  addonsText: "",
  customizationGroupIds: [],
  image: null
};
const NEXT_ORDER_STATUS: Record<string, string> = { PLACED: "ACCEPTED", ACCEPTED: "PREPARING", PREPARING: "READY" };

type RestaurantOperationsProps = {
  view: "menu" | "orders" | "hidden";
  adminRestaurantId?: string;
  onPendingOrdersChange?: (count: number) => void;
};

function price(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function downloadOrdersCsv(orders: OwnerOrder[]) {
  if (!orders.length) return;
  const csvCell = (value: unknown): string => {
    const raw = value === null || value === undefined ? "" : String(value);
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, "\"\"")}"`;
  };
  const toUsd = (cents: number) => (cents / 100).toFixed(2);
  const headers = [
    "OrderReference", "CreatedAt", "Status", "Type", "Item", "SelectedOptions", "Quantity",
    "UnitPriceUSD", "ItemDiscountPercent", "LineTotalUSD",
    "SubtotalUSD", "DeliveryFeeUSD", "PlatformFeeUSD", "TaxUSD", "DiscountUSD", "TotalUSD",
    "PaymentMethod", "PaymentStatus", "CouponCode"
  ];
  const rows: unknown[][] = orders.flatMap((order) => order.items.length
    ? order.items.map((item) => [
        order.orderReference, order.createdAt, order.status, order.type, item.itemName,
        JSON.stringify(item.selectedOptions), item.quantity, toUsd(item.unitPrice),
        item.discountPercent ?? 0, toUsd(item.lineTotal), toUsd(order.subtotal), toUsd(order.deliveryFee),
        toUsd(order.platformFeeCents ?? 0), toUsd(order.taxCents ?? 0), toUsd(order.discountCents ?? 0),
        toUsd(order.total), order.paymentMethod, order.paymentStatus, order.couponCode ?? ""
      ])
    : [[
        order.orderReference, order.createdAt, order.status, order.type, "", "", 0, "0.00", 0, "0.00",
        toUsd(order.subtotal), toUsd(order.deliveryFee), toUsd(order.platformFeeCents ?? 0),
        toUsd(order.taxCents ?? 0), toUsd(order.discountCents ?? 0), toUsd(order.total),
        order.paymentMethod, order.paymentStatus, order.couponCode ?? ""
      ]]);
  const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "biteway-restaurant-orders.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const MAX_RAW_UPLOAD_BYTES = 4.5 * 1024 * 1024;
const MAX_BASE64_LENGTH = 6_300_000;

function normalizeMenuImageMime(file: File): string {
  const type = file.type.trim().toLowerCase();
  if (type === "image/x-png") return "image/png";
  if (type === "image/jpg" || type === "image/pjpeg") return "image/jpeg";
  if (type === "image/png" || type === "image/jpeg" || type === "image/webp") return type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function safeMenuImageName(name: string, mimeType: string): string {
  const clean = name.trim() || "menu-item.png";
  const ext = mimeType === "image/png" ? ".png" : mimeType === "image/webp" ? ".webp" : ".jpg";
  const normalized = clean.replace(/\.[^.]+$/, "") + ext;
  return normalized.length > 160 ? normalized.slice(-160) : normalized;
}

function fileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") { reject(new Error("Unable to read image file.")); return; }
      resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Unable to read image file."));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Unable to decode image file."));
    };
    img.src = url;
  });
}

async function prepareMenuImagePayload(file: File): Promise<{ fileName: string; mimeType: string; base64: string }> {
  const detectedMime = normalizeMenuImageMime(file);
  const directBase64 = await fileAsBase64(file);
  if (file.size <= MAX_RAW_UPLOAD_BYTES && directBase64.length <= MAX_BASE64_LENGTH) {
    return {
      fileName: safeMenuImageName(file.name, detectedMime),
      mimeType: detectedMime,
      base64: directBase64
    };
  }

  const img = await loadHtmlImage(file);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return {
      fileName: safeMenuImageName(file.name, detectedMime),
      mimeType: detectedMime,
      base64: directBase64
    };
  }

  const maxDimensions = [1600, 1280, 960];
  for (const maxDim of maxDimensions) {
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const candidateFormats: Array<{ mime: string; quality?: number }> = detectedMime === "image/png"
      ? [
          { mime: "image/png" },
          { mime: "image/webp", quality: 0.9 },
          { mime: "image/webp", quality: 0.78 },
          { mime: "image/jpeg", quality: 0.86 }
        ]
      : [
          { mime: detectedMime, quality: 0.88 },
          { mime: "image/webp", quality: 0.82 },
          { mime: "image/jpeg", quality: 0.8 }
        ];

    for (const candidate of candidateFormats) {
      const dataUrl = canvas.toDataURL(candidate.mime, candidate.quality);
      const commaIdx = dataUrl.indexOf(",");
      const encoded = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      const actualMime = dataUrl.slice(5, dataUrl.indexOf(";")) || candidate.mime;
      if (encoded.length > 0 && encoded.length <= MAX_BASE64_LENGTH) {
        return {
          fileName: safeMenuImageName(file.name, actualMime),
          mimeType: actualMime,
          base64: encoded
        };
      }
    }
  }

  return {
    fileName: safeMenuImageName(file.name, detectedMime),
    mimeType: detectedMime,
    base64: directBase64
  };
}

export function RestaurantOperations({ view, adminRestaurantId, onPendingOrdersChange }: RestaurantOperationsProps) {
  const [items, setItems] = useState<OwnerMenuItem[]>([]);
  const [restaurantMeta, setRestaurantMeta] = useState<{ id: string; name: string }>({ id: "", name: "Your Restaurant" });
  const [customizationGroups, setCustomizationGroups] = useState<OwnerCustomizationGroup[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [orders, setOrders] = useState<OwnerOrder[]>([]);
  const [form, setForm] = useState<MenuForm>(EMPTY_FORM);
  const [previewFileUrl, setPreviewFileUrl] = useState<string | null>(null);
  const [modalPreviewOpen, setModalPreviewOpen] = useState(false);
  const [newCategory, setNewCategory] = useState("");
  const [editingId, setEditingId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [movingOrderIds, setMovingOrderIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [cancellationTarget, setCancellationTarget] = useState<OwnerOrder | null>(null);
  const [selectedMenuIds, setSelectedMenuIds] = useState<string[]>([]);
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>("ALL");
  const [prepMinutesDrafts, setPrepMinutesDrafts] = useState<Record<string, string>>({});
  const categoryOptions = Array.from(new Set(items.map((item) => item.category.trim()).filter(Boolean)))
    .sort((left, right) => left.localeCompare(right));

  const loadOrders = useCallback(async () => {
    const restaurantOrders = adminRestaurantId
      ? await getAdminRestaurantOrders(adminRestaurantId)
      : await getOwnedOrders();
    onPendingOrdersChange?.(restaurantOrders.filter((order) => order.status === "PLACED").length);
    setOrders(restaurantOrders);
  }, [adminRestaurantId, onPendingOrdersChange]);

  const reload = useCallback(async () => {
    const [menu, customRes] = await Promise.all([
      adminRestaurantId ? getAdminRestaurantMenu(adminRestaurantId) : getOwnedMenu(),
      (adminRestaurantId ? getAdminManagedCustomizationGroups(adminRestaurantId) : getOwnedCustomizationGroups())
        .catch(() => ({ groups: [] })),
      loadOrders()
    ]);
    setItems(menu.items);
    setCategories(menu.categories);
    setRestaurantMeta({ id: menu.restaurant.id, name: menu.restaurant.name });
    setCustomizationGroups(customRes.groups);
  }, [adminRestaurantId, loadOrders]);

  useEffect(() => {
    if (!form.image) {
      setPreviewFileUrl(null);
      return;
    }
    const url = URL.createObjectURL(form.image);
    setPreviewFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [form.image]);

  const draftPreviewData = useMemo(() => {
    const parsedPrice = Number(form.price);
    const priceCents = Number.isFinite(parsedPrice) && parsedPrice > 0 ? Math.round(parsedPrice * 100) : 0;
    const discountPct = Math.max(0, Math.min(90, Math.round(Number(form.discountPercent) || 0)));
    const effectiveCents = discountPct > 0 ? Math.max(0, priceCents - Math.round((priceCents * discountPct) / 100)) : priceCents;
    const existingImg = editingId ? items.find((i) => i.id === editingId)?.imageUrl ?? null : null;
    const resolvedImgSrc = previewFileUrl ?? (existingImg ? apiAssetUrl(existingImg) : null);

    const attachedGroups: PublicCustomizationGroup[] = customizationGroups
      .filter((g) => form.customizationGroupIds.includes(g.id))
      .map((g) => ({
        id: g.id,
        name: g.name,
        description: g.description,
        categoryType: g.categoryType,
        selectionType: g.selectionType,
        isRequired: g.isRequired,
        minSelections: g.minSelections,
        maxSelections: g.maxSelections,
        displayOrder: g.displayOrder,
        options: g.options
          .filter((o) => o.isActive)
          .map((o) => ({
            id: o.id,
            name: o.name,
            description: o.description,
            priceCents: o.priceCents,
            isDefault: o.isDefault,
            isAvailable: o.isAvailable,
            displayOrder: o.displayOrder
          }))
      }));

    const addons = form.addonsText
      .split(",")
      .map((seg) => seg.trim())
      .filter(Boolean)
      .map((seg) => {
        const [rawName, rawAmt] = seg.split(":");
        const cents = Math.max(0, Math.round((Number(rawAmt) || 0) * 100));
        return { name: (rawName ?? "").trim() || "Extra", priceCents: cents };
      });

    const previewItem: RestaurantMenuItem = {
      id: editingId || "draft-preview-item",
      name: form.name.trim() || "Your New Dish",
      description: form.description.trim() || "Live customer preview updates automatically while you type.",
      category: form.category.trim() || "Menu",
      price: priceCents,
      discountPercent: discountPct,
      isDeal: form.isDeal,
      spiceLevel: form.spiceLevel,
      allergens: form.allergensText.split(",").map((s) => s.trim()).filter(Boolean),
      dietaryTags: form.dietaryTagsText.split(",").map((s) => s.trim()).filter(Boolean),
      isAvailable: form.isAvailable,
      addons,
      customizationGroups: attachedGroups,
      isCustomizable: attachedGroups.length > 0,
      imageUrl: existingImg,
      selectedOptions: []
    };

    const previewMenu: RestaurantMenu = {
      restaurant: {
        id: restaurantMeta.id || "draft-restaurant",
        name: restaurantMeta.name || "Your Restaurant",
        description: null,
        address: "",
        cuisineCategory: null,
        operatingHours: null,
        status: "APPROVED",
        isAvailable: true,
        logoUrl: null,
        coverImageUrl: null
      },
      items: [previewItem]
    };

    return {
      priceCents,
      discountPct,
      effectiveCents,
      resolvedImgSrc,
      attachedGroups,
      previewItem,
      previewMenu
    };
  }, [customizationGroups, editingId, form, items, previewFileUrl, restaurantMeta]);

  useEffect(() => {
    reload().catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Unable to load restaurant operations."))
      .finally(() => setLoading(false));
  }, [reload]);

  useEffect(() => {
    const receiveNotification = (event: Event) => {
      const notification = (event as CustomEvent<AppNotification>).detail;
      if (!notification || notification.type !== "ORDER_PLACED") return;
      loadOrders().catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Unable to refresh incoming orders."));
    };
    window.addEventListener(NOTIFICATION_RECEIVED_EVENT, receiveNotification);
    const socket = acquireSharedSocket();
    const onOrderEvent = () => {
      loadOrders().catch(() => undefined);
    };
    socket.on("restaurant:order-updated", onOrderEvent);
    const poller = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        loadOrders().catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Unable to refresh incoming orders."));
      }
    }, 30_000);
    return () => {
      window.removeEventListener(NOTIFICATION_RECEIVED_EVENT, receiveNotification);
      socket.off("restaurant:order-updated", onOrderEvent);
      releaseSharedSocket();
      window.clearInterval(poller);
    };
  }, [loadOrders]);

  function editItem(item: OwnerMenuItem) {
    setEditingId(item.id);
    setForm({
      name: item.name,
      description: item.description,
      category: item.category,
      price: (item.price / 100).toFixed(2),
      isAvailable: item.isAvailable,
      ingredientsText: (item.ingredients ?? []).join(", "),
      allergensText: (item.allergens ?? []).join(", "),
      cuisineTagsText: (item.cuisineTags ?? []).join(", "),
      dietaryTagsText: (item.dietaryTags ?? []).join(", "),
      spiceLevel: item.spiceLevel ?? "NONE",
      isDeal: item.isDeal === true,
      discountPercent: String(item.discountPercent ?? 0),
      addonsText: (item.addons ?? []).map((a) => `${a.name}:${(a.priceCents / 100).toFixed(2)}`).join(", "),
      customizationGroupIds: item.customizationGroupIds ?? [],
      image: null
    });
    setError("");
    setSuccess("");
  }

  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const category = newCategory.trim();
    if (!category || category.length > 60) {
      setError("Enter a category name between 1 and 60 characters.");
      return;
    }
    if (categories.some((existing) => existing.toLowerCase() === category.toLowerCase())) {
      setError("That category already exists.");
      return;
    }
    setBusy(true); setError(""); setSuccess("");
    try {
      const result = adminRestaurantId
        ? await createAdminMenuCategory(adminRestaurantId, category)
        : await createMenuCategory(category);
      setCategories(result.categories);
      setNewCategory("");
      setSuccess(result.created ? "Category saved. You can now select it for products." : "That category is already available.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to save category.");
    } finally { setBusy(false); }
  }

  async function saveItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const priceMatch = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(form.price);
    const cents = priceMatch ? Number(priceMatch[1]) * 100 + Number((priceMatch[2] ?? "").padEnd(2, "0") || 0) : NaN;
    if (!Number.isSafeInteger(cents) || cents < 0 || !form.name.trim() || !form.category.trim()) {
      setError("Enter a valid item name, category, and price.");
      return;
    }
    setBusy(true); setError(""); setSuccess("");
    try {
      const splitTags = (s: string) => s.split(",").map((v) => v.trim()).filter(Boolean);
      const parsedAddons = form.addonsText
        .split(",")
        .map((chunk) => chunk.trim())
        .filter(Boolean)
        .map((chunk) => {
          const [addonName, addonPriceRaw] = chunk.split(":").map((p) => p.trim());
          const addonCents = Math.round((Number(addonPriceRaw || "0") || 0) * 100);
          return { name: addonName, priceCents: Math.max(0, addonCents) };
        })
        .filter((a) => a.name.length > 0);
      const input: MenuItemInput = {
        name: form.name.trim(), description: form.description.trim(), category: form.category.trim(),
        price: cents, isAvailable: form.isAvailable,
        ingredients: splitTags(form.ingredientsText),
        allergens: splitTags(form.allergensText),
        cuisineTags: splitTags(form.cuisineTagsText),
        dietaryTags: splitTags(form.dietaryTagsText),
        spiceLevel: form.spiceLevel,
        isDeal: form.isDeal,
        discountPercent: Math.max(0, Math.min(90, Math.round(Number(form.discountPercent) || 0))),
        addons: parsedAddons,
        customizationGroupIds: form.customizationGroupIds,
        ...(form.image ? { image: await prepareMenuImagePayload(form.image) } : {})
      };
      if (editingId) {
        if (adminRestaurantId) await updateAdminMenuItem(adminRestaurantId, editingId, input);
        else await updateMenuItem(editingId, input);
      } else if (adminRestaurantId) {
        await createAdminMenuItem(adminRestaurantId, input);
      } else {
        await createMenuItem(input);
      }
      setForm(EMPTY_FORM); setEditingId(""); setSuccess(editingId ? "Menu item updated." : "Menu item added.");
      await reload();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to save menu item.");
    } finally { setBusy(false); }
  }

  async function toggleItemAvailability(item: OwnerMenuItem) {
    const isAvailable = !item.isAvailable;
    setBusy(true); setError(""); setSuccess("");
    try {
      if (adminRestaurantId) await updateAdminMenuItem(adminRestaurantId, item.id, { isAvailable });
      else await updateMenuItem(item.id, { isAvailable });
      await reload();
      setSuccess(`${item.name} is now ${isAvailable ? "available" : "unavailable"}.`);
    }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Unable to update this item's availability."); }
    finally { setBusy(false); }
  }

  async function moveOrder(order: OwnerOrder, status: string) {
    if (movingOrderIds[order.id]) return;
    setMovingOrderIds((current) => ({ ...current, [order.id]: true }));
    setError("");
    setSuccess("");
    try {
      const prepRaw = (prepMinutesDrafts[order.id] ?? "").trim();
      const prepMins = prepRaw ? Number(prepRaw) : undefined;
      const updated = adminRestaurantId
        ? await updateAdminRestaurantOrderStatus(adminRestaurantId, order.id, status)
        : await updateOwnedOrderStatus(order.id, status, prepMins);
      if (updated) {
        setOrders((current) => {
          const next = current.map((entry) => (entry.id === updated.id ? { ...entry, ...updated } : entry));
          onPendingOrdersChange?.(next.filter((entry) => entry.status === "PLACED").length);
          return next;
        });
      } else {
        void loadOrders().catch(() => undefined);
      }
      setSuccess(`Order #${order.orderReference} updated to ${status}.`);
    }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : "Unable to update order."); }
    finally {
      setMovingOrderIds((current) => {
        if (!current[order.id]) return current;
        const { [order.id]: _removed, ...rest } = current;
        return rest;
      });
    }
  }

  async function runBulkAvailability(isAvailable: boolean) {
    if (!selectedMenuIds.length) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      await bulkUpdateMenuItems({ itemIds: selectedMenuIds, isAvailable });
      setSelectedMenuIds([]);
      await reload();
      setSuccess(`Updated ${selectedMenuIds.length} menu item(s).`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Bulk update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function removeMenuItem(item: OwnerMenuItem) {
    if (!window.confirm(`Permanently delete "${item.name}" from your menu?`)) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      await deactivateMenuItem(item.id, true);
      setSelectedMenuIds((prev) => prev.filter((id) => id !== item.id));
      await reload();
      setSuccess(`Deleted ${item.name}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to delete menu item.");
    } finally {
      setBusy(false);
    }
  }

  async function collectPickupCash(order: OwnerOrder) {
    if (
      order.type !== "PICKUP" ||
      order.status !== "READY" ||
      order.paymentMethod !== "COD" ||
      order.collectionStatus !== "OUTSTANDING" ||
      !window.confirm(`Confirm that you received ${price(order.total)} in cash for pickup order #${order.orderReference}?`)
    ) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      const collection = await confirmPickupCashCollection(order.id, order.total);
      setOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, paymentStatus: collection.paymentStatus, collectionStatus: collection.collectionStatus, collectionType: "PICKUP", collectedAt: collection.collectedAt }
        : item));
      setSuccess(`Cash collection for pickup order #${order.orderReference} was recorded.`);
      await reload();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to confirm pickup cash collection.");
    } finally { setBusy(false); }
  }

  async function cancelOrder(reason: string, confirmed: boolean) {
    const order = cancellationTarget;
    const adminReadyPickupCancellation = Boolean(
      adminRestaurantId && order?.type === "PICKUP" && order.status === "READY"
    );
    if (!order || (!order.canCancel && !adminReadyPickupCancellation)) return;
    setBusy(true); setError(""); setSuccess("");
    try {
      if (adminRestaurantId) await cancelAdminRestaurantOrder(order.id, reason, confirmed);
      else await cancelOwnedOrder(order.id, reason);
      setCancellationTarget(null);
      setSuccess(`Order #${order.orderReference} was cancelled.`);
      await reload();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to cancel this order.");
    } finally { setBusy(false); }
  }

  if (loading) return <section className="owner-operations"><p role="status">Loading menu and orders…</p></section>;
  return <section className="owner-operations">
    <div className="owner-operations-heading"><div><span>RESTAURANT OPERATIONS</span><h2>{view === "menu" ? "Menu and products" : "Incoming orders"}</h2></div><button type="button" disabled={busy} onClick={() => { setLoading(true); reload().catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Unable to refresh operations.")).finally(() => setLoading(false)); }}>Refresh</button></div>
    {error && <p className="owner-operations-error" role="alert">{error}</p>}
    {success && <p className="owner-operations-success" role="status">{success}</p>}
    {view !== "orders" && <>
      <section className="owner-operations-panel owner-category-manager">
        <div className="owner-operations-heading"><div><span>CATEGORY SETUP</span><h3>Menu categories <small>{categories.length}</small></h3></div></div>
        <p>Add a category here, then select it when adding a product.</p>
        <form className="owner-menu-form owner-category-form" onSubmit={(event) => void saveCategory(event)}>
          <label>New category<input required maxLength={60} placeholder="e.g. Burgers" value={newCategory} onChange={(event) => setNewCategory(event.target.value)} /></label>
          <button className="owner-primary" disabled={busy}>{busy ? "Saving…" : "Add category"}</button>
        </form>
        {categories.length
          ? <div className="owner-category-tags" aria-label="Saved menu categories">{categories.map((category) => <span key={category}>{category}</span>)}</div>
          : <p className="owner-category-empty">No categories saved yet.</p>}
      </section>
      <div className="bw-kpi-grid" aria-label="Menu summary">
        <article className="bw-kpi-card"><span>MENU ITEMS</span><strong>{items.length}</strong><small>Total dishes saved</small></article>
        <article className="bw-kpi-card"><span>AVAILABLE</span><strong>{items.filter((i) => i.isAvailable).length}</strong><small>Live for customers</small></article>
        <article className="bw-kpi-card"><span>DEALS</span><strong>{items.filter((i) => i.isDeal).length}</strong><small>Featured item deals</small></article>
        <article className="bw-kpi-card"><span>CATEGORIES</span><strong>{categories.length}</strong><small>Saved menu groups</small></article>
      </div>
      <div id="restaurant-menu" className="owner-operations-grid">
      <section className="owner-operations-panel"><h3>{editingId ? "Edit menu item" : "Add menu item"}</h3>
        <form className="owner-menu-form" onSubmit={(event) => void saveItem(event)}>
          <label>Item name<input required minLength={2} maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label>Description<textarea maxLength={1000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
          <label>Category
            <input
              required
              maxLength={60}
              list="owner-saved-categories"
              placeholder={categories.length ? "Select or type a category" : "Type a category (e.g. Burgers)"}
              value={form.category}
              onChange={(event) => setForm({ ...form, category: event.target.value })}
            />
            <datalist id="owner-saved-categories">
              {categories.map((category) => (
                <option key={category} value={category} />
              ))}
            </datalist>
          </label>
          <label>Price (USD)<input required type="number" min="0" step="0.01" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} /></label>
          <label>Discount %<input type="number" min="0" max="90" value={form.discountPercent} onChange={(event) => setForm({ ...form, discountPercent: event.target.value })} /></label>
          <label className="csp-inline-3488d66a50ce">
            <input
              type="checkbox"
              checked={form.isDeal}
              disabled={busy}
              onChange={(event) => setForm({ ...form, isDeal: event.target.checked })}
            />
            <span>Mark as Deal (Show on Deals page &amp; save in AI Assistant)</span>
          </label>
          <label>Spice level
            <select value={form.spiceLevel} onChange={(event) => setForm({ ...form, spiceLevel: event.target.value as MenuForm["spiceLevel"] })}>
              <option value="NONE">None</option>
              <option value="MILD">Mild</option>
              <option value="MEDIUM">Medium</option>
              <option value="HOT">Hot</option>
            </select>
          </label>
          <label>Ingredients (comma-separated)<input placeholder="e.g. Chicken, Garlic, Brioche" value={form.ingredientsText} onChange={(event) => setForm({ ...form, ingredientsText: event.target.value })} /></label>
          <label>Allergens (comma-separated)<input placeholder="e.g. Dairy, Gluten, Nuts" value={form.allergensText} onChange={(event) => setForm({ ...form, allergensText: event.target.value })} /></label>
          <label>Dietary tags (comma-separated)<input placeholder="e.g. Halal, Vegetarian, Gluten-Free" value={form.dietaryTagsText} onChange={(event) => setForm({ ...form, dietaryTagsText: event.target.value })} /></label>
          <label>Cuisine tags (comma-separated)<input placeholder="e.g. Pakistani, Burgers, Grill" value={form.cuisineTagsText} onChange={(event) => setForm({ ...form, cuisineTagsText: event.target.value })} /></label>
          <label>Add-ons (Name:Price, comma-separated)<input placeholder="e.g. Extra Cheese:1.50, Garlic Dip:0.75" value={form.addonsText} onChange={(event) => setForm({ ...form, addonsText: event.target.value })} /></label>
          {customizationGroups.length > 0 && (
            <fieldset className="owner-menu-availability-options">
              <legend>Attached customization groups</legend>
              {customizationGroups.map((group) => (
                <label key={group.id} className="bw-check-row">
                  <input
                    type="checkbox"
                    checked={form.customizationGroupIds.includes(group.id)}
                    onChange={(e) => setForm((prev) => ({
                      ...prev,
                      customizationGroupIds: e.target.checked
                        ? [...prev.customizationGroupIds, group.id]
                        : prev.customizationGroupIds.filter((id) => id !== group.id)
                    }))}
                  />
                  <span>{group.name} ({group.options.length} options)</span>
                </label>
              ))}
            </fieldset>
          )}
          <label>Item image<input type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" onChange={(event) => setForm({ ...form, image: event.target.files?.[0] ?? null })} /></label>
          <fieldset className="owner-menu-availability-options">
            <legend>Product availability</legend>
            <label className={`available ${form.isAvailable ? "selected" : ""}`}>
              <input type="radio" name="product-availability" checked={form.isAvailable} disabled={busy} onChange={() => setForm({ ...form, isAvailable: true })} />
              <span>Available</span>
            </label>
            <label className={`unavailable ${!form.isAvailable ? "selected" : ""}`}>
              <input type="radio" name="product-availability" checked={!form.isAvailable} disabled={busy} onChange={() => setForm({ ...form, isAvailable: false })} />
              <span>Unavailable</span>
            </label>
            <small className={`owner-menu-availability ${form.isAvailable ? "available" : "unavailable"}`} aria-live="polite">
              {form.isAvailable ? "Customers can order this product." : "Customers cannot order this product."}
            </small>
          </fieldset>
          <div className="owner-menu-form-actions"><button className="owner-primary" disabled={busy}>{busy ? "Saving…" : editingId ? "Save changes" : "Add item"}</button>{editingId && <button type="button" className="owner-action-pill" onClick={() => { setEditingId(""); setForm(EMPTY_FORM); }}>Cancel</button>}</div>
        </form>
      </section>
      <section className="owner-operations-panel">
        <div className="bw-live-preview-box" aria-label="Live customer product preview">
          <div className="owner-operations-heading bw-mb-sm">
            <div>
              <span>LIVE CUSTOMER PREVIEW</span>
              <h3>{editingId ? "Live edit preview" : "Live product card preview"}</h3>
            </div>
            <button
              type="button"
              className="owner-action-pill"
              onClick={() => setModalPreviewOpen(true)}
            >
              <Eye size={14} className="bw-icon-gap" /> Preview split modal
            </button>
          </div>
          <article className="bw-live-card-shell">
            <div className="bw-live-card-thumb">
              {draftPreviewData.resolvedImgSrc ? (
                <img src={draftPreviewData.resolvedImgSrc} alt={draftPreviewData.previewItem.name} />
              ) : (
                <span aria-hidden="true">🍽️</span>
              )}
              {(draftPreviewData.previewItem.isDeal || draftPreviewData.discountPct > 0) && (
                <span className="bw-live-deal-pill">
                  {draftPreviewData.discountPct > 0 ? `${draftPreviewData.discountPct}% OFF` : "DEAL"}
                </span>
              )}
            </div>
            <div className="bw-live-card-info">
              <div className="bw-live-card-top">
                <small>{(draftPreviewData.previewItem.category || "Menu").toUpperCase()}</small>
                <span className={`owner-menu-availability ${form.isAvailable ? "available" : "unavailable"}`}>
                  {form.isAvailable ? "Available" : "Unavailable"}
                </span>
              </div>
              <strong>{draftPreviewData.previewItem.name}</strong>
              <p>{draftPreviewData.previewItem.description}</p>
              <div className="bw-cust-badges">
                {draftPreviewData.attachedGroups.length > 0 && (
                  <span className="bw-chip bw-chip--customizable">
                    <Sparkles size={11} aria-hidden="true" /> Customizable ({draftPreviewData.attachedGroups.length})
                  </span>
                )}
                {form.spiceLevel !== "NONE" && (
                  <span className="bw-chip bw-chip--optional">Spice: {form.spiceLevel}</span>
                )}
              </div>
              <div className="bw-live-card-price-row">
                <div>
                  {draftPreviewData.discountPct > 0 && (
                    <s className="bw-strike-muted">{price(draftPreviewData.priceCents)}</s>
                  )}
                  <b>{price(draftPreviewData.effectiveCents)}</b>
                </div>
                <span className="bw-live-order-chip">
                  {draftPreviewData.attachedGroups.length > 0 ? "Customize & Add" : "Add to cart"}
                </span>
              </div>
            </div>
          </article>
        </div>

        <h3 className="bw-mt-md">Current menu <small>{items.length}</small></h3>
        {!adminRestaurantId && items.length > 0 && (
          <div className="csp-inline-564bf109db18">
            <small>{selectedMenuIds.length} selected</small>
            <button type="button" className="owner-action-pill" disabled={busy || selectedMenuIds.length === 0} onClick={() => void runBulkAvailability(true)}>Bulk Available</button>
            <button type="button" className="owner-action-pill" disabled={busy || selectedMenuIds.length === 0} onClick={() => void runBulkAvailability(false)}>Bulk Unavailable</button>
          </div>
        )}
        {!items.length ? <p>No menu items have been added.</p> : <div className="owner-menu-list">{items.map((item) => <article key={item.id}>
          <div className="csp-inline-392cb916c800">
            {!adminRestaurantId && (
              <input
                type="checkbox"
                aria-label={`Select ${item.name}`}
                checked={selectedMenuIds.includes(item.id)}
                onChange={(e) => setSelectedMenuIds((prev) => e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id))}
              />
            )}
            {item.imageUrl && <AssetImage path={item.imageUrl} alt="" fallback={<span aria-hidden="true">🍽️</span>} />}
            <div className="csp-inline-9830b8685812">
              <strong>{item.name}{formatConfiguredDiscountPercent(item.discountPercent) ? ` · ${formatConfiguredDiscountPercent(item.discountPercent)}` : ""}{item.isDeal ? " · Deal" : ""}</strong>
              <span>{item.category || "Uncategorized"} · {price(item.price)}{item.spiceLevel && item.spiceLevel !== "NONE" ? ` · ${item.spiceLevel}` : ""}</span>
              {(item.allergens?.length || item.dietaryTags?.length) ? (
                <small className="csp-inline-2de6cf54e77e">
                  {[...(item.dietaryTags ?? []), ...(item.allergens ?? []).map((a) => `Allergen: ${a}`)].join(" · ")}
                </small>
              ) : null}
              <span className={`owner-menu-availability ${item.isAvailable ? "available" : "unavailable"}`}>{item.isAvailable ? "Available" : "Unavailable"}</span>
            </div>
          </div>
          <div className="csp-inline-9665653b98de">
            <button type="button" className="owner-action-pill" disabled={busy} onClick={() => editItem(item)}>Edit</button>
            <button type="button" className={`owner-action-pill ${item.isAvailable ? "deactivate" : "activate"}`} aria-label={`${item.isAvailable ? "Deactivate" : "Activate"} ${item.name}`} disabled={busy} onClick={() => void toggleItemAvailability(item)}>{item.isAvailable ? "Deactivate" : "Activate"}</button>
            {!adminRestaurantId && (
              <button type="button" className="owner-action-pill deactivate" disabled={busy} onClick={() => void removeMenuItem(item)}>Delete</button>
            )}
          </div>
        </article>)}</div>}
      </section>
      </div>
    </>}
    {view !== "menu" && <section id="restaurant-orders" className="owner-operations-panel owner-orders-panel">
      <div className="bw-kpi-grid bw-mb-lg" aria-label="Incoming orders summary">
        <article className="bw-kpi-card"><span>TOTAL ORDERS</span><strong>{orders.length}</strong><small>All restaurant orders</small></article>
        <article className="bw-kpi-card"><span>NEEDS ACTION</span><strong>{orders.filter((o) => o.status === "PLACED").length}</strong><small>Waiting acceptance</small></article>
        <article className="bw-kpi-card"><span>IN KITCHEN / READY</span><strong>{orders.filter((o) => ["ACCEPTED", "PREPARING", "READY"].includes(o.status)).length}</strong><small>Active fulfillment</small></article>
        <article className="bw-kpi-card"><span>DELIVERED / DONE</span><strong>{orders.filter((o) => ["DELIVERED", "COMPLETED"].includes(o.status)).length}</strong><small>Finished orders</small></article>
      </div>
      <div className="owner-operations-heading csp-inline-51396c44e05f" >
        <h3>Incoming orders <small>{orders.length}</small></h3>
        <div className="csp-inline-3da19ad58f2e">
          <input
            type="search"
            placeholder="Search order # or item…"
            aria-label="Search incoming orders"
            value={orderSearch}
            onChange={(e) => setOrderSearch(e.target.value)}
            className="csp-inline-7fe87eb122ac"
          />
          <select
            aria-label="Filter orders by status"
            value={orderStatusFilter}
            onChange={(e) => setOrderStatusFilter(e.target.value)}
            className="csp-inline-3e2ad38bcc19"
          >
            <option value="ALL">All statuses</option>
            <option value="PLACED">Placed</option>
            <option value="ACCEPTED">Accepted</option>
            <option value="PREPARING">Preparing</option>
            <option value="READY">Ready</option>
            <option value="DELIVERED">Delivered</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
          <button
            type="button"
            className="owner-action-pill"
            disabled={!orders.length}
            onClick={() => downloadOrdersCsv(orders)}
            aria-label="Download spreadsheet containing all restaurant orders"
          >
            <Download size={14} />
            Download all orders
          </button>
        </div>
      </div>
      {(() => {
        const filteredOrders = orders.filter((o) => {
          if (orderStatusFilter !== "ALL" && o.status !== orderStatusFilter) return false;
          if (orderSearch.trim()) {
            const q = orderSearch.trim().toLowerCase();
            const matchRef = o.orderReference.toLowerCase().includes(q);
            const matchItem = o.items.some((i) => i.itemName.toLowerCase().includes(q));
            if (!matchRef && !matchItem) return false;
          }
          return true;
        });
        if (!filteredOrders.length) return <p>{orders.length ? "No orders match your current search or filter." : "No customer orders yet."}</p>;
        return <div className="owner-order-list">{filteredOrders.map((order) => {
          const configuredSummary = summarizeConfiguredDiscounts(order.items.map((item) => item.discountPercent));
          const configuredSavings = computeOrderConfiguredItemSavings(order.items, order.offerSnapshots ?? []);
          const preOfferSubtotal = order.offerSnapshots?.reduce(
            (total, offer) => total + offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0),
            0
          ) || order.subtotal;
          const originalItemsSubtotal = order.subtotal + configuredSavings;
          const couponPercent = formatPercentOff(order.discountCents ?? 0, preOfferSubtotal);
          return <article key={order.id}>
        <div>
          <strong>#{order.orderReference} · {order.type}</strong>
          {order.branchName && <small className="csp-inline-b5a64b611c01">Branch: {order.branchName}{order.branchAddress ? ` (${order.branchAddress})` : ""}</small>}
          <div className="owner-order-items">
            <span>{new Date(order.createdAt).toLocaleString()}</span>
            {order.items.map((item, index) => {
              const appliedOffer = order.offerSnapshots
                ?.flatMap((offer) => offer.items.map((offerItem) => ({ offerTitle: offer.offerTitle, ...offerItem })))
                .find((offerItem) => offerItem.menuItemId === item.menuItemId);
              const configuredDiscount = formatConfiguredDiscountPercent(item.discountPercent);
              const itemSavingsCents = item.itemDiscountCents && item.itemDiscountCents > 0
                ? item.itemDiscountCents
                : Math.max(0, (item.originalUnitPrice ?? item.unitPrice) * item.quantity - item.lineTotal);
              const originalLineTotal = Math.max(
                (item.originalUnitPrice ?? item.unitPrice) * item.quantity,
                item.lineTotal + itemSavingsCents
              );
              const finalLineTotal = appliedOffer?.finalLineTotalCents ?? item.lineTotal;
              const savingsCents = (appliedOffer?.discountCents ?? 0) + itemSavingsCents;
              const linePctLabel = appliedOffer
                ? formatPercentOff(appliedOffer.discountCents, appliedOffer.originalLineTotalCents)
                : configuredDiscount;
              return <div key={`${item.itemName}-${index}`} className="owner-order-item">
                <div>
                  <span>
                    {item.quantity} × {item.itemName}
                    {configuredDiscount
                      ? ` · ${formatDiscountWithAmount(itemSavingsCents, configuredDiscount, price)}`
                      : ""}
                  </span>
                  <OrderItemSnapshotBreakdown
                    basePriceCents={item.basePriceCents}
                    selectedOptions={item.selectedOptions}
                    specialInstructions={item.specialInstructions}
                    quantity={item.quantity}
                    unitPriceCents={item.unitPrice}
                  />
                </div>
                {savingsCents > 0
                  ? <strong><s>{price(originalLineTotal)}</s> {price(finalLineTotal)}</strong>
                  : <strong>{price(finalLineTotal)}</strong>}
                {savingsCents > 0 && (
                  <small>
                    {appliedOffer?.offerTitle ? `${appliedOffer.offerTitle}: ` : ""}
                    {formatDiscountWithAmount(savingsCents, linePctLabel, price)}
                  </small>
                )}
              </div>;
            })}
          </div>
          {order.offerSnapshots?.map((offer) => {
            const offerPct =
              formatPercentOff(
                offer.discountCents,
                offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0) || order.subtotal
              ) ?? (offer.discountType === "PERCENT" ? `${offer.discountValue}% off` : null);
            return (
              <small key={offer.offerId} className="csp-inline-b5a64b611c01">
                {offer.offerTitle}: {formatDiscountWithAmount(offer.discountCents, offerPct, price)}
              </small>
            );
          })}
          <div className="csp-inline-63dcad9c1e94">
            {(configuredSummary || configuredSavings > 0) && (
              <span>
                Configured item offers:{" "}
                <strong>{formatDiscountWithAmount(configuredSavings, configuredSummary, price)}</strong>
              </span>
            )}
            <span>
              Subtotal:{" "}
              <strong>
                {configuredSavings > 0 ? <><s>{price(originalItemsSubtotal)}</s> {price(order.subtotal)}</> : price(order.subtotal)}
              </strong>
            </span>
            {order.offerSnapshots?.map((offer) => {
              const offerPct =
                formatPercentOff(
                  offer.discountCents,
                  offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0) || order.subtotal
                ) ?? (offer.discountType === "PERCENT" ? `${offer.discountValue}% off` : null);
              return (
                <span key={`bd-${offer.offerId}`} className="csp-inline-cbe15631f076">
                  Offer ({offer.offerTitle}):{" "}
                  <strong>{formatDiscountWithAmount(offer.discountCents, offerPct, price)}</strong>
                </span>
              );
            })}
            <span>Delivery: <strong>{order.deliveryFee > 0 ? price(order.deliveryFee) : "Free"}</strong></span>
            {(order.platformFeeCents ?? 0) > 0 && <span>Platform fee: <strong>{price(order.platformFeeCents ?? 0)}</strong></span>}
            {(order.taxCents ?? 0) > 0 && <span>Tax: <strong>{price(order.taxCents ?? 0)}</strong></span>}
            {((order.discountCents ?? 0) > 0 || order.couponCode) && (
              <span className="csp-inline-cbe15631f076">
                Coupon{order.couponCode ? ` (${order.couponCode})` : ""}:{" "}
                <strong>{formatDiscountWithAmount(order.discountCents ?? 0, couponPercent, price)}</strong>
              </span>
            )}
            <span>Total: <strong>{price(order.total)}</strong></span>
          </div>
          {order.deliveryInstructions && <small className="csp-inline-ebefd92e4f98">Customer note: {order.deliveryInstructions}</small>}
          {order.scheduledFor && <small className="csp-inline-09a267a0c22c">Scheduled for: {new Date(order.scheduledFor).toLocaleString()}</small>}
          {order.estimatedPrepMinutes && <small className="csp-inline-5225ca236bd7">Prep time: {order.estimatedPrepMinutes} mins</small>}
          <div className="owner-stage-times" aria-label="Order stage timestamps">{order.stageTimes.map((stage) => <small key={stage.key}>{stage.label}: {stage.at ? new Date(stage.at).toLocaleString() : "Time unavailable"}</small>)}</div>
        </div>
        <div className="owner-order-state">
          <strong>{order.status}</strong><span>{price(order.total)}</span>
          <small>{order.type === "PICKUP" ? "PICKUP" : "DELIVERY"} · {order.paymentMethod === "COD" ? "COD" : "Online"} · {order.collectionStatus === "COLLECTED" ? "PAID" : order.paymentStatus.replaceAll("_", " ")}</small>
          {order.type === "DELIVERY" && (order.deliveryStatus || order.hasAssignedRider) && (
            <small className={`restaurant-rider-assignment${order.hasAssignedRider ? " is-assigned" : " is-awaiting"}`}>
              {order.hasAssignedRider ? "Rider assigned" : "Awaiting rider"}
              {order.deliveryStatus ? ` · ${order.deliveryStatus.replaceAll("_", " ")}` : ""}
            </small>
          )}
          {order.collectionStatus === "COLLECTED" && <small className="owner-payment-confirmed">Cash recorded{order.collectedAt ? ` · ${new Date(order.collectedAt).toLocaleString()}` : ""}</small>}
          {order.cancellation && <small className="owner-operations-error">Cancelled {new Date(order.cancellation.occurredAt).toLocaleString()}: {order.cancellation.reason}</small>}
          {NEXT_ORDER_STATUS[order.status] && (
            <div className="csp-inline-28b49518cb84">
              {!adminRestaurantId && ["PLACED", "ACCEPTED"].includes(order.status) && (
                <input
                  type="number"
                  min="1"
                  max="180"
                  placeholder="Prep mins"
                  aria-label={`Prep minutes for order ${order.orderReference}`}
                  value={prepMinutesDrafts[order.id] ?? (order.estimatedPrepMinutes ? String(order.estimatedPrepMinutes) : "")}
                  onChange={(e) => setPrepMinutesDrafts((prev) => ({ ...prev, [order.id]: e.target.value }))}
                  className="csp-inline-47f91a43de34"
                />
              )}
              <button type="button" className="owner-primary" disabled={busy || Boolean(movingOrderIds[order.id])} onClick={() => void moveOrder(order, NEXT_ORDER_STATUS[order.status])}>{movingOrderIds[order.id] ? "Updating…" : order.status === "PREPARING" ? "Mark ready" : order.status === "PLACED" ? "Accept order" : "Start preparing"}</button>
            </div>
          )}
          {!adminRestaurantId && order.type === "PICKUP" && order.status === "READY" && order.paymentMethod === "COD" && order.collectionStatus === "OUTSTANDING" && <button className="owner-collect-payment" disabled={busy || Boolean(movingOrderIds[order.id])} onClick={() => void collectPickupCash(order)}>{busy ? "Recording…" : `Confirm ${price(order.total)} cash received`}</button>}
          {(order.canCancel || Boolean(adminRestaurantId && order.type === "PICKUP" && order.status === "READY")) && <button type="button" className="owner-collect-payment" disabled={busy || Boolean(movingOrderIds[order.id])} onClick={() => { setError(""); setCancellationTarget(order); }}>Cancel order</button>}
          {!adminRestaurantId && (
            <div className="csp-inline-3b2488dea997">
              <button
                type="button"
                className="owner-action-pill"
                onClick={() => openLiveChatBox({ channelType: "CUSTOMER_RESTAURANT", orderId: order.id })}
              >
                Chat Customer
              </button>
              {order.hasAssignedRider && (
                <button
                  type="button"
                  className="owner-action-pill"
                  onClick={() => openLiveChatBox({ channelType: "RIDER_RESTAURANT", orderId: order.id })}
                >
                  Chat Rider
                </button>
              )}
            </div>
          )}
        </div>
      </article>;
        })}</div>;
      })()}
    </section>}
    <CancellationDialog
      open={Boolean(cancellationTarget)}
      title={cancellationTarget ? `Cancel order #${cancellationTarget.orderReference}?` : "Cancel order?"}
      description={adminRestaurantId
        ? "As Super Admin, cancel this eligible restaurant order. The reason is recorded in its audit history."
        : "Only unpicked delivery orders and pickup orders not yet marked READY can be cancelled by the restaurant. The reason is added to the immutable order audit."}
      confirmLabel="Cancel order"
      loading={Boolean(busy && cancellationTarget)}
      error={error}
      confirmationText={adminRestaurantId && cancellationTarget?.type === "PICKUP" && cancellationTarget.status === "READY"
        ? "I confirm this pickup order has not been handed to the customer."
        : undefined}
      onClose={() => setCancellationTarget(null)}
      onConfirm={(reason, confirmed) => void cancelOrder(reason, confirmed)}
    />
    {modalPreviewOpen && (
      <RestaurantMenuItemDialog
        menu={draftPreviewData.previewMenu}
        item={draftPreviewData.previewItem}
        mode="preview"
        onClose={() => setModalPreviewOpen(false)}
      />
    )}
  </section>;
}

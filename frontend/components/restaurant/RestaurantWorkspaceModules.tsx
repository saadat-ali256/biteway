"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiClient } from "@/services/apiClient";
import {
  addOwnedStaff,
  createOwnedCoupon,
  createOwnedDeal,
  createOwnedProductDeal,
  listOwnedCoupons,
  listOwnedDeals,
  listOwnedReviews,
  listOwnedStaff,
  removeOwnedStaff,
  replyToReview,
  startDealCheckout,
  toggleOwnedCoupon,
  toggleOwnedDeal,
  updateOwnedStaff,
  type AdminCoupon,
  type CustomerReview,
  type PromotionalDeal,
  type RestaurantStaffMember
} from "@/services/marketplaceService";
import type { RestaurantOwnerDashboard } from "@/services/restaurantOwnerService";
import {
  createOwnedMarketingSlot,
  listOwnedMarketing,
  toggleOwnedMarketingSlot,
  type OwnedMarketingOverview
} from "@/services/marketingService";

interface MenuItemRow {
  id: string;
  name: string;
  category: string;
  price: number;
  isAvailable: boolean;
  stockQuantity?: number | null;
  lowStockThreshold?: number;
}

export function RestaurantWorkspaceModules({
  section,
  adminRestaurantId
}: {
  section: "inventory" | "promotions" | "marketing" | "reviews" | "staff";
  adminRestaurantId?: string;
}) {
  const [menuItems, setMenuItems] = useState<MenuItemRow[]>([]);
  const [stockDrafts, setStockDrafts] = useState<Record<string, string>>({});
  const [deals, setDeals] = useState<PromotionalDeal[]>([]);
  const [dealTitle, setDealTitle] = useState("");
  const [dealDescription, setDealDescription] = useState("");
  const [dealBadge, setDealBadge] = useState("FEATURED");
  const [dealDiscount, setDealDiscount] = useState("15");
  const [dealWeeks, setDealWeeks] = useState("1");
  const [marketingOverview, setMarketingOverview] = useState<OwnedMarketingOverview | null>(null);
  const [marketingTitle, setMarketingTitle] = useState("");
  const [marketingMediaType, setMarketingMediaType] = useState<"IMAGE" | "VIDEO">("IMAGE");
  const [marketingWeeks, setMarketingWeeks] = useState("1");
  const [marketingFile, setMarketingFile] = useState<File | null>(null);
  const [coupons, setCoupons] = useState<AdminCoupon[]>([]);
  const [couponCode, setCouponCode] = useState("");
  const [couponType, setCouponType] = useState<"PERCENT" | "FIXED_CENTS">("PERCENT");
  const [couponValue, setCouponValue] = useState("15");
  const [couponMinDollars, setCouponMinDollars] = useState("10");
  const [couponLimit, setCouponLimit] = useState("");
  const [productDealTitle, setProductDealTitle] = useState("");
  const [productDealDescription, setProductDealDescription] = useState("");
  const [productDealType, setProductDealType] = useState<"PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE">("PERCENT");
  const [productDealValue, setProductDealValue] = useState("15");
  const [productDealMinDollars, setProductDealMinDollars] = useState("0");
  const [productDealMaxDollars, setProductDealMaxDollars] = useState("");
  const [productDealLimit, setProductDealLimit] = useState("");
  const [productDealCustomerLimit, setProductDealCustomerLimit] = useState("");
  const [productDealStartsAt, setProductDealStartsAt] = useState("");
  const [productDealExpiresAt, setProductDealExpiresAt] = useState("");
  const [selectedDealProducts, setSelectedDealProducts] = useState<string[]>([]);
  const [selectedDealCategories, setSelectedDealCategories] = useState<string[]>([]);
  const [reviews, setReviews] = useState<CustomerReview[]>([]);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [staff, setStaff] = useState<RestaurantStaffMember[]>([]);
  const [staffName, setStaffName] = useState("");
  const [staffEmail, setStaffEmail] = useState("");
  const [staffPhone, setStaffPhone] = useState("");
  const [staffRole, setStaffRole] = useState<"MANAGER" | "KITCHEN" | "CASHIER">("KITCHEN");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setLoading(true);
    setError("");
    setNotice("");
    if (section === "inventory") {
      const path = adminRestaurantId
        ? `/api/admin/restaurants/${encodeURIComponent(adminRestaurantId)}/management/menu`
        : "/api/restaurant-owner/menu";
      apiClient.get<{ success?: boolean; data?: { items?: MenuItemRow[] }; items?: MenuItemRow[] }>(path)
        .then((res) => {
          const rows = res.data?.items ?? res.items ?? [];
          setMenuItems(rows);
          const drafts: Record<string, string> = {};
          rows.forEach((item) => {
            drafts[item.id] = item.stockQuantity === null || item.stockQuantity === undefined ? "" : String(item.stockQuantity);
          });
          setStockDrafts(drafts);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Unable to load inventory."))
        .finally(() => setLoading(false));
    } else if (section === "promotions") {
      const menuPath = adminRestaurantId
        ? `/api/admin/restaurants/${encodeURIComponent(adminRestaurantId)}/management/menu`
        : "/api/restaurant-owner/menu";
      Promise.all([
        listOwnedDeals(),
        listOwnedCoupons().catch(() => []),
        apiClient.get<{ success?: boolean; data?: { items?: MenuItemRow[] }; items?: MenuItemRow[] }>(menuPath)
      ])
        .then(([dealRows, couponRows, menuResponse]) => {
          setDeals(dealRows);
          setCoupons(couponRows);
          setMenuItems(menuResponse.data?.items ?? menuResponse.items ?? []);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Unable to load promotional deals."))
        .finally(() => setLoading(false));
    } else if (section === "marketing") {
      listOwnedMarketing()
        .then(setMarketingOverview)
        .catch((e) => setError(e instanceof Error ? e.message : "Unable to load marketing slots."))
        .finally(() => setLoading(false));
    } else if (section === "reviews") {
      listOwnedReviews()
        .then(setReviews)
        .catch((e) => setError(e instanceof Error ? e.message : "Unable to load reviews."))
        .finally(() => setLoading(false));
    } else if (section === "staff") {
      listOwnedStaff()
        .then(setStaff)
        .catch((e) => setError(e instanceof Error ? e.message : "Unable to load staff."))
        .finally(() => setLoading(false));
    }
  }, [adminRestaurantId, section]);

  if (loading) return <p role="status">Loading {section}…</p>;

  if (section === "inventory") {
    const trackedCount = menuItems.filter((i) => i.stockQuantity !== null && i.stockQuantity !== undefined).length;
    const lowStockCount = menuItems.filter((i) => i.stockQuantity !== null && i.stockQuantity !== undefined && i.stockQuantity <= (i.lowStockThreshold ?? 5)).length;
    const unavailableCount = menuItems.filter((i) => !i.isAvailable).length;
    return <section className="owner-breakdown-panel">
      <div className="owner-breakdown-heading">
        <h3>Menu Inventory</h3>
        <span>Leave stock blank for unlimited availability</span>
      </div>
      <div className="bw-kpi-grid" aria-label="Inventory summary" style={{ marginBottom: 14 }}>
        <article className="bw-kpi-card"><span>MENU ITEMS</span><strong>{menuItems.length}</strong><small>Managed dishes</small></article>
        <article className="bw-kpi-card"><span>STOCK TRACKED</span><strong>{trackedCount}</strong><small>Limited quantity caps</small></article>
        <article className="bw-kpi-card"><span>LOW STOCK ALERTS</span><strong>{lowStockCount}</strong><small>At or below threshold</small></article>
        <article className="bw-kpi-card"><span>UNAVAILABLE</span><strong>{unavailableCount}</strong><small>Paused items</small></article>
      </div>
      {error && <p className="owner-operations-error" role="alert">{error}</p>}
      {notice && <p className="owner-operations-success" role="status">{notice}</p>}
      {menuItems.length === 0 ? <p>No menu items found.</p> : menuItems.map((item) => {
        const lowStock = item.stockQuantity !== null && item.stockQuantity !== undefined && item.stockQuantity <= (item.lowStockThreshold ?? 5);
        return <article className="owner-breakdown-row" key={item.id}>
          <div>
            <strong>{item.name}</strong>
            <small>{item.category || "Uncategorized"} · {item.isAvailable ? "Available" : "Unavailable"}{lowStock ? ` · Low stock (${item.stockQuantity})` : ""}</small>
          </div>
          <div className="bw-row-gap">
            <input
              type="number"
              min="0"
              placeholder="Unlimited"
              value={stockDrafts[item.id] ?? ""}
              onChange={(e) => setStockDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
              className="bw-w-100"
              aria-label={`Stock for ${item.name}`}
            />
            <button
              type="button"
              className="owner-action-pill"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                setNotice("");
                try {
                  const raw = (stockDrafts[item.id] ?? "").trim();
                  const stockQuantity = raw === "" ? null : Number(raw);
                  const base = adminRestaurantId
                    ? `/api/admin/restaurants/${encodeURIComponent(adminRestaurantId)}/management/menu/items/${encodeURIComponent(item.id)}`
                    : `/api/restaurant-owner/menu/${encodeURIComponent(item.id)}`;
                  const res = await apiClient.patch<{ success?: boolean; data?: MenuItemRow } & MenuItemRow>(base, { stockQuantity });
                  const updated = res.data ?? res;
                  setMenuItems((prev) => prev.map((row) => (row.id === item.id ? updated : row)));
                  setNotice(`Updated inventory for ${item.name}.`);
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Unable to update inventory.");
                } finally {
                  setBusy(false);
                }
              }}
            >Save stock</button>
          </div>
        </article>;
      })}
    </section>;
  }

  if (section === "promotions") {
    const promoCoupons = coupons.filter((c) => !c.isProductDeal);
    const activeDealsCount = deals.filter((d) => d.status === "ACTIVE").length;
    const activeCouponsCount = promoCoupons.filter((c) => c.isActive).length;
    return <section className="owner-breakdown-panel">
      <div className="owner-breakdown-heading">
        <h3>Promotions &amp; Paid Deals</h3>
        <span>Pay &amp; activate to feature your restaurant on Homepage Deals &amp; apply % off to all your dishes</span>
      </div>
      <div className="bw-kpi-grid" aria-label="Promotions summary" style={{ marginBottom: 14 }}>
        <article className="bw-kpi-card"><span>PAID DEALS</span><strong>{deals.length}</strong><small>Total deal campaigns</small></article>
        <article className="bw-kpi-card"><span>ACTIVE DEALS</span><strong>{activeDealsCount}</strong><small>Live on Homepage Deals</small></article>
        <article className="bw-kpi-card"><span>COUPON CODES</span><strong>{promoCoupons.length}</strong><small>Restaurant voucher codes</small></article>
        <article className="bw-kpi-card"><span>ACTIVE COUPONS</span><strong>{activeCouponsCount}</strong><small>Ready at checkout</small></article>
      </div>
      {error && <p className="owner-operations-error" role="alert">{error}</p>}
      {notice && <p className="owner-operations-success" role="status">{notice}</p>}
      <form className="owner-payout-form" onSubmit={async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        setNotice("");
        try {
          const weeks = Math.max(1, Math.min(52, Math.floor(Number(dealWeeks) || 1)));
          const created = await createOwnedDeal({
            title: dealTitle.trim(),
            description: dealDescription.trim(),
            badgeText: dealBadge.trim() || "DEAL",
            discountPercent: Number(dealDiscount),
            durationWeeks: weeks
          });
          setDeals((prev) => [created, ...prev]);
          setDealTitle("");
          setDealDescription("");
          setDealWeeks("1");
          setNotice(`Deal campaign created for ${weeks} week${weeks === 1 ? "" : "s"} ($${weeks * 10}.00). Click Pay & activate to go live.`);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Unable to create deal.");
        } finally {
          setBusy(false);
        }
      }}>
        <label>Title<input value={dealTitle} onChange={(e) => setDealTitle(e.target.value)} minLength={3} maxLength={120} required /></label>
        <label>Description<input value={dealDescription} onChange={(e) => setDealDescription(e.target.value)} maxLength={300} /></label>
        <label>Badge<input value={dealBadge} onChange={(e) => setDealBadge(e.target.value)} maxLength={40} /></label>
        <label>Discount %<input type="number" min="0" max="90" value={dealDiscount} onChange={(e) => setDealDiscount(e.target.value)} required /></label>
        <label>Weeks ($10 / week)<input type="number" min="1" max="52" step="1" value={dealWeeks} onChange={(e) => setDealWeeks(e.target.value)} required /></label>
        <button type="submit" className="owner-primary" disabled={busy}>{busy ? "Creating…" : `Create deal ($${Math.max(1, Math.min(52, Math.floor(Number(dealWeeks) || 1))) * 10})`}</button>
      </form>
      {deals.length === 0 ? <p>No promotional deals yet.</p> : deals.map((deal) => (
        <article className="owner-breakdown-row" key={deal.id}>
          <div>
            <strong>{deal.title} ({deal.discountPercent}% off)</strong>
            <small>{deal.status === "ACTIVE" ? "Shown on #deals" : deal.status} · {deal.paymentStatus} · {deal.durationWeeks ?? 1} week{(deal.durationWeeks ?? 1) === 1 ? "" : "s"} (${(deal.budgetCents / 100).toFixed(2)}) · Impressions: {deal.impressions} · Clicks: {deal.clicks} · CTR: {deal.ctrPercent}%</small>
          </div>
          <div className="csp-inline-6ea6e5bc9267">
            <button
              type="button"
              className={deal.status === "ACTIVE" ? "owner-action-pill" : "owner-primary"}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError("");
                setNotice("");
                try {
                  const updated = await toggleOwnedDeal(deal.id, deal.status !== "ACTIVE");
                  setDeals((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
                  setNotice(updated.status === "ACTIVE"
                    ? `"${updated.title}" is now shown on Homepage Deals.`
                    : `"${updated.title}" removed from Homepage Deals.`);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Unable to update deal.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              {deal.status === "ACTIVE" ? "Shown on Deals · Hide" : "Show on Deals"}
            </button>
            {deal.paymentStatus === "UNPAID" && (
              <button type="button" className="owner-action-pill" disabled={busy} onClick={() => {
                window.location.assign(`/restaurant/promotions/payment?deal_id=${encodeURIComponent(deal.id)}`);
              }}>Pay &amp; activate</button>
            )}
          </div>
        </article>
      ))}
      <div className="owner-breakdown-heading csp-inline-52b9c292b77a" >
        <h3>Restaurant Coupon Codes</h3>
        <span>Valid only at your restaurant when customer enters code</span>
      </div>
      <form className="owner-payout-form" onSubmit={async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        setNotice("");
        try {
          const valNum = couponType === "PERCENT" ? Math.round(Number(couponValue)) : Math.round(Number(couponValue) * 100);
          const created = await createOwnedCoupon({
            code: couponCode.trim().toUpperCase(),
            discountType: couponType,
            discountValue: valNum,
            minOrderCents: Math.round((Number(couponMinDollars) || 0) * 100),
            ...(couponLimit.trim() ? { usageLimit: Math.round(Number(couponLimit)) } : {})
          });
          setCoupons((prev) => [created, ...prev]);
          setCouponCode("");
          setNotice(`Coupon ${created.code} created.`);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Unable to create coupon.");
        } finally {
          setBusy(false);
        }
      }}>
        <label>Code<input value={couponCode} onChange={(e) => setCouponCode(e.target.value)} minLength={3} maxLength={40} placeholder="SAVE15" required /></label>
        <label>Type
          <select value={couponType} onChange={(e) => setCouponType(e.target.value as typeof couponType)}>
            <option value="PERCENT">Percent %</option>
            <option value="FIXED_CENTS">Fixed USD ($)</option>
          </select>
        </label>
        <label>{couponType === "PERCENT" ? "Percent" : "Amount (USD)"}<input type="number" min="1" step={couponType === "PERCENT" ? "1" : "0.01"} value={couponValue} onChange={(e) => setCouponValue(e.target.value)} required /></label>
        <label>Min order (USD)<input type="number" min="0" step="0.01" value={couponMinDollars} onChange={(e) => setCouponMinDollars(e.target.value)} /></label>
        <label>Usage limit<input type="number" min="1" placeholder="Unlimited" value={couponLimit} onChange={(e) => setCouponLimit(e.target.value)} /></label>
        <button type="submit" className="owner-primary" disabled={busy}>{busy ? "Creating…" : "Create coupon"}</button>
      </form>
      {promoCoupons.length === 0 ? <p>No restaurant coupon codes yet.</p> : promoCoupons.map((c) => (
        <article className="owner-breakdown-row" key={c.id}>
          <div>
            <strong>{c.code} · {c.discountType === "PERCENT" ? `${c.discountValue}% off` : `$${(c.discountValue / 100).toFixed(2)} off`}</strong>
            <small>Applies only to your restaurant when customer enters code · Min ${(c.minOrderCents / 100).toFixed(2)} · Used {c.usedCount}{c.usageLimit ? `/${c.usageLimit}` : ""} · {c.isActive ? "Active" : "Inactive"}</small>
          </div>
          <button type="button" className="owner-action-pill" disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              const updated = await toggleOwnedCoupon(c.id, !c.isActive);
              setCoupons((prev) => prev.map((row) => (row.id === updated.id ? { ...row, isActive: updated.isActive } : row)));
            } catch (err) {
              setError(err instanceof Error ? err.message : "Unable to toggle coupon.");
            } finally {
              setBusy(false);
            }
          }}>{c.isActive ? "Deactivate" : "Activate"}</button>
        </article>
      ))}
    </section>;
  }

  if (section === "marketing") {
    const activeCount = marketingOverview?.activeSlotCount ?? 0;
    const maxSlots = marketingOverview?.maxSlots ?? 10;
    const isFull = marketingOverview?.isFull ?? false;
    const weeks = Math.max(1, Math.min(52, Math.floor(Number(marketingWeeks) || 1)));
    const slotsList = marketingOverview?.slots ?? [];
    const liveOwnSlots = slotsList.filter((s) => s.status === "ACTIVE").length;
    return <section className="owner-breakdown-panel">
      <div className="owner-breakdown-heading">
        <h3>Homepage Marketing &amp; Highlights ($10 / week)</h3>
        <span className={`restaurant-marketing-capacity${isFull ? " is-full" : " has-space"}`}>
          {isFull ? `Slot is full (${activeCount}/${maxSlots} active)` : `${activeCount}/${maxSlots} slots active · ${maxSlots - activeCount} free`}
        </span>
      </div>
      <div className="bw-kpi-grid" aria-label="Marketing summary" style={{ marginBottom: 14 }}>
        <article className="bw-kpi-card"><span>PLATFORM CAPACITY</span><strong>{activeCount}/{maxSlots}</strong><small>Active homepage slots</small></article>
        <article className="bw-kpi-card"><span>OPEN SLOTS</span><strong>{Math.max(0, maxSlots - activeCount)}</strong><small>Available to book</small></article>
        <article className="bw-kpi-card"><span>YOUR CAMPAIGNS</span><strong>{slotsList.length}</strong><small>Total booked slots</small></article>
        <article className="bw-kpi-card"><span>LIVE NOW</span><strong>{liveOwnSlots}</strong><small>Shown on homepage</small></article>
      </div>
      {error && <p className="owner-operations-error" role="alert">{error}</p>}
      {notice && <p className="owner-operations-success" role="status">{notice}</p>}
      {isFull && (
        <p className="owner-operations-error" role="status">
          All {maxSlots} homepage marketing slots are currently full. Once an active slot expires or becomes free, you can book a slot at $10/week.
        </p>
      )}
      <form className="owner-payout-form" onSubmit={async (e: FormEvent) => {
        e.preventDefault();
        if (isFull) {
          setError(`Slot is full (${activeCount}/${maxSlots} active). Please wait for a slot to become free.`);
          return;
        }
        if (!marketingFile) {
          setError("Please select an image or video file.");
          return;
        }
        setBusy(true);
        setError("");
        setNotice("");
        try {
          await createOwnedMarketingSlot({
            title: marketingTitle.trim(),
            mediaType: marketingMediaType,
            durationWeeks: weeks,
            file: marketingFile
          });
          setMarketingOverview(await listOwnedMarketing());
          setMarketingTitle("");
          setMarketingWeeks("1");
          setMarketingFile(null);
          setNotice(`Marketing slot created for ${weeks} week${weeks === 1 ? "" : "s"} ($${weeks * 10}.00). Click Pay & activate to go live.`);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Unable to create marketing slot.");
        } finally {
          setBusy(false);
        }
      }}>
        <label>Title<input value={marketingTitle} onChange={(e) => setMarketingTitle(e.target.value)} minLength={3} maxLength={120} placeholder="e.g. Weekend Family Combo" required /></label>
        <label>Placement type
          <select value={marketingMediaType} onChange={(e) => { setMarketingMediaType(e.target.value as "IMAGE" | "VIDEO"); setMarketingFile(null); }}>
            <option value="IMAGE">Highlight Image (Promotions &amp; highlights)</option>
            <option value="VIDEO">Ad Video (Homepage video)</option>
          </select>
        </label>
        <label>{marketingMediaType === "VIDEO" ? "Upload video (MP4/WebM)" : "Upload image (JPG/PNG/WebP)"}
          <input
            type="file"
            accept={marketingMediaType === "VIDEO" ? "video/mp4,video/webm" : "image/jpeg,image/png,image/webp"}
            onChange={(e) => setMarketingFile(e.target.files?.[0] ?? null)}
            required
          />
        </label>
        <label>Weeks ($10 / week)<input type="number" min="1" max="52" step="1" value={marketingWeeks} onChange={(e) => setMarketingWeeks(e.target.value)} required /></label>
        <button type="submit" className="owner-primary" disabled={busy || isFull}>{isFull ? "Slot is full" : busy ? "Uploading…" : `Book slot ($${weeks * 10})`}</button>
      </form>
      {(marketingOverview?.slots.length ?? 0) === 0 ? (
        <p>No homepage marketing slots yet.</p>
      ) : (
        marketingOverview?.slots.map((slot) => (
          <article className="owner-breakdown-row" key={slot.id}>
            <div>
              <strong>{slot.title} ({slot.mediaType === "VIDEO" ? "Ad Video" : "Highlight Image"})</strong>
              <small>
                {slot.status === "ACTIVE" ? "Live on Homepage" : slot.status} · {slot.paymentStatus} · {slot.durationWeeks} week{slot.durationWeeks === 1 ? "" : "s"} (${(slot.feeCents / 100).toFixed(2)})
                {slot.endsAt ? ` · Ends ${new Date(slot.endsAt).toLocaleDateString()}` : ""}
              </small>
            </div>
            <div className="csp-inline-6ea6e5bc9267">
              {slot.paymentStatus === "PAID" && (
                <button
                  type="button"
                  className="owner-action-pill"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError("");
                    try {
                      await toggleOwnedMarketingSlot(slot.id, slot.status !== "ACTIVE");
                      setMarketingOverview(await listOwnedMarketing());
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Unable to update marketing slot.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {slot.status === "ACTIVE" ? "Live · Hide" : "Show on Homepage"}
                </button>
              )}
              {slot.paymentStatus === "UNPAID" && (
                <button
                  type="button"
                  className="owner-primary"
                  disabled={busy || isFull}
                  onClick={() => {
                    window.location.assign(`/restaurant/marketing/payment?slot_id=${encodeURIComponent(slot.id)}`);
                  }}
                >
                  {isFull ? "Slot is full" : "Pay & activate"}
                </button>
              )}
            </div>
          </article>
        ))
      )}
    </section>;
  }

  if (section === "reviews") {
    const avgRating = reviews.length ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1) : "—";
    const awaitingReply = reviews.filter((r) => !r.restaurantReply).length;
    return <section className="owner-breakdown-panel">
      <div className="owner-breakdown-heading">
        <h3>Customer Reviews</h3>
        <span>{reviews.length} reviews</span>
      </div>
      <div className="bw-kpi-grid" aria-label="Reviews summary" style={{ marginBottom: 14 }}>
        <article className="bw-kpi-card"><span>TOTAL REVIEWS</span><strong>{reviews.length}</strong><small>Verified order feedback</small></article>
        <article className="bw-kpi-card"><span>AVERAGE RATING</span><strong>{avgRating}</strong><small>Out of 5.0 stars</small></article>
        <article className="bw-kpi-card"><span>NEEDS REPLY</span><strong>{awaitingReply}</strong><small>Open customer feedback</small></article>
        <article className="bw-kpi-card"><span>RESTAURANT COUPONS</span><strong>{coupons.length}</strong><small>Active loyalty offers</small></article>
      </div>
      {error && <p className="owner-operations-error" role="alert">{error}</p>}
      {notice && <p className="owner-operations-success" role="status">{notice}</p>}
      {reviews.length === 0 ? <p>No customer reviews have been submitted yet.</p> : reviews.map((rev) => (
        <article className="owner-breakdown-row bw-col-gap" key={rev.id}>
          <div className="bw-row-between">
            <strong>{rev.customerName || "Customer"} · {"★".repeat(rev.rating)} ({rev.rating}/5)</strong>
            <small>Order #{rev.orderReference} · {new Date(rev.createdAt).toLocaleDateString()}</small>
          </div>
          {rev.comment && <p>{rev.comment}</p>}
          {rev.restaurantReply ? (
            <small><strong>Your reply:</strong> {rev.restaurantReply}</small>
          ) : (
            <div className="bw-row-gap">
              <input
                type="text"
                placeholder="Write a reply…"
                value={replyDrafts[rev.id] ?? ""}
                onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [rev.id]: e.target.value }))}
                className="bw-flex-1"
              />
              <button type="button" className="owner-primary" disabled={busy || !(replyDrafts[rev.id] ?? "").trim()} onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  const updated = await replyToReview(rev.id, replyDrafts[rev.id].trim());
                  setReviews((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
                  setNotice("Reply posted.");
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Unable to post reply.");
                } finally {
                  setBusy(false);
                }
              }}>Reply</button>
            </div>
          )}
        </article>
      ))}
      <div className="owner-breakdown-heading csp-inline-fdc870e16426" >
        <h3>Restaurant Coupon Codes</h3>
        <span>Valid only at your restaurant</span>
      </div>
      <form className="owner-payout-form" onSubmit={async (e: FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        setNotice("");
        try {
          const valNum = couponType === "PERCENT" ? Math.round(Number(couponValue)) : Math.round(Number(couponValue) * 100);
          const created = await createOwnedCoupon({
            code: couponCode.trim().toUpperCase(),
            discountType: couponType,
            discountValue: valNum,
            minOrderCents: Math.round((Number(couponMinDollars) || 0) * 100),
            ...(couponLimit.trim() ? { usageLimit: Math.round(Number(couponLimit)) } : {})
          });
          setCoupons((prev) => [created, ...prev]);
          setCouponCode("");
          setNotice(`Coupon ${created.code} created.`);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Unable to create coupon.");
        } finally {
          setBusy(false);
        }
      }}>
        <label>Code<input value={couponCode} onChange={(e) => setCouponCode(e.target.value)} minLength={3} maxLength={40} placeholder="SAVE15" required /></label>
        <label>Type
          <select value={couponType} onChange={(e) => setCouponType(e.target.value as typeof couponType)}>
            <option value="PERCENT">Percent %</option>
            <option value="FIXED_CENTS">Fixed USD ($)</option>
          </select>
        </label>
        <label>{couponType === "PERCENT" ? "Percent" : "Amount (USD)"}<input type="number" min="1" step={couponType === "PERCENT" ? "1" : "0.01"} value={couponValue} onChange={(e) => setCouponValue(e.target.value)} required /></label>
        <label>Min order (USD)<input type="number" min="0" step="0.01" value={couponMinDollars} onChange={(e) => setCouponMinDollars(e.target.value)} /></label>
        <label>Usage limit<input type="number" min="1" placeholder="Unlimited" value={couponLimit} onChange={(e) => setCouponLimit(e.target.value)} /></label>
        <button type="submit" className="owner-primary" disabled={busy}>{busy ? "Creating…" : "Create coupon"}</button>
      </form>
      {coupons.length === 0 ? <p>No restaurant coupon codes yet.</p> : coupons.map((c) => (
        <article className="owner-breakdown-row" key={c.id}>
          <div>
            <strong>{c.code} · {c.discountType === "PERCENT" ? `${c.discountValue}% off` : `$${(c.discountValue / 100).toFixed(2)} off`}</strong>
            <small>Min ${(c.minOrderCents / 100).toFixed(2)} · Used {c.usedCount}{c.usageLimit ? `/${c.usageLimit}` : ""} · {c.isActive ? "Active" : "Inactive"}</small>
          </div>
          <button type="button" className="owner-action-pill" disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              const updated = await toggleOwnedCoupon(c.id, !c.isActive);
              setCoupons((prev) => prev.map((row) => (row.id === updated.id ? { ...row, isActive: updated.isActive } : row)));
            } catch (err) {
              setError(err instanceof Error ? err.message : "Unable to toggle coupon.");
            } finally {
              setBusy(false);
            }
          }}>{c.isActive ? "Deactivate" : "Activate"}</button>
        </article>
      ))}
    </section>;
  }

  return <section className="owner-breakdown-panel">
    <div className="owner-breakdown-heading">
      <h3>Restaurant Staff</h3>
      <span>{staff.length} team members</span>
    </div>
    {error && <p className="owner-operations-error" role="alert">{error}</p>}
    {notice && <p className="owner-operations-success" role="status">{notice}</p>}
    <form className="owner-payout-form" onSubmit={async (e: FormEvent) => {
      e.preventDefault();
      setBusy(true);
      setError("");
      setNotice("");
      try {
        const created = await addOwnedStaff({
          name: staffName.trim(),
          email: staffEmail.trim(),
          phone: staffPhone.trim(),
          staffRole
        });
        setStaff((prev) => [created, ...prev]);
        setStaffName("");
        setStaffEmail("");
        setStaffPhone("");
        setNotice("Staff member added.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to add staff member.");
      } finally {
        setBusy(false);
      }
    }}>
      <label>Name<input value={staffName} onChange={(e) => setStaffName(e.target.value)} minLength={2} maxLength={100} required /></label>
      <label>Email<input type="email" value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} required /></label>
      <label>Phone<input value={staffPhone} onChange={(e) => setStaffPhone(e.target.value)} maxLength={25} /></label>
      <label>Role
        <select value={staffRole} onChange={(e) => setStaffRole(e.target.value as typeof staffRole)}>
          <option value="MANAGER">Manager</option>
          <option value="KITCHEN">Kitchen</option>
          <option value="CASHIER">Cashier</option>
        </select>
      </label>
      <button type="submit" disabled={busy}>{busy ? "Adding…" : "Add staff"}</button>
    </form>
    {staff.length === 0 ? <p>No staff members added yet.</p> : staff.map((member) => (
      <article className="owner-breakdown-row" key={member.id}>
        <div>
          <strong>{member.name} · {member.staffRole}</strong>
          <small>{member.email}{member.phone ? ` · ${member.phone}` : ""} · {member.isActive ? "Active" : "Inactive"}</small>
        </div>
        <div className="bw-row-gap">
          <button type="button" disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              const updated = await updateOwnedStaff(member.id, { isActive: !member.isActive });
              setStaff((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
            } catch (err) {
              setError(err instanceof Error ? err.message : "Unable to update staff.");
            } finally {
              setBusy(false);
            }
          }}>{member.isActive ? "Deactivate" : "Activate"}</button>
          <button type="button" disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              await removeOwnedStaff(member.id);
              setStaff((prev) => prev.filter((s) => s.id !== member.id));
            } catch (err) {
              setError(err instanceof Error ? err.message : "Unable to remove staff.");
            } finally {
              setBusy(false);
            }
          }}>Remove</button>
        </div>
      </article>
    ))}
  </section>;
}

export function RestaurantResubmissionForm({
  dashboard,
  onResubmitted
}: {
  dashboard: RestaurantOwnerDashboard;
  onResubmitted: (updated: RestaurantOwnerDashboard) => void;
}) {
  const [restaurantName, setRestaurantName] = useState(dashboard.restaurant.name);
  const [restaurantAddress, setRestaurantAddress] = useState(dashboard.restaurant.address);
  const [restaurantDescription, setRestaurantDescription] = useState(dashboard.restaurant.description ?? "");
  const [contactPhone, setContactPhone] = useState(dashboard.restaurant.contactPhone ?? "");
  const [contactEmail, setContactEmail] = useState(dashboard.restaurant.contactEmail ?? dashboard.account.email);
  const [cuisineCategory, setCuisineCategory] = useState(dashboard.restaurant.cuisineCategory ?? "");
  const [operatingHours, setOperatingHours] = useState(dashboard.restaurant.operatingHours ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await apiClient.post("/api/restaurant-owner/application", {
        restaurantName: restaurantName.trim(),
        restaurantAddress: restaurantAddress.trim(),
        restaurantDescription: restaurantDescription.trim(),
        contactPhone: contactPhone.trim(),
        contactEmail: contactEmail.trim(),
        cuisineCategory: cuisineCategory.trim(),
        operatingHours: operatingHours.trim()
      });
      const refreshed = await apiClient.get<{ success?: boolean; data?: RestaurantOwnerDashboard } & RestaurantOwnerDashboard>("/api/restaurant-owner/dashboard");
      onResubmitted(refreshed.data ?? refreshed);
      setNotice("Application resubmitted for Super Admin review.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to resubmit application.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="owner-payout-form" onSubmit={(e) => void submit(e)}>
    <label>Restaurant name<input value={restaurantName} onChange={(e) => setRestaurantName(e.target.value)} minLength={2} maxLength={150} required /></label>
    <label>Address<input value={restaurantAddress} onChange={(e) => setRestaurantAddress(e.target.value)} minLength={5} maxLength={300} required /></label>
    <label>Description<textarea value={restaurantDescription} onChange={(e) => setRestaurantDescription(e.target.value)} maxLength={1000} rows={2} /></label>
    <label>Contact phone<input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} minLength={7} maxLength={25} required /></label>
    <label>Contact email<input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} required /></label>
    <label>Cuisine category<input value={cuisineCategory} onChange={(e) => setCuisineCategory(e.target.value)} maxLength={100} /></label>
    <label>Operating hours<input value={operatingHours} onChange={(e) => setOperatingHours(e.target.value)} maxLength={300} /></label>
    <button type="submit" className="owner-primary" disabled={busy}>{busy ? "Resubmitting…" : "Resubmit application"}</button>
    {notice && <p className="owner-operations-success" role="status">{notice}</p>}
    {error && <p className="owner-operations-error" role="alert">{error}</p>}
  </form>;
}

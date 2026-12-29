"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { useAuth } from "@/components/auth/AuthProvider";
import { AdminSessionLoading } from "@/components/admin/AdminSessionLoading";
import { logout } from "@/services/authService";
import { listAdminRestaurants } from "@/services/adminRestaurantService";
import { getAdminRestaurantMenu, type OwnerMenuItem } from "@/services/restaurantOperationsService";
import {
  createAdminCoupon,
  deleteAdminCoupon,
  listAdminCoupons,
  getAdminOfferPerformance,
  listAdminDeals,
  reviewAdminProductDeal,
  toggleAdminCoupon,
  updateAdminCoupon,
  updateAdminDeal,
  type AdminCoupon,
  type PromotionalDeal,
  type OfferPerformanceReport
} from "@/services/marketplaceService";

export default function AdminPromotionsPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [coupons, setCoupons] = useState<AdminCoupon[]>([]);
  const [restaurants, setRestaurants] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedRestaurantId, setSelectedRestaurantId] = useState("");
  const [adminMenuItems, setAdminMenuItems] = useState<OwnerMenuItem[]>([]);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [categoriesInput, setCategoriesInput] = useState("");
  const [isProductDeal, setIsProductDeal] = useState(false);
  const [deals, setDeals] = useState<PromotionalDeal[]>([]);
  const [offerReport, setOfferReport] = useState<OfferPerformanceReport | null>(null);
  const [reportFrom, setReportFrom] = useState("");
  const [reportTo, setReportTo] = useState("");
  const [reportRestaurantId, setReportRestaurantId] = useState("");
  const [reportOfferId, setReportOfferId] = useState("");
  const [reportProductId, setReportProductId] = useState("");
  const [code, setCode] = useState("");
  const [editingCouponId, setEditingCouponId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [discountType, setDiscountType] = useState<"PERCENT" | "FIXED_CENTS" | "BUY_ONE_GET_ONE">("PERCENT");
  const [discountValue, setDiscountValue] = useState("10");
  const [minOrderDollars, setMinOrderDollars] = useState("0");
  const [maxDiscountDollars, setMaxDiscountDollars] = useState("");
  const [usageLimit, setUsageLimit] = useState("");
  const [perCustomerLimit, setPerCustomerLimit] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [promoRetry, setPromoRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login?next=%2Fadmin%2Fpromotions"); return; }
    if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return;
    setError("");
    Promise.all([
      listAdminCoupons(),
      listAdminDeals(),
      getAdminOfferPerformance(),
      listAdminRestaurants({ page: 1, limit: 50 })
    ])
      .then(([c, d, report, restaurantResult]) => {
        setCoupons(c);
        setDeals(d);
        setOfferReport(report);
        setRestaurants(restaurantResult.restaurants
          .filter((restaurant) => restaurant.status === "APPROVED" || restaurant.status === "ACTIVE")
          .map((restaurant) => ({ id: restaurant._id, name: restaurant.name })));
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load promotions."));
  }, [promoRetry, router, sessionLoading, user]);

  useEffect(() => {
    if (!selectedRestaurantId) {
      setAdminMenuItems([]);
      setSelectedProductIds([]);
      return;
    }
    const controller = new AbortController();
    getAdminRestaurantMenu(selectedRestaurantId, controller.signal)
      .then((menu) => {
        if (!controller.signal.aborted) setAdminMenuItems(menu.items);
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) setError(requestError instanceof Error ? requestError.message : "Restaurant products could not be loaded.");
      });
    return () => controller.abort();
  }, [selectedRestaurantId]);

  if (sessionLoading || !user) return <AdminSessionLoading />;
  if (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") return <main className="admin-gate"><section><span className="admin-gate-icon">403</span><h1>Administrator access required</h1><Link className="admin-primary-button" href="/">Return to BiteWay</Link></section></main>;

  async function signOut() {
    setLoggingOut(true);
    try { await logout(); clearUser(); router.replace("/login"); } finally { setLoggingOut(false); }
  }

  function resetCouponForm() {
    setEditingCouponId(null);
    setCode("");
    setTitle("");
    setDescription("");
    setDiscountType("PERCENT");
    setDiscountValue("10");
    setMinOrderDollars("0");
    setMaxDiscountDollars("");
    setUsageLimit("");
    setPerCustomerLimit("");
    setStartsAt("");
    setExpiresAt("");
    setSelectedRestaurantId("");
    setSelectedProductIds([]);
    setCategoriesInput("");
    setIsProductDeal(false);
  }

  function editCoupon(coupon: AdminCoupon) {
    setEditingCouponId(coupon.id);
    setCode(coupon.code);
    setTitle(coupon.title ?? coupon.code);
    setDescription(coupon.description);
    setDiscountType(coupon.discountType);
    setDiscountValue(coupon.discountType === "FIXED_CENTS" ? (coupon.discountValue / 100).toFixed(2) : String(coupon.discountValue));
    setMinOrderDollars((coupon.minOrderCents / 100).toFixed(2));
    setMaxDiscountDollars(coupon.maxDiscountCents === null ? "" : (coupon.maxDiscountCents / 100).toFixed(2));
    setUsageLimit(coupon.usageLimit === null ? "" : String(coupon.usageLimit));
    setPerCustomerLimit(coupon.perCustomerUsageLimit == null ? "" : String(coupon.perCustomerUsageLimit));
    setStartsAt(coupon.startsAt ? new Date(new Date(coupon.startsAt).getTime() - new Date(coupon.startsAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");
    setExpiresAt(coupon.expiresAt ? new Date(new Date(coupon.expiresAt).getTime() - new Date(coupon.expiresAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");
    setSelectedRestaurantId(coupon.restaurantId ?? "");
    setSelectedProductIds(coupon.productIds ?? []);
    setCategoriesInput((coupon.categories ?? []).join(", "));
    setIsProductDeal(coupon.isProductDeal === true);
    setError("");
    setNotice(`Editing ${coupon.title || coupon.code}.`);
  }

  return <div className="admin-shell">
    <AdminSidebar user={user} open={sidebarOpen} onClose={() => setSidebarOpen(false)} onLogout={() => void signOut()} loggingOut={loggingOut} currentSection="promotions" />
    <div className="admin-main">
      <AdminHeader user={user} section="Promotions" menuOpen={sidebarOpen} onMenuClick={() => setSidebarOpen((o) => !o)} />
      <main className="admin-content bw-dash-view">
        <section className="admin-page-heading">
          <div><span className="admin-eyebrow">MARKETING &amp; CAMPAIGNS</span><h1>Promotions &amp; Coupons</h1><p>Manage discount coupons and restaurant paid deal campaigns.</p></div>
        </section>
        {error && (
          <div className="admin-error" role="alert">
            <div><strong>Action failed</strong><span>{error}</span></div>
            <button type="button" onClick={() => setPromoRetry((c) => c + 1)}>Try again</button>
          </div>
        )}
        {notice && <p className="admin-success" role="status">{notice}</p>}

        {offerReport && <section className="admin-activity" aria-labelledby="offer-performance-title">
          <div className="admin-section-heading"><div><span className="admin-eyebrow">OFFER PERFORMANCE</span><h2 id="offer-performance-title">Promotion reports</h2></div></div>
          <form className="admin-payment-filters" onSubmit={async (event: FormEvent) => {
            event.preventDefault();
            setBusy(true); setError("");
            try {
              setOfferReport(await getAdminOfferPerformance({
                ...(reportFrom ? { from: new Date(reportFrom).toISOString() } : {}),
                ...(reportTo ? { to: new Date(reportTo).toISOString() } : {}),
                ...(reportRestaurantId ? { restaurantId: reportRestaurantId } : {}),
                ...(reportOfferId ? { offerId: reportOfferId } : {}),
                ...(reportProductId ? { productId: reportProductId } : {})
              }));
            } catch (requestError) {
              setError(requestError instanceof Error ? requestError.message : "Unable to load filtered report.");
            } finally { setBusy(false); }
          }}>
            <label>From<input type="date" value={reportFrom} onChange={(event) => setReportFrom(event.target.value)} /></label>
            <label>To<input type="date" value={reportTo} onChange={(event) => setReportTo(event.target.value)} /></label>
            <label>Restaurant<select value={reportRestaurantId} onChange={(event) => setReportRestaurantId(event.target.value)}><option value="">All restaurants</option>{restaurants.map((restaurant) => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}</select></label>
            <label>Offer ID<input value={reportOfferId} onChange={(event) => setReportOfferId(event.target.value)} placeholder="Optional" /></label>
            <label>Product ID<input value={reportProductId} onChange={(event) => setReportProductId(event.target.value)} placeholder="Optional" /></label>
            <button type="submit" className="admin-primary-button" disabled={busy}>Apply filters</button>
            <button type="button" className="restaurant-action-secondary" disabled={!offerReport} onClick={() => {
              if (!offerReport) return;
              const rows = [
                ["Offer ID", "Offer title", "Usage count", "Discount cents", "Sales cents"],
                ...offerReport.offerPerformance.map((row) => [row.offerId, row.offerTitle, row.usageCount, row.discountCents, row.salesCents])
              ];
              const csv = rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\r\n");
              const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
              const link = document.createElement("a");
              link.href = url;
              link.download = "biteway-offer-performance.csv";
              link.click();
              URL.revokeObjectURL(url);
            }}>Export CSV</button>
          </form>
          <div className="bw-kpi-grid">
            <article className="bw-kpi-card"><span>Total Offers</span><strong>{offerReport.total}</strong></article>
            <article className="bw-kpi-card"><span>Active</span><strong>{offerReport.active}</strong></article>
            <article className="bw-kpi-card"><span>Scheduled</span><strong>{offerReport.scheduled}</strong></article>
            <article className="bw-kpi-card"><span>Expired</span><strong>{offerReport.expired}</strong></article>
            <article className="bw-kpi-card"><span>Offer Usage</span><strong>{offerReport.totalOfferUsage}</strong></article>
            <article className="bw-kpi-card"><span>Discount Given</span><strong>${(offerReport.totalDiscountCents / 100).toFixed(2)}</strong></article>
            <article className="bw-kpi-card"><span>Orders Using Offers</span><strong>{offerReport.ordersUsingOffers}</strong></article>
            <article className="bw-kpi-card"><span>Sales Generated</span><strong>${(offerReport.salesGeneratedCents / 100).toFixed(2)}</strong></article>
          </div>
        </section>}

        <section className="admin-activity">
          <div className="admin-section-heading"><div><span className="admin-eyebrow">DISCOUNT CODES</span><h2>{editingCouponId ? "Edit coupon" : "Create coupon"}</h2></div></div>
          <form className="admin-payment-filters" onSubmit={async (e: FormEvent) => {
            e.preventDefault();
            setBusy(true); setError(""); setNotice("");
            try {
              const val = discountType === "BUY_ONE_GET_ONE" ? 1 : discountType === "PERCENT" ? Number(discountValue) : Math.round(Number(discountValue) * 100);
              const payload = {
                code: code.trim().toUpperCase(),
                title: title.trim(),
                description: description.trim(),
                discountType,
                discountValue: val,
                minOrderCents: Math.round(Number(minOrderDollars || 0) * 100),
                maxDiscountCents: maxDiscountDollars ? Math.round(Number(maxDiscountDollars) * 100) : null,
                usageLimit: usageLimit ? Number(usageLimit) : null,
                perCustomerUsageLimit: perCustomerLimit ? Number(perCustomerLimit) : null,
                restaurantId: selectedRestaurantId || null,
                productIds: selectedProductIds,
                categories: categoriesInput.split(",").map((category) => category.trim()).filter(Boolean),
                isProductDeal,
                startsAt: startsAt || undefined,
                expiresAt: expiresAt || null
              };
              if (editingCouponId) {
                const updated = await updateAdminCoupon(editingCouponId, payload);
                setCoupons((prev) => prev.map((coupon) => coupon.id === editingCouponId ? updated : coupon));
                setNotice(`Offer ${updated.title || updated.code} updated.`);
                resetCouponForm();
              } else {
                const created = await createAdminCoupon(payload);
                setCoupons((prev) => [created, ...prev]);
                resetCouponForm();
                setNotice(`Coupon ${created.code} created.`);
              }
            } catch (err) {
              setError(err instanceof Error ? err.message : "Unable to create coupon.");
            } finally { setBusy(false); }
          }}>
            <label>Offer title<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Weekend Special" /></label>
            <label>Code<input value={code} onChange={(e) => setCode(e.target.value)} placeholder="SAVE10" required disabled={Boolean(editingCouponId)} /></label>
            <label>Type<select value={discountType} onChange={(e) => setDiscountType(e.target.value as typeof discountType)}><option value="PERCENT">Percent (%)</option><option value="FIXED_CENTS">Fixed (USD)</option><option value="BUY_ONE_GET_ONE">Buy 1 Get 1</option></select></label>
            {discountType !== "BUY_ONE_GET_ONE" && <label>{discountType === "PERCENT" ? "Percent" : "Amount (USD)"}<input type="number" min="1" step={discountType === "PERCENT" ? "1" : "0.01"} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} required /></label>}
            <label>Min order (USD)<input type="number" min="0" step="0.01" value={minOrderDollars} onChange={(e) => setMinOrderDollars(e.target.value)} /></label>
            <label>Maximum discount (USD)<input type="number" min="0.01" step="0.01" value={maxDiscountDollars} onChange={(e) => setMaxDiscountDollars(e.target.value)} /></label>
            <label>Usage limit<input type="number" min="1" value={usageLimit} onChange={(e) => setUsageLimit(e.target.value)} /></label>
            <label>Per-customer limit<input type="number" min="1" value={perCustomerLimit} onChange={(e) => setPerCustomerLimit(e.target.value)} /></label>
            <label>Restaurant<select value={selectedRestaurantId} onChange={(event) => { setSelectedRestaurantId(event.target.value); setSelectedProductIds([]); }}><option value="">All restaurants</option>{restaurants.map((restaurant) => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}</select></label>
            {selectedRestaurantId && <label>Products (select multiple)<select multiple size={4} value={selectedProductIds} onChange={(event) => setSelectedProductIds(Array.from(event.currentTarget.selectedOptions, (option) => option.value))}>{adminMenuItems.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
            <label>Categories (comma separated)<input value={categoriesInput} onChange={(event) => setCategoriesInput(event.target.value)} placeholder="Pizza, Burgers" /></label>
            <label className="bw-inline-check-md"><input type="checkbox" checked={isProductDeal} onChange={(event) => setIsProductDeal(event.target.checked)} /><span>Publish as product deal</span></label>
            <label>Start date<input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></label>
            <label>Expiry date<input type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} /></label>
            <label>Description<input value={description} onChange={(e) => setDescription(e.target.value)} /></label>
            <button type="submit" className="admin-primary-button" disabled={busy}>{editingCouponId ? "Save changes" : "Create coupon"}</button>
            {editingCouponId && <button type="button" className="restaurant-action-secondary" disabled={busy} onClick={resetCouponForm}>Cancel edit</button>}
          </form>

          <div className="admin-activity-list">
            {coupons.length === 0 ? <p>No coupons configured.</p> : coupons.map((c) => (
              <article className="admin-promo-row" key={c.id}>
                <div className="admin-promo-meta">
                  <strong>{c.title || c.code}{c.isProductDeal ? " · Product deal" : ""}</strong>
                  <small>{c.discountType === "BUY_ONE_GET_ONE" ? "Buy 1 Get 1" : c.discountType === "PERCENT" ? `${c.discountValue}% off` : `$${(c.discountValue / 100).toFixed(2)} off`} · {c.reviewStatus ?? "APPROVED"} · Used {c.usedCount}{c.usageLimit ? `/${c.usageLimit}` : ""}{c.reviewReason ? ` · ${c.reviewReason}` : ""}</small>
                </div>
                <div className="bw-row-gap admin-promo-actions">
                  <button type="button" className="restaurant-action-secondary admin-promo-btn" disabled={busy} onClick={() => editCoupon(c)}>Edit</button>
                  {c.isProductDeal && c.reviewStatus === "PENDING" && <>
                    <button type="button" className="admin-primary-button admin-promo-btn" disabled={busy} onClick={async () => {
                      setBusy(true); setError("");
                      try {
                        const updated = await reviewAdminProductDeal(c.id, "APPROVED");
                        setCoupons((prev) => prev.map((row) => row.id === c.id ? updated : row));
                        setNotice(`${updated.title || updated.code} approved and scheduled according to its start/expiry dates.`);
                      } catch (requestError) {
                        setError(requestError instanceof Error ? requestError.message : "Unable to approve product deal.");
                      } finally { setBusy(false); }
                    }}>Approve</button>
                    <button type="button" className="restaurant-action-secondary admin-promo-btn" disabled={busy} onClick={async () => {
                      const reason = window.prompt("Why is this product deal being rejected?");
                      if (!reason?.trim()) return;
                      setBusy(true); setError("");
                      try {
                        const updated = await reviewAdminProductDeal(c.id, "REJECTED", reason.trim());
                        setCoupons((prev) => prev.map((row) => row.id === c.id ? updated : row));
                        setNotice(`${updated.title || updated.code} rejected.`);
                      } catch (requestError) {
                        setError(requestError instanceof Error ? requestError.message : "Unable to reject product deal.");
                      } finally { setBusy(false); }
                    }}>Reject</button>
                  </>}
                  <button type="button" className={c.isActive ? "restaurant-action-secondary admin-promo-btn" : "admin-primary-button admin-promo-btn"} disabled={busy || (c.isProductDeal === true && c.reviewStatus !== "APPROVED")} onClick={async () => {
                    setBusy(true);
                    try {
                      const updated = await toggleAdminCoupon(c.id, !c.isActive);
                      setCoupons((prev) => prev.map((row) => (row.id === c.id ? { ...row, isActive: updated.isActive } : row)));
                    } finally { setBusy(false); }
                  }}>{c.isActive ? "Deactivate" : "Activate"}</button>
                  <button type="button" className="restaurant-action-secondary admin-promo-btn" disabled={busy} onClick={async () => {
                    if (!window.confirm(`Delete offer ${c.title || c.code}? Historical order discounts will be preserved.`)) return;
                    setBusy(true); setError("");
                    try {
                      await deleteAdminCoupon(c.id);
                      setCoupons((prev) => prev.filter((row) => row.id !== c.id));
                      setNotice(`Offer ${c.title || c.code} deleted safely.`);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Unable to delete the offer.");
                    } finally { setBusy(false); }
                  }}>Delete</button>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="admin-activity">
          <div className="admin-section-heading"><div><span className="admin-eyebrow">CAMPAIGN ANALYTICS</span><h2>Restaurant promotional deals</h2></div></div>
          <div className="admin-activity-list">
            {deals.length === 0 ? <p>No promotional deals submitted yet.</p> : deals.map((deal) => (
              <article className="admin-promo-row" key={deal.id}>
                <div className="admin-promo-meta">
                  <strong>{deal.title} — {deal.restaurantName || "Restaurant"}</strong>
                  <small>{deal.status} · {deal.paymentStatus} · Budget ${(deal.budgetCents / 100).toFixed(2)} · Impressions {deal.impressions} · Clicks {deal.clicks} ({deal.ctrPercent}% CTR)</small>
                </div>
                <div className="bw-row-gap admin-promo-actions">
                  {deal.status !== "ACTIVE" && <button type="button" className="admin-primary-button admin-promo-btn" disabled={busy} onClick={async () => {
                    setBusy(true);
                    try {
                      const updated = await updateAdminDeal(deal.id, { status: "ACTIVE", paymentStatus: "PAID" });
                      setDeals((prev) => prev.map((d) => (d.id === deal.id ? { ...d, ...updated } : d)));
                    } finally { setBusy(false); }
                  }}>Activate</button>}
                  {deal.status === "ACTIVE" && <button type="button" className="restaurant-action-secondary admin-promo-btn" disabled={busy} onClick={async () => {
                    setBusy(true);
                    try {
                      const updated = await updateAdminDeal(deal.id, { status: "PAUSED" });
                      setDeals((prev) => prev.map((d) => (d.id === deal.id ? { ...d, ...updated } : d)));
                    } finally { setBusy(false); }
                  }}>Pause</button>}
                </div>
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  </div>;
}

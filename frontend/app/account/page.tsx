"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { Header } from "@/components/layout/Header";
import { useAuth } from "@/components/auth/AuthProvider";
import { CancellationDialog } from "@/components/orders/CancellationDialog";
import { SavedCardsSection } from "@/components/account/SavedCardsSection";
import { CustomerPreferencesSection } from "@/components/account/CustomerPreferencesSection";
import { logout } from "@/services/authService";
import { createAddress, deleteAddress, listAddresses, setDefaultAddress, updateAddress } from "@/services/addressService";
import type { CustomerAddress } from "@/services/addressService";
import { cancelCustomerOrder, canShowOrderTracking, getCustomerOrderSummary, needsStripePayment } from "@/services/orderService";
import type { CustomerOrder, CustomerOrderSummary } from "@/services/orderService";
import { applyReferralCode, getLoyaltySummary, getReferralDetails, redeemLoyaltyPoints, updateMarketingPreferences } from "@/services/loyaltyService";
import type { LoyaltySummary } from "@/services/loyaltyService";
import "./account.css";

export default function AccountPage() {
  const router = useRouter();
  const { user, loading, error: sessionError, clearUser } = useAuth();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [addressesLoadError, setAddressesLoadError] = useState("");
  const [addressRetry, setAddressRetry] = useState(0);
  const [orderSummary, setOrderSummary] = useState<CustomerOrderSummary | null>(null);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState("");
  const [ordersRetry, setOrdersRetry] = useState(0);
  const [cancellingOrderId, setCancellingOrderId] = useState("");
  const [ordersSuccess, setOrdersSuccess] = useState("");
  const [cancellationTarget, setCancellationTarget] = useState<CustomerOrder | null>(null);
  const [addressBusy, setAddressBusy] = useState(false);
  const [addressError, setAddressError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addressForm, setAddressForm] = useState({
    label: "HOME" as "HOME" | "WORK" | "CUSTOM",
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
  });
  const [loyalty, setLoyalty] = useState<LoyaltySummary | null>(null);
  const [loyaltyLoading, setLoyaltyLoading] = useState(false);
  const [loyaltyError, setLoyaltyError] = useState("");
  const [loyaltySuccess, setLoyaltySuccess] = useState("");
  const [referralCode, setReferralCode] = useState("");
  const [referralInput, setReferralInput] = useState("");
  const [referralExpiry, setReferralExpiry] = useState("");
  const [referralRewardCount, setReferralRewardCount] = useState(0);

  useEffect(() => {
    if (!loading && !sessionError && user?.role === "SUPER_ADMIN") router.replace("/admin/dashboard");
  }, [loading, sessionError, user, router]);

  useEffect(() => {
    if (!loading && user) {
      setAddressesLoading(true);
      setAddressesLoadError("");
      listAddresses()
        .then(setAddresses)
        .catch((requestError) => setAddressesLoadError(requestError instanceof Error ? requestError.message : "Unable to load addresses."))
        .finally(() => setAddressesLoading(false));
    }
  }, [addressRetry, loading, user]);

  useEffect(() => {
    if (!loading && user) {
      setOrdersLoading(true);
      setOrdersError("");
      getCustomerOrderSummary()
        .then(setOrderSummary)
        .catch((requestError) => setOrdersError(requestError instanceof Error ? requestError.message : "Unable to load order summary."))
        .finally(() => setOrdersLoading(false));
    }
  }, [loading, ordersRetry, user]);

  useEffect(() => {
    if (loading || !user) return;
    setLoyaltyLoading(true);
    setLoyaltyError("");
    Promise.all([getLoyaltySummary(), getReferralDetails().catch(() => null)])
      .then(([summary, referral]) => {
        setLoyalty(summary);
        if (referral) {
          setReferralCode(referral.code);
          setReferralExpiry(referral.expiresAt);
          setReferralRewardCount(referral.rewardedCount);
        }
      })
      .catch((requestError) => setLoyaltyError(requestError instanceof Error ? requestError.message : "Unable to load rewards."))
      .finally(() => setLoyaltyLoading(false));
  }, [loading, user]);

  async function signOut() {
    setError("");
    setBusy(true);
    try {
      await logout();
      clearUser();
      router.replace("/login");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to sign out.");
    } finally {
      setBusy(false);
    }
  }

  function resetAddressForm() {
    setEditingId(null);
    setAddressForm({ label: "HOME", customLabel: "", recipientName: "", phone: "", country: "", city: "", area: "", streetAddress: "", building: "", apartment: "", postalCode: "", deliveryInstructions: "", isDefault: false });
  }

  function editAddress(address: CustomerAddress) {
    setEditingId(address.id);
    setAddressForm({
      label: address.label,
      customLabel: address.customLabel ?? "",
      recipientName: address.recipientName,
      phone: address.phone,
      country: address.country ?? "",
      city: address.city ?? "",
      area: address.area ?? "",
      streetAddress: address.streetAddress,
      building: address.building ?? "",
      apartment: address.apartment ?? "",
      postalCode: address.postalCode ?? "",
      deliveryInstructions: address.deliveryInstructions ?? "",
      isDefault: address.isDefault
    });
  }

  async function saveAddress() {
    if (!editingId && addresses.length >= 5) {
      setAddressError("You can save up to 5 delivery addresses. Delete one before adding another.");
      return;
    }
    const requiredFields = [addressForm.recipientName, addressForm.phone, addressForm.streetAddress];
    if (requiredFields.some((value) => !value.trim()) || (addressForm.label === "CUSTOM" && !addressForm.customLabel.trim())) {
      setAddressError("Complete all required address fields before saving.");
      return;
    }
    if (addressForm.phone.replace(/\D/g, "").length < 7) {
      setAddressError("Enter a phone number with at least 7 digits.");
      return;
    }
    setAddressBusy(true);
    setAddressError("");
    try {
      const addressInput = {
        ...addressForm,
        customLabel: addressForm.label === "CUSTOM" ? addressForm.customLabel.trim() : undefined,
        area: addressForm.area.trim() || undefined,
        building: addressForm.building.trim() || undefined,
        apartment: addressForm.apartment.trim() || undefined,
        postalCode: addressForm.postalCode.trim() || undefined,
        deliveryInstructions: addressForm.deliveryInstructions.trim() || undefined
      };
      const saved = editingId ? await updateAddress(editingId, addressInput) : await createAddress(addressInput);
      setAddresses((current) => editingId ? current.map((item) => item.id === editingId ? saved : item) : [saved, ...current]);
      if (saved.isDefault) setAddresses((current) => current.map((item) => ({ ...item, isDefault: item.id === saved.id })));
      resetAddressForm();
    } catch (requestError) {
      setAddressError(requestError instanceof Error ? requestError.message : "Unable to save address.");
    } finally {
      setAddressBusy(false);
    }
  }

  async function makeDefault(addressId: string) {
    setAddressBusy(true);
    setAddressError("");
    try {
      const saved = await setDefaultAddress(addressId);
      setAddresses((current) => current.map((item) => ({ ...item, isDefault: item.id === saved.id })));
    } catch (requestError) {
      setAddressError(requestError instanceof Error ? requestError.message : "Unable to update default address.");
    } finally {
      setAddressBusy(false);
    }
  }

  async function removeAddress(addressId: string) {
    setAddressBusy(true);
    setAddressError("");
    try {
      await deleteAddress(addressId);
      setAddresses((current) => current.filter((item) => item.id !== addressId));
    } catch (requestError) {
      setAddressError(requestError instanceof Error ? requestError.message : "Unable to delete address.");
    } finally {
      setAddressBusy(false);
    }
  }

  async function redeemPoints() {
      if (!loyalty || loyalty.balance < 5000) {
        setLoyaltyError("You need at least 5,000 points to redeem (5,000 points = 200 bonus).");
        return;
      }
      setLoyaltyError("");
      setLoyaltySuccess("");
      try {
        const result = await redeemLoyaltyPoints(5000, `account-redeem-${Date.now()}`);
        setLoyalty(await getLoyaltySummary());
        setLoyaltySuccess(result.alreadyApplied ? "This redemption was already applied." : "Redeemed 5,000 points for 200 bonus credit.");
      } catch (requestError) {
        setLoyaltyError(requestError instanceof Error ? requestError.message : "Unable to redeem points.");
      }
  }

  async function applyReferral() {
      setLoyaltyError("");
      setLoyaltySuccess("");
      try {
        await applyReferralCode(referralInput.trim());
        setLoyaltySuccess("Referral code applied.");
        setReferralInput("");
      } catch (requestError) {
        setLoyaltyError(requestError instanceof Error ? requestError.message : "Unable to apply referral.");
      }
  }

  async function saveMarketingPreference(field: "promotionalEmail" | "promotionalPush" | "abandonedCartEmail", checked: boolean) {
      if (!loyalty) return;
      setLoyaltyError("");
      try {
        const next = { ...loyalty.marketing, [field]: checked };
        const saved = await updateMarketingPreferences({
          promotionalEmail: next.promotionalEmail,
          promotionalPush: next.promotionalPush,
          abandonedCartEmail: next.abandonedCartEmail
        });
        setLoyalty((current) => current ? { ...current, marketing: saved } : current);
        setLoyaltySuccess("Marketing preferences updated.");
      } catch (requestError) {
        setLoyaltyError(requestError instanceof Error ? requestError.message : "Unable to update preferences.");
    }
  }

  async function cancelRecentOrder(reason: string) {
    const order = cancellationTarget;
    if (!order?.canCancel) return;
    setCancellingOrderId(order.id);
    setOrdersError("");
    setOrdersSuccess("");
    try {
      await cancelCustomerOrder(order.id, reason);
      setOrdersSuccess(`Order #${order.orderReference} was cancelled.`);
      setCancellationTarget(null);
      setOrderSummary(await getCustomerOrderSummary());
    } catch (requestError) {
      setOrdersError(requestError instanceof Error ? requestError.message : "Unable to cancel this order.");
    } finally {
      setCancellingOrderId("");
    }
  }

  if (loading) return <AuthShell variant="customer" eyebrow="YOUR ACCOUNT" title="Checking your session" description="One moment while we securely load your BiteWay account." footer={<Link href="/">Back to BiteWay</Link>} loading><BiteWayLoading variant="inline" className="bw-loading--dark" /></AuthShell>;
  if (sessionError) return <AuthShell variant="customer" eyebrow="YOUR ACCOUNT" title="Session unavailable" description={sessionError} footer={<Link href="/">Back to BiteWay</Link>}><Link className="auth-submit auth-link-button" href="/login">Sign in again</Link></AuthShell>;
  if (!user) return <AuthShell
    variant="customer"
    eyebrow="YOUR BITEWAY ACCOUNT"
    title="Sign in to your account"
    description="Sign in once with your email or phone number to access your BiteWay account."
    footer={<>New to BiteWay? <Link href="/register">Create an account</Link></>}
  >
    <div className="account-role-options">
      <Link className="auth-submit" href="/login?next=%2Faccount">Sign in to BiteWay</Link>
      <Link className="auth-submit" href="/register">Create an account</Link>
    </div>
  </AuthShell>;

  const dashboardHref = user.role === "RIDER"
    ? "/rider/dashboard"
    : user.role === "RESTAURANT_OWNER" || user.role === "RESTAURANT"
      ? "/restaurant/dashboard"
      : user.role === "SUPER_ADMIN" || user.role === "ADMIN"
        ? "/admin/dashboard"
        : null;
  const dashboardButtonLabel = user.role === "RIDER"
    ? "Rider Dashboard"
    : user.role === "RESTAURANT_OWNER" || user.role === "RESTAURANT"
      ? "Restaurant Dashboard"
      : "Admin Dashboard";

  return <main className="commerce-page account-page">
    <Header />
    <div className="commerce-shell account-shell">
      <div className="account-page-intro">
        <span className="commerce-eyebrow">YOUR BITEWAY ACCOUNT</span>
        <div>
          <div><h1>Hello, {user.name.split(" ")[0]}</h1><p>Your profile, orders, saved addresses and payment cards in one place.</p></div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {dashboardHref && <Link className="commerce-action" href={dashboardHref}>{dashboardButtonLabel}</Link>}
            <Link className="commerce-action secondary" href="/restaurants">Explore restaurants</Link>
          </div>
        </div>
      </div>
      <div className="account-dashboard-grid">
        <section className="account-profile-card" aria-label="Account details">
          <div className="account-summary">
            <div className="account-avatar">{user.name.trim().charAt(0).toUpperCase()}</div>
            <div><strong>{user.name}</strong><span>{user.email}</span></div>
          </div>
          <dl className="account-details">
            <div><dt>Account type</dt><dd>{user.role.replaceAll("_", " ").toLowerCase()}</dd></div>
            <div><dt>Account status</dt><dd>{user.status.toLowerCase()}</dd></div>
            <div><dt>Email verified</dt><dd>{user.emailVerified ? "Verified" : "Not verified"}</dd></div>
          </dl>
          {error && <p className="auth-message error" role="alert">{error}</p>}
          {dashboardHref && <Link className="auth-submit" href={dashboardHref} style={{ textAlign: "center", textDecoration: "none", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 10 }}>{dashboardButtonLabel}</Link>}
          <button className="auth-submit account-signout" type="button" onClick={signOut} disabled={busy}>{busy ? "Signing out…" : "Sign out"}</button>
        </section>
        <section className="account-rewards" aria-label="Loyalty rewards">
          <div className="account-orders-heading"><h2>Rewards</h2><span>{loyalty?.balance ?? 0} points</span></div>
          {loyaltyLoading && <p className="account-order-empty" role="status">Loading rewards…</p>}
          {loyaltyError && <p className="auth-message error" role="alert">{loyaltyError}</p>}
          {loyaltySuccess && <p className="account-order-success" role="status">{loyaltySuccess}</p>}
          {loyalty && <>
            <div className="account-order-counts">
              <div><strong>{loyalty.lifetimeEarned}</strong><span>Earned</span></div>
              <div><strong>{loyalty.lifetimeRedeemed}</strong><span>Redeemed</span></div>
              <div><strong>{loyalty.transactions.filter((entry) => entry.type === "EARN").length}</strong><span>Earning entries</span></div>
            </div>
            <p style={{ margin: "0 0 12px", fontSize: 12, color: "var(--bw-muted, #647572)" }}>
              Earn <strong>20 pts</strong> per order · <strong>20 pts</strong> per friend referral · Redeem at <strong>5,000 pts = 200 bonus</strong>
            </p>
            <button type="button" className="commerce-action secondary" disabled={loyalty.balance < 5000} onClick={() => void redeemPoints()}>Redeem 5,000 points (200 bonus)</button>
            <div className="account-address-form">
              <h3>Referral</h3>
              <p>Your code: <strong>{referralCode || "Loading…"}</strong>{referralExpiry && <><br /><small>Expires {new Date(referralExpiry).toLocaleDateString()}</small></>}</p>
              <p>{referralRewardCount} successful referral{referralRewardCount === 1 ? "" : "s"}</p>
              <label>Apply a referral code<input value={referralInput} onChange={(event) => setReferralInput(event.target.value.toUpperCase())} placeholder="BW-XXXXXXXXXX" /></label>
              <button type="button" className="auth-submit" disabled={!/^BW-[A-Z0-9]{10}$/.test(referralInput)} onClick={() => void applyReferral()}>Apply referral</button>
            </div>
            <div className="account-address-form">
              <h3>Marketing consent</h3>
              <label className="account-address-default"><input type="checkbox" checked={loyalty.marketing.promotionalEmail} onChange={(event) => void saveMarketingPreference("promotionalEmail", event.target.checked)} /> Promotional email</label>
              <label className="account-address-default"><input type="checkbox" checked={loyalty.marketing.promotionalPush} onChange={(event) => void saveMarketingPreference("promotionalPush", event.target.checked)} /> Promotional notifications</label>
              <label className="account-address-default"><input type="checkbox" checked={loyalty.marketing.abandonedCartEmail} onChange={(event) => void saveMarketingPreference("abandonedCartEmail", event.target.checked)} /> Abandoned-cart reminder email</label>
            </div>
          </>}
        </section>
        <section className="account-orders">
      <div className="account-orders-heading"><h2>Your orders</h2><Link href="/orders">View all</Link></div>
      {ordersLoading && <p className="account-order-empty" role="status">Loading order summary…</p>}
      {ordersError && <p className="auth-message error" role="alert">{ordersError} <button type="button" className="auth-text-button" onClick={() => setOrdersRetry((current) => current + 1)}>Try again</button></p>}
      {ordersSuccess && <p className="account-order-success" role="status">{ordersSuccess}</p>}
      {!ordersLoading && !ordersError && orderSummary && <>
        <div className="account-order-counts">
          <div><strong>{orderSummary.counts.active}</strong><span>Active</span></div>
          <div><strong>{orderSummary.counts.completed}</strong><span>Completed</span></div>
          <div><strong>{orderSummary.counts.cancelled}</strong><span>Cancelled</span></div>
        </div>
        {orderSummary.recentOrders.length === 0
          ? <p className="account-order-empty">No orders yet. <Link href="/restaurants">Explore restaurants</Link></p>
          : <div className="account-order-recent">{orderSummary.recentOrders.map((order) => <article key={order.id}>
            <div><strong>{order.restaurant?.name ?? "Restaurant unavailable"}</strong><span>#{order.orderReference} · {needsStripePayment(order) ? "PAYMENT PENDING" : order.status.replaceAll("_", " ")}</span><small>{order.paymentMethod === "COD" ? order.type === "PICKUP" ? "Cash at pickup" : "Cash on delivery" : "Online"} · {order.paymentStatus.replaceAll("_", " ")}{order.paymentCollectionStatus === "COLLECTED" ? " · Cash confirmed" : order.paymentCollectionStatus === "UNVERIFIED" ? " · Payment unverified" : ""} · {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(order.total / 100)}</small>{order.cancellation && <small className="account-order-cancellation">Cancelled {new Date(order.cancellation.occurredAt).toLocaleString()}: {order.cancellation.reason}</small>}</div>
            <div className="account-order-recent-actions">
              {needsStripePayment(order) && <Link href={`/checkout?order_id=${encodeURIComponent(order.id)}`}>Resume payment</Link>}
              <Link href={`/orders/${encodeURIComponent(order.id)}`}>Details</Link>
              {canShowOrderTracking(order) && <Link href={`/orders/${encodeURIComponent(order.id)}/track`}>{order.type === "PICKUP" ? "Pickup" : "Track"}</Link>}
              {order.canCancel && <button type="button" disabled={cancellingOrderId === order.id} onClick={() => { setOrdersError(""); setCancellationTarget(order); }}>Cancel</button>}
            </div>
          </article>)}</div>}
      </>}
        </section>
      </div>
      <section className="account-addresses">
      <div className="account-address-heading"><h2>Saved addresses</h2><span>{addresses.length}/5 saved</span><button type="button" className="account-address-add" disabled={addresses.length >= 5} onClick={resetAddressForm}>Add address</button></div>
      <p className="account-address-empty">You can save up to 5 addresses.</p>
      {addressesLoading && <p className="account-address-empty" role="status">Loading saved addresses…</p>}
      {addressesLoadError && <p className="auth-message error" role="alert">{addressesLoadError} <button type="button" className="auth-text-button" onClick={() => setAddressRetry((current) => current + 1)}>Try again</button></p>}
      {!addressesLoading && !addressesLoadError && addresses.length === 0 && <p className="account-address-empty">No saved addresses yet.</p>}
      {addresses.map((address) => <article className="account-address-card" key={address.id}>
        <div><strong>{address.label === "CUSTOM" ? address.customLabel || "Custom" : address.label}</strong>{address.isDefault && <span>DEFAULT</span>}<p>{address.recipientName} · {address.phone}<br />{[address.building, address.apartment, address.streetAddress, address.area, address.city, address.country, address.postalCode].filter(Boolean).join(", ")}</p>{address.deliveryInstructions && <small>{address.deliveryInstructions}</small>}</div>
        <div className="account-address-actions"><button type="button" disabled={addressBusy} onClick={() => editAddress(address)}>Edit</button>{!address.isDefault && <button type="button" disabled={addressBusy} onClick={() => void makeDefault(address.id)}>Set default</button>}<button type="button" disabled={addressBusy} onClick={() => void removeAddress(address.id)}>Delete</button></div>
      </article>)}
      <div className="account-address-form">
        <h3>{editingId ? "Edit address" : "New address"}</h3>
        <div className="account-address-fields">
          <label>Label<select value={addressForm.label} onChange={(event) => setAddressForm((current) => ({ ...current, label: event.target.value as "HOME" | "WORK" | "CUSTOM" }))}><option value="HOME">Home</option><option value="WORK">Work</option><option value="CUSTOM">Custom</option></select></label>
          {addressForm.label === "CUSTOM" && <label>Custom label<input required value={addressForm.customLabel} onChange={(event) => setAddressForm((current) => ({ ...current, customLabel: event.target.value }))} /></label>}
          <label>Recipient name<input required value={addressForm.recipientName} onChange={(event) => setAddressForm((current) => ({ ...current, recipientName: event.target.value }))} /></label>
          <label>Phone<input type="tel" required minLength={7} value={addressForm.phone} onChange={(event) => setAddressForm((current) => ({ ...current, phone: event.target.value }))} /></label>
          <label>Country (optional)<input value={addressForm.country} onChange={(event) => setAddressForm((current) => ({ ...current, country: event.target.value }))} /></label>
          <label>City (optional)<input value={addressForm.city} onChange={(event) => setAddressForm((current) => ({ ...current, city: event.target.value }))} /></label>
          <label>Area<input value={addressForm.area} onChange={(event) => setAddressForm((current) => ({ ...current, area: event.target.value }))} /></label>
          <label>Street address<input required value={addressForm.streetAddress} onChange={(event) => setAddressForm((current) => ({ ...current, streetAddress: event.target.value }))} /></label>
          <label>Building<input value={addressForm.building} onChange={(event) => setAddressForm((current) => ({ ...current, building: event.target.value }))} /></label>
          <label>Apartment<input value={addressForm.apartment} onChange={(event) => setAddressForm((current) => ({ ...current, apartment: event.target.value }))} /></label>
          <label>Postal code<input value={addressForm.postalCode} onChange={(event) => setAddressForm((current) => ({ ...current, postalCode: event.target.value }))} /></label>
          <label>Delivery instructions<textarea value={addressForm.deliveryInstructions} onChange={(event) => setAddressForm((current) => ({ ...current, deliveryInstructions: event.target.value }))} /></label>
          <label className="account-address-default"><input type="checkbox" checked={addressForm.isDefault} onChange={(event) => setAddressForm((current) => ({ ...current, isDefault: event.target.checked }))} /> Set as default</label>
        </div>
        <button type="button" className="auth-submit" disabled={addressBusy} onClick={() => void saveAddress()}>{addressBusy && <BiteWayLoading variant="button" message="Saving address" />}{addressBusy ? "Saving…" : editingId ? "Save changes" : "Save address"}</button>
      </div>
      </section>
      {addressError && <p className="auth-message error" role="alert">{addressError}</p>}
      {user.role === "CUSTOMER" && <CustomerPreferencesSection />}
      {user.role === "CUSTOMER" && <SavedCardsSection />}
      <CancellationDialog
        open={Boolean(cancellationTarget)}
        title={cancellationTarget ? `Cancel order #${cancellationTarget.orderReference}?` : "Cancel order?"}
        description="Customers may cancel only while an order is still PLACED, before the restaurant accepts it. This action will be recorded in the order history."
        confirmLabel="Cancel order"
        loading={Boolean(cancellationTarget && cancellingOrderId === cancellationTarget.id)}
        error={ordersError}
        onClose={() => setCancellationTarget(null)}
        onConfirm={(reason) => void cancelRecentOrder(reason)}
      />
    </div>
  </main>;
}

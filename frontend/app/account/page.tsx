"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { Header } from "@/components/layout/Header";
import { CustomerStateBanner, SkeletonOrderList } from "@/components/loading/CustomerSkeletons";
import { useAuth } from "@/components/auth/AuthProvider";
import { CancellationDialog } from "@/components/orders/CancellationDialog";
import { CustomerPreferencesSection } from "@/components/account/CustomerPreferencesSection";
import { SavedCardsSection } from "@/components/account/SavedCardsSection";
import { logout } from "@/services/authService";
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
  const [orderSummary, setOrderSummary] = useState<CustomerOrderSummary | null>(null);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState("");
  const [ordersRetry, setOrdersRetry] = useState(0);
  const [cancellingOrderId, setCancellingOrderId] = useState("");
  const [ordersSuccess, setOrdersSuccess] = useState("");
  const [cancellationTarget, setCancellationTarget] = useState<CustomerOrder | null>(null);
  const [loyalty, setLoyalty] = useState<LoyaltySummary | null>(null);
  const [loyaltyLoading, setLoyaltyLoading] = useState(false);
  const [loyaltyRetry, setLoyaltyRetry] = useState(0);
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
  }, [loading, loyaltyRetry, user]);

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
          <div><h1>Hello, {user.name.split(" ")[0]}</h1><p>Your profile, orders, rewards and payment cards in one place.</p></div>
          <div className="csp-inline-b0b86e4d7575">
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
          {dashboardHref && <Link className="auth-submit csp-inline-f40a61309510" href={dashboardHref} >{dashboardButtonLabel}</Link>}
          <button className="auth-submit account-signout" type="button" onClick={signOut} disabled={busy}>{busy ? "Signing out…" : "Sign out"}</button>
        </section>
        <section className="account-rewards" aria-label="Loyalty rewards">
          <div className="account-orders-heading"><h2>Rewards</h2><span>{loyalty?.balance ?? 0} points</span></div>
          {loyaltyLoading && (
            <div className="bw-skel-panel" role="status" aria-label="Loading rewards">
              <div className="bw-skel-line bw-skel-line--mid bw-shimmer" />
              <div className="bw-skel-line bw-shimmer" />
              <div className="bw-skel-line bw-skel-line--short bw-shimmer" />
            </div>
          )}
          {!loyaltyLoading && loyaltyError && (
            <CustomerStateBanner
              title="Rewards could not be loaded"
              message={loyaltyError}
              onRetry={() => setLoyaltyRetry((current) => current + 1)}
            />
          )}
          {loyaltySuccess && <p className="account-order-success" role="status">{loyaltySuccess}</p>}
          {loyalty && <>
            <div className="account-order-counts">
              <div><strong>{loyalty.lifetimeEarned}</strong><span>Earned</span></div>
              <div><strong>{loyalty.lifetimeRedeemed}</strong><span>Redeemed</span></div>
              <div><strong>{loyalty.transactions.filter((entry) => entry.type === "EARN").length}</strong><span>Earning entries</span></div>
            </div>
            <p className="csp-inline-5222bf9f6b8d">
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
      {ordersLoading && <SkeletonOrderList count={2} />}
      {!ordersLoading && ordersError && (
        <CustomerStateBanner
          title="Order summary could not be loaded"
          message={ordersError}
          onRetry={() => setOrdersRetry((current) => current + 1)}
        />
      )}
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
      {user.role === "CUSTOMER" && (
        <>
          <CustomerPreferencesSection />
          <SavedCardsSection />
        </>
      )}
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

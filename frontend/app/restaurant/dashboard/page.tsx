"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Home, MessageCircle, MessageSquareHeart, X } from "lucide-react";
import { BadgePercent, Banknote, Bell, Boxes, ChartNoAxesColumn, ClipboardList, LayoutDashboard, Megaphone, Settings, SlidersHorizontal, Star, Tags, Utensils } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useMobileDrawerEffect } from "@/utils/useMobileDrawerEffect";
import { logout } from "@/services/authService";
import { getAdminManagedRestaurantDashboard, getRestaurantOwnerDashboard } from "@/services/restaurantOwnerService";
import type { RestaurantOwnerDashboard } from "@/services/restaurantOwnerService";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { BrandLogo } from "@/components/layout/BrandLogo";
import { WorkspaceLoadingSkeleton } from "@/components/workspace/WorkspaceLoadingSkeleton";
import { NOTIFICATION_RECEIVED_EVENT } from "@/services/notificationService";
import { openLiveChatBox } from "@/services/floatingDockEvents";
import type { AppNotification } from "@/services/notificationService";

const RestaurantOperations = dynamic(
  () => import("@/components/restaurant/RestaurantOperations").then((m) => m.RestaurantOperations),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading menu and orders…" /> }
);
const OwnerLiveMapPanel = dynamic(
  () => import("@/components/restaurant/OwnerLiveMapPanel").then((m) => m.OwnerLiveMapPanel),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading live dispatch map…" /> }
);
const RestaurantAnalytics = dynamic(
  () => import("@/components/restaurant/RestaurantAnalytics").then((m) => m.RestaurantAnalytics),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading analytics…" /> }
);
const RestaurantOverviewPanel = dynamic(
  () => import("@/components/restaurant/RestaurantOverviewPanel").then((m) => m.RestaurantOverviewPanel),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading restaurant overview…" /> }
);
const RestaurantBranchesPanel = dynamic(
  () => import("@/components/restaurant/RestaurantBranchesPanel").then((m) => m.RestaurantBranchesPanel),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading branches…" /> }
);
const RestaurantCashReturnsPanel = dynamic(
  () => import("@/components/restaurant/RestaurantCashReturnsPanel").then((m) => m.RestaurantCashReturnsPanel),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading rider cash returns…" /> }
);
const RestaurantProfileEditor = dynamic(
  () => import("@/components/restaurant/RestaurantProfileEditor").then((m) => m.RestaurantProfileEditor),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading profile settings…" /> }
);
const RestaurantResubmissionForm = dynamic(
  () => import("@/components/restaurant/RestaurantWorkspaceModules").then((m) => m.RestaurantResubmissionForm)
);
const RestaurantWorkspaceModules = dynamic(
  () => import("@/components/restaurant/RestaurantWorkspaceModules").then((m) => m.RestaurantWorkspaceModules),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading workspace module…" /> }
);
const MenuCustomizationsPanel = dynamic(
  () => import("@/components/restaurant/MenuCustomizationsPanel").then((m) => m.MenuCustomizationsPanel),
  { loading: () => <WorkspaceLoadingSkeleton label="Loading menu customizations…" /> }
);

type RestaurantSection = "overview" | "orders" | "menu" | "customizations" | "inventory" | "promotions" | "marketing" | "reviews" | "earnings" | "cash-returns" | "account";

export default function RestaurantOwnerDashboardPage() {
  const router = useRouter();
  const { user, loading: sessionLoading, clearUser } = useAuth();
  const [dashboard, setDashboard] = useState<RestaurantOwnerDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeSection, setActiveSection] = useState<RestaurantSection>("overview");
  const [adminRestaurantId, setAdminRestaurantId] = useState<string | null>(null);
  const [pendingOrders, setPendingOrders] = useState(0);
  const [newOrderAlert, setNewOrderAlert] = useState<AppNotification | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  useMobileDrawerEffect(sidebarOpen, closeSidebar, 851);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login"); return; }
    const selectedRestaurantId = new URLSearchParams(window.location.search).get("restaurantId");
    if (selectedRestaurantId) {
      if (user.role !== "SUPER_ADMIN") { router.replace("/account"); return; }
      setAdminRestaurantId(selectedRestaurantId);
      getAdminManagedRestaurantDashboard(selectedRestaurantId)
        .then(setDashboard)
        .catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Unable to load dashboard"))
        .finally(() => setLoading(false));
      return;
    }
    if (user.role !== "RESTAURANT_OWNER" && user.role !== "RESTAURANT") { router.replace("/account"); return; }
    getRestaurantOwnerDashboard()
      .then(setDashboard)
      .catch((requestError) => setError(requestError instanceof Error ? requestError.message : "Unable to load dashboard"))
      .finally(() => setLoading(false));
  }, [router, sessionLoading, user]);

  useEffect(() => {
    const receiveNotification = (event: Event) => {
      const notification = (event as CustomEvent<AppNotification>).detail;
      if (notification?.type === "ORDER_PLACED") setNewOrderAlert(notification);
    };
    window.addEventListener(NOTIFICATION_RECEIVED_EVENT, receiveNotification);
    return () => window.removeEventListener(NOTIFICATION_RECEIVED_EVENT, receiveNotification);
  }, []);

  async function signOut() {
    setSigningOut(true);
    setSignOutError("");
    try {
      await logout();
      clearUser();
      router.replace("/login");
    } catch (requestError) {
      setSignOutError(requestError instanceof Error ? requestError.message : "Unable to sign out.");
    } finally {
      setSigningOut(false);
    }
  }

  function navigateTo(section: RestaurantSection) {
    setActiveSection(section);
    setSidebarOpen(false);
  }

  if (sessionLoading || loading) return <WorkspaceLoadingSkeleton label="Loading restaurant workspace" />;
  if (error) return <main className="owner-dashboard owner-loading"><h1>Restaurant account unavailable</h1><p>{error}</p>{signOutError && <p role="alert">{signOutError}</p>}{adminRestaurantId ? <button onClick={() => router.replace("/admin/restaurants")} className="owner-primary">Back to restaurants</button> : <button disabled={signingOut} onClick={() => void signOut()} className="owner-primary">{signingOut ? "Signing out…" : "Sign out"}</button>}</main>;
  if (!dashboard) return null;

  const status = dashboard.restaurant.status;
  const approved = status === "APPROVED" || status === "ACTIVE";
  const operationsEnabled = approved || Boolean(adminRestaurantId);
  const rejected = status === "REJECTED";
  const suspended = dashboard.account.status === "SUSPENDED";

  if (!approved && !adminRestaurantId) {
    return <main className="owner-dashboard workspace-verification-shell">
      <section className="owner-status-card pending workspace-verification-card">
        <div className="workspace-verification-heading">
          <span className="workspace-verification-eyebrow">RESTAURANT VERIFICATION</span>
          <span className={`owner-status ${status.toLowerCase()}`}>{status}</span>
        </div>
        <h1 className="workspace-verification-title">
          {rejected ? "Application Not Approved" : suspended ? "Restaurant Account Suspended" : "Account Not Approved Yet"}
        </h1>
        <p className="workspace-verification-copy">
          {rejected
            ? dashboard.restaurant.rejectionReason || "Your restaurant application was rejected by Admin. You can update your details below and resubmit."
            : suspended
              ? "Your restaurant account is currently suspended. Please contact BiteWay support."
              : "Your restaurant account is awaiting Super Admin review. Your full Restaurant Dashboard will unlock here once approved."}
        </p>
        {rejected && <RestaurantResubmissionForm dashboard={dashboard} onResubmitted={setDashboard} />}
        <div className="workspace-verification-actions">
          <button type="button" className="owner-primary" onClick={() => void getRestaurantOwnerDashboard().then(setDashboard).catch((err) => setError(err instanceof Error ? err.message : "Unable to refresh status."))}>
            Refresh Status
          </button>
          <Link href="/account" className="rider-availability-toggle offline-action workspace-verification-link">
            Back to Account
          </Link>
          <Link href="/" className="workspace-home-link" aria-label="Back to BiteWay home"><Home size={16} aria-hidden="true" /><span>Home</span></Link>
        </div>
      </section>
    </main>;
  }

  const heading = activeSection === "overview" ? adminRestaurantId ? "Management overview" : "Restaurant overview"
    : activeSection === "orders" ? "Incoming orders"
      : activeSection === "menu" ? "Menu and products"
        : activeSection === "customizations" ? "Menu Customizations & Add-ons"
        : activeSection === "inventory" ? "Menu inventory"
          : activeSection === "promotions" ? "Promotions & deals"
            : activeSection === "marketing" ? "Marketing & highlights"
            : activeSection === "reviews" ? "Customer reviews"
              : activeSection === "earnings" ? "Earnings & payouts"
    : activeSection === "cash-returns" ? "Rider cash returns"
      : "Restaurant account";

  return <main className={`owner-dashboard restaurant-workspace${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}>
    <section className="owner-main">
      <header className="owner-header"><button className="owner-menu-toggle" type="button" aria-label={sidebarOpen ? "Close navigation" : sidebarCollapsed ? "Expand navigation" : "Collapse navigation"} aria-expanded={sidebarOpen} onClick={() => { if (window.matchMedia("(max-width: 850px)").matches) setSidebarOpen((open) => !open); else setSidebarCollapsed((collapsed) => !collapsed); }} /><span>{adminRestaurantId ? "Super Admin restaurant management" : "Restaurant workspace"}</span><div className="owner-header-user"><NotificationBell /><Link href="/" className="workspace-home-link" aria-label="Back to BiteWay home"><Home size={16} aria-hidden="true" /><span>Home</span></Link><div><strong>{adminRestaurantId ? dashboard.restaurant.name : dashboard.account.name}</strong><small>{adminRestaurantId ? "Selected restaurant" : dashboard.account.email}</small></div></div></header>
      {sidebarOpen && <button className="owner-menu-backdrop" type="button" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
      <nav className={`owner-navigation-menu${sidebarOpen ? " open" : ""}`} aria-label="Restaurant navigation">
        <div className="owner-drawer-head">
          <Link href={adminRestaurantId ? "/admin/restaurants" : "/restaurant/dashboard"} className="owner-brand" onClick={() => setSidebarOpen(false)}><BrandLogo className="owner-brand-logo" /><strong><small>{adminRestaurantId ? "ADMIN" : "RESTAURANT"}</small></strong></Link>
          <button type="button" className="owner-drawer-close" aria-label="Close navigation menu" onClick={() => setSidebarOpen(false)}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="owner-navigation-links">
          <button className={activeSection === "overview" ? "active" : ""} type="button" onClick={() => navigateTo("overview")}><span><LayoutDashboard size={17} strokeWidth={1.8} aria-hidden="true" /></span> Overview</button>
          {operationsEnabled && <>
            <button className={activeSection === "menu" ? "active" : ""} type="button" onClick={() => navigateTo("menu")}><span><Utensils size={17} strokeWidth={1.8} aria-hidden="true" /></span> Menu</button>
            <button className={activeSection === "customizations" ? "active" : ""} type="button" onClick={() => navigateTo("customizations")}><span><SlidersHorizontal size={17} strokeWidth={1.8} aria-hidden="true" /></span> Customizations</button>
            <button type="button" onClick={() => navigateTo("menu")}><span><Tags size={17} strokeWidth={1.8} aria-hidden="true" /></span> Categories</button>
            <button className={activeSection === "orders" ? "active" : ""} type="button" onClick={() => navigateTo("orders")}><span><ClipboardList size={17} strokeWidth={1.8} aria-hidden="true" /></span> Orders{pendingOrders > 0 && <small className="owner-nav-badge">{pendingOrders > 99 ? "99+" : pendingOrders}</small>}</button>
            <button className={activeSection === "inventory" ? "active" : ""} type="button" onClick={() => navigateTo("inventory")}><span><Boxes size={17} strokeWidth={1.8} aria-hidden="true" /></span> Inventory</button>
            {!adminRestaurantId && <button className={activeSection === "promotions" ? "active" : ""} type="button" onClick={() => navigateTo("promotions")}><span><BadgePercent size={17} strokeWidth={1.8} aria-hidden="true" /></span> Promotions</button>}
            {!adminRestaurantId && <button className={activeSection === "marketing" ? "active" : ""} type="button" onClick={() => navigateTo("marketing")}><span><Megaphone size={17} strokeWidth={1.8} aria-hidden="true" /></span> Marketing</button>}
            {!adminRestaurantId && <button className={activeSection === "reviews" ? "active" : ""} type="button" onClick={() => navigateTo("reviews")}><span><Star size={17} strokeWidth={1.8} aria-hidden="true" /></span> Reviews</button>}
            <button className={activeSection === "earnings" ? "active" : ""} type="button" onClick={() => navigateTo("earnings")}><span><ChartNoAxesColumn size={17} strokeWidth={1.8} aria-hidden="true" /></span> Earnings</button>
            {!adminRestaurantId && <button className={activeSection === "cash-returns" ? "active" : ""} type="button" onClick={() => navigateTo("cash-returns")}><span><Banknote size={17} strokeWidth={1.8} aria-hidden="true" /></span> Rider cash</button>}
            <Link href="/notifications" onClick={() => setSidebarOpen(false)}><span><Bell size={17} strokeWidth={1.8} aria-hidden="true" /></span> Notifications</Link>
          </>}
          <button type="button" onClick={() => { setSidebarOpen(false); openLiveChatBox(); }}><span><MessageCircle size={17} strokeWidth={1.8} aria-hidden="true" /></span> Live Chat</button>
          <Link href="/community" onClick={() => setSidebarOpen(false)}><span><MessageSquareHeart size={17} strokeWidth={1.8} aria-hidden="true" /></span> Community</Link>
          <button className={activeSection === "account" ? "active" : ""} type="button" onClick={() => navigateTo("account")}><span><Settings size={17} strokeWidth={1.8} aria-hidden="true" /></span> Account</button>
        </div>
        {adminRestaurantId
          ? <button className="owner-signout" onClick={() => router.push("/admin/restaurants")}><span>↩</span> Back to restaurants</button>
          : <div className="owner-drawer-footer">
              <div className="owner-drawer-account">
                <strong>{dashboard.account.name}</strong>
                <small>{dashboard.account.email}</small>
              </div>
              <button className="owner-signout" disabled={signingOut} onClick={() => void signOut()}><span>↪</span> {signingOut ? "Signing out…" : "Sign out"}</button>
            </div>}
      </nav>
      {newOrderAlert && approved && <div className="owner-new-order-alert owner-global-toast" role="status"><span>New order</span><strong>{newOrderAlert.title}</strong><p>{newOrderAlert.message}</p><button type="button" onClick={() => { setNewOrderAlert(null); navigateTo("orders"); }}>View orders</button><button type="button" aria-label="Dismiss new order alert" onClick={() => setNewOrderAlert(null)}>×</button></div>}
      <div className={`owner-content restaurant-workspace-content${operationsEnabled && activeSection === "overview" ? "" : " bw-dash-view"}`}>
        {signOutError && <p className="owner-operations-error" role="alert">{signOutError}</p>}
        {!(operationsEnabled && activeSection === "overview") && (
          <div className="owner-heading"><div><span>RESTAURANT WORKSPACE</span><h1>{approved ? heading : rejected ? "Application needs attention" : suspended ? "Account suspended" : "Application in review"}</h1><p>{activeSection === "overview" ? "A clear view of today's orders, sales and kitchen activity." : activeSection === "orders" ? "Review incoming orders and move each order through preparation." : activeSection === "menu" ? "Manage categories, dishes, pricing, and live availability." : activeSection === "customizations" ? "Configure add-on groups, required choices, and option prices." : activeSection === "inventory" ? "Track stock levels and low-availability menu items." : activeSection === "promotions" ? "Create promotional codes, eligibility rules, and seasonal offers." : activeSection === "marketing" ? "Launch featured placements and restaurant visibility campaigns." : activeSection === "reviews" ? "Monitor customer feedback and follow up on ratings." : activeSection === "earnings" ? "Inspect revenue, commissions, settlements, and order breakdowns." : activeSection === "cash-returns" ? "Review COD cash handoffs and pending reconciliation entries." : activeSection === "account" ? "Update restaurant profile details, operating hours, and branches." : "Manage your restaurant operations from one workspace."}</p></div><span className={`owner-status ${status.toLowerCase()}`}>{status}</span></div>
        )}
        {!approved && !adminRestaurantId && activeSection === "overview" && <section className={`owner-status-card ${rejected ? "rejected" : suspended ? "suspended" : "pending"}`}>
          <span>{approved ? "✓" : rejected ? "!" : suspended ? "Ⅱ" : "◷"}</span>
          <div><h2>{approved ? "Approved" : rejected ? "Application rejected" : suspended ? "Account suspended" : "Verification is pending"}</h2><p>{rejected ? dashboard.restaurant.rejectionReason || "The Super Admin did not provide an additional reason." : suspended ? "Operational features are restricted until account suspension is reviewed." : "Your restaurant application is awaiting email and Super Admin review."}</p></div>
        </section>}
        {operationsEnabled && activeSection === "overview" && (
          <RestaurantOverviewPanel
            restaurantName={dashboard.restaurant.name}
            adminRestaurantId={adminRestaurantId ?? undefined}
            onNavigateSection={(section) => navigateTo(section)}
          />
        )}
        {operationsEnabled && activeSection === "earnings" && <RestaurantAnalytics section="earnings" adminRestaurantId={adminRestaurantId ?? undefined} />}
        {operationsEnabled && activeSection === "cash-returns" && !adminRestaurantId && <RestaurantCashReturnsPanel />}
        {operationsEnabled && (activeSection === "inventory" || activeSection === "promotions" || activeSection === "marketing" || activeSection === "reviews") && (
          <RestaurantWorkspaceModules section={activeSection} adminRestaurantId={adminRestaurantId ?? undefined} />
        )}
        {operationsEnabled && activeSection === "customizations" && (
          <MenuCustomizationsPanel adminRestaurantId={adminRestaurantId ?? undefined} />
        )}
        {operationsEnabled && (activeSection === "menu" || activeSection === "orders") && <div className="owner-operations-slot">
          {activeSection === "orders" && !adminRestaurantId && <OwnerLiveMapPanel />}
          <RestaurantOperations
            view={activeSection === "menu" ? "menu" : "orders"}
            adminRestaurantId={adminRestaurantId ?? undefined}
            onPendingOrdersChange={setPendingOrders}
          />
        </div>}
        {operationsEnabled && activeSection === "account" && <><RestaurantProfileEditor dashboard={dashboard} adminRestaurantId={adminRestaurantId ?? undefined} onUpdated={setDashboard} />{!adminRestaurantId && <RestaurantBranchesPanel />}</>}
        {!approved && !adminRestaurantId && activeSection === "account" && <section className="owner-profile-grid">
          <article><span>RESTAURANT</span><h2>{dashboard.restaurant.name}</h2><p>{dashboard.restaurant.description || "No description submitted."}</p></article>
          <article><span>ADDRESS</span><strong>{dashboard.restaurant.address}</strong></article>
          <article><span>CONTACT</span><strong>{dashboard.restaurant.contactPhone || "Not submitted"}</strong><small>{dashboard.restaurant.contactEmail || "Not submitted"}</small></article>
          <article><span>CUISINE</span><strong>{dashboard.restaurant.cuisineCategory || "Not submitted"}</strong></article>
          <article><span>OPERATING HOURS</span><strong>{dashboard.restaurant.operatingHours || "Not submitted"}</strong></article>
          <article><span>EMAIL STATUS</span><strong>{dashboard.account.emailVerified ? "Verified" : "Pending OTP verification"}</strong></article>
        </section>}
        {!approved && !adminRestaurantId && rejected && activeSection === "account" && <section className="owner-resubmit"><h2>Resubmit after changes</h2><RestaurantResubmissionForm dashboard={dashboard} onResubmitted={setDashboard} /></section>}
      </div>
    </section>
  </main>;
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { BrandLogo } from "@/components/layout/BrandLogo";
import { getLoyaltySummary, updateMarketingPreferences, type LoyaltySummary } from "@/services/loyaltyService";

const CUSTOMER_ROUTES = [
  "/menu",
  "/restaurants",
  "/deals",
  "/community",
  "/cart",
  "/checkout",
  "/orders",
  "/account",
  "/support",
];

export function CustomerFooter({ footerText, homepage = false }: { footerText?: string; homepage?: boolean }) {
  const pathname = usePathname();
  const { user } = useAuth();
  const [marketing, setMarketing] = useState<LoyaltySummary["marketing"] | null>(null);
  const [marketingBusy, setMarketingBusy] = useState(false);
  const [marketingMessage, setMarketingMessage] = useState("");
  const onHomepage = pathname === "/";
  const onCustomerRoute = pathname === "/notifications"
    ? user?.role === "CUSTOMER"
    : pathname !== null && CUSTOMER_ROUTES.some((route) =>
      pathname === route || pathname.startsWith(`${route}/`)
    );

  async function toggleMarketingEmail() {
    if (!marketing || marketingBusy) return;
    setMarketingBusy(true);
    setMarketingMessage("");
    try {
      const saved = await updateMarketingPreferences({
        promotionalEmail: !marketing.promotionalEmail,
        promotionalPush: marketing.promotionalPush,
        abandonedCartEmail: marketing.abandonedCartEmail
      });
      setMarketing(saved);
      setMarketingMessage(saved.promotionalEmail ? "You’re subscribed to BiteWay email updates." : "Email updates are turned off.");
    } catch (requestError) {
      setMarketingMessage(requestError instanceof Error ? requestError.message : "Email preferences could not be updated.");
    } finally {
      setMarketingBusy(false);
    }
  }

  useEffect(() => {
    if (!homepage || user?.role !== "CUSTOMER") {
      setMarketing(null);
      return;
    }
    let active = true;
    setMarketing(null);
    setMarketingMessage("");
    getLoyaltySummary()
      .then((summary) => {
        if (active) setMarketing(summary.marketing);
      })
      .catch((requestError: unknown) => {
        if (active) {
          setMarketingMessage(requestError instanceof Error ? requestError.message : "Email preferences could not be loaded.");
        }
      });
    return () => { active = false; };
  }, [homepage, user?.id, user?.role]);

  if (onHomepage !== homepage || (!onHomepage && !onCustomerRoute)) return null;

  const dashboardUrl = user && user.role !== "CUSTOMER"
    ? user.role === "SUPER_ADMIN" || user.role === "ADMIN"
      ? "/admin/dashboard"
      : user.role === "RIDER" ? "/rider/dashboard" : "/restaurant/dashboard"
    : "/account";

  return <footer className={`customer-footer${homepage ? " homepage-footer" : ""}`}>
    {homepage ? <div className="customer-footer-inner homepage-footer-inner">
      <div className="homepage-footer-layout">
        <div className="homepage-footer-brand">
          <Link className="customer-footer-brand" href="/" aria-label="BiteWay home">
            <BrandLogo className="customer-footer-logo" />
          </Link>
          <p>{footerText || "Good food, shared moments, delivered with care."}</p>
        </div>
        <div className="homepage-footer-column">
          <h2>Explore</h2>
          <nav aria-label="Explore BiteWay">
            <Link href="/restaurants">Restaurants</Link>
            <Link href="/menu">Browse menu</Link>
            <Link href="/search">Search</Link>
            <Link href="/community">Food Community</Link>
          </nav>
        </div>
        <div className="homepage-footer-column">
          <h2>Help &amp; partners</h2>
          <nav aria-label="Help and partner links">
            <Link href="/support">Support &amp; FAQs</Link>
            <Link href="/orders">Track an order</Link>
            <Link href="/restaurant/register">Become a restaurant partner</Link>
            <Link href="/rider/register">Become a rider</Link>
          </nav>
        </div>
        <div className="homepage-footer-column">
          <h2>Community</h2>
          <nav aria-label="BiteWay social links">
            <Link href="/community">Join the community</Link>
            <Link href="/community/hashtags">Trending food</Link>
            <Link href="/community/liked">Popular posts</Link>
          </nav>
        </div>
        <section className="homepage-footer-newsletter" aria-labelledby="homepage-newsletter-title">
          <h2 id="homepage-newsletter-title">Good things in your inbox</h2>
          <p>Opt in to BiteWay email updates and manage your choices any time from your account.</p>
          {user?.role === "CUSTOMER" ? <>
            <p className="homepage-footer-email">{user.email}</p>
            <button type="button" disabled={!marketing || marketingBusy} onClick={() => void toggleMarketingEmail()}>
              {marketingBusy ? "Saving…" : marketing?.promotionalEmail ? "Unsubscribe from email updates" : "Subscribe to email updates"}
            </button>
            {marketingMessage && <small role="status">{marketingMessage}</small>}
          </> : <>
            <Link className="homepage-footer-subscribe-link" href={user ? "/register" : "/login?next=%2Faccount"}>
              {user ? "Create a customer account" : "Sign in to subscribe"} <span aria-hidden="true">→</span>
            </Link>
            {marketingMessage && <small role="status">{marketingMessage}</small>}
          </>}
        </section>
      </div>
      <div className="homepage-footer-bottom">
        <small>© {new Date().getFullYear()} BiteWay</small>
        <span>Good food brings us together.</span>
        <Link href={dashboardUrl}>{user && user.role !== "CUSTOMER" ? "Dashboard" : "My account"}</Link>
      </div>
    </div> : <div className="customer-footer-inner">
      <div className="customer-footer-main">
        <div>
          <Link className="customer-footer-brand" href="/" aria-label="BiteWay home">
            <BrandLogo className="customer-footer-logo" />
          </Link>
          <p>{footerText || "Good food brings us together."}</p>
        </div>
        <nav aria-label="Footer navigation">
          <Link href="/menu">Menu</Link>
          <Link href="/restaurants">Restaurants</Link>
          <Link href="/search">Search</Link>
          <Link href="/community">Community</Link>
          <Link href="/#deals">Deals</Link>
          <Link href="/orders">Track order</Link>
          <Link href={dashboardUrl}>{user && user.role !== "CUSTOMER" ? "Dashboard" : "Account"}</Link>
          <Link href="/support">Support</Link>
          <Link href="/cart">Cart</Link>
        </nav>
      </div>
      <div className="customer-footer-bottom">
        <small>© {new Date().getFullYear()} BiteWay</small>
        <span>Made for good meals.</span>
      </div>
    </div>}
  </footer>;
}

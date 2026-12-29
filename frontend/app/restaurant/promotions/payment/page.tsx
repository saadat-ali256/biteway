"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, CreditCard, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import { Header } from "@/components/layout/Header";
import { CustomerPageLoading } from "@/components/loading/CustomerPageLoading";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  getOwnedDeal,
  startDealCheckout,
  type PromotionalDeal
} from "@/services/marketplaceService";

function price(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function DealPaymentContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const dealId = searchParams.get("deal_id") ?? "";
  const checkoutState = searchParams.get("checkout") ?? "";
  const { user, loading: sessionLoading } = useAuth();

  const [deal, setDeal] = useState<PromotionalDeal | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [paidDeal, setPaidDeal] = useState<PromotionalDeal | null>(null);

  const loadDeal = useCallback(async () => {
    if (!dealId) {
      setError("Deal ID is missing.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const loaded = await getOwnedDeal(dealId);
      setDeal(loaded);
      if (loaded.paymentStatus === "PAID") {
        setPaidDeal(loaded);
      } else if (checkoutState === "cancelled") {
        setError("Stripe Checkout was cancelled. You can retry payment whenever ready.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load deal details.");
    } finally {
      setLoading(false);
    }
  }, [checkoutState, dealId]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      const next = dealId
        ? `/restaurant/promotions/payment?deal_id=${encodeURIComponent(dealId)}`
        : "/restaurant/promotions/payment";
      router.replace(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    if (user.role !== "RESTAURANT_OWNER" && user.role !== "RESTAURANT" && user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") {
      setError("Only authorized restaurant owners can pay for promotional deals.");
      setLoading(false);
      return;
    }
    void loadDeal();
  }, [dealId, loadDeal, router, sessionLoading, user]);

  async function handleStartCheckout() {
    if (!deal || submitting) return;
    setError("");
    setSubmitting(true);
    try {
      const session = await startDealCheckout(deal.id);
      if (session.status === "PAID") {
        await loadDeal();
        return;
      }
      if (!session.url) {
        throw new Error("Stripe Checkout is unavailable right now. Verify server Stripe configuration.");
      }
      window.location.assign(session.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start Stripe Checkout for this deal.");
    } finally {
      setSubmitting(false);
    }
  }

  if (sessionLoading || loading) {
    return (
      <CustomerPageLoading
        title="Loading deal checkout"
        description="Preparing your Stripe promotion checkout."
        backHref="/restaurant/dashboard"
        backLabel="Back to restaurant dashboard"
      />
    );
  }

  if (!deal) {
    return (
      <main className="tracking-page csp-inline-48cc02fb7da0">
        <Header />
        <section className="tracking-shell csp-inline-50d3e03d8db8">
          <div className="tracking-content checkout-content">
            <Link className="checkout-back-link csp-inline-53bddaf1e89e" href="/restaurant/dashboard">← Back to restaurant dashboard</Link>
            <div className="checkout-panel csp-inline-fee2acb08693">
              <h1 className="csp-inline-af12975d0662">Deal unavailable</h1>
              <p className="tracking-error csp-inline-c2082e775903" role="alert">{error || "We could not find this promotion deal."}</p>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (paidDeal) {
    return (
      <main className="tracking-page csp-inline-48cc02fb7da0">
        <Header />
        <section className="tracking-shell csp-inline-d3320fed3bb9">
          <div className="tracking-content checkout-content">
            <div className="checkout-panel csp-inline-ab5f4a25d639">
              <CheckCircle2 size={46} color="#0f766e" className="csp-inline-acf9e311d19a" aria-hidden="true" />
              <span className="tracking-eyebrow csp-inline-53bddaf1e89e">DEAL PAID &amp; LIVE</span>
              <h1 className="csp-inline-d65880e487fd">{paidDeal.title} is now active!</h1>
              <p className="checkout-note csp-inline-3681b1883386">
                {paidDeal.restaurantName || "Your restaurant"} is now live on <strong>Deals</strong>
                {paidDeal.discountPercent > 0 ? ` with ${paidDeal.discountPercent}% off across your menu.` : "."}
              </p>
              <div className="csp-inline-a7926db47516">
                <Link className="commerce-action" href="/deals">View on Deals</Link>
                <Link className="commerce-action secondary" href="/restaurant/dashboard">Back to Restaurant Dashboard</Link>
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="tracking-page csp-inline-48cc02fb7da0">
      <Header />
      <section className="tracking-shell csp-inline-4c1c83a5328d">
        <div className="tracking-content checkout-content">
          <Link className="checkout-back-link csp-inline-53bddaf1e89e" href="/restaurant/dashboard">← Back to restaurant dashboard</Link>
          <div className="checkout-heading">
            <div>
              <span className="tracking-eyebrow csp-inline-53bddaf1e89e">PROMOTION PAYMENT</span>
              <h1 className="csp-inline-af12975d0662">Pay &amp; activate deal</h1>
              <p className="csp-inline-25d16bd82e33">Complete hosted Stripe Checkout to feature your restaurant on Deals &amp; apply {deal.discountPercent}% off immediately after confirmation.</p>
            </div>
          </div>

          <div className="checkout-layout">
            <div className="checkout-form">
              <section className="checkout-panel csp-inline-fee2acb08693">
                <div className="csp-inline-647e09dfc90a">
                  <CreditCard size={18} aria-hidden="true" />
                  <h2 className="csp-inline-6bdae62edf4d">Hosted Stripe Checkout</h2>
                </div>
                <div className="bw-payment-security-note csp-inline-487070b73b38">
                  <ShieldCheck size={16} aria-hidden="true" />
                  <span>Payments are processed strictly through Stripe. BiteWay never collects or stores raw card numbers or CVC codes.</span>
                </div>
                {checkoutState === "success" && (
                  <p className="checkout-note" role="status">
                    Returned from Stripe Checkout. If webhook confirmation is still finalizing, tap Refresh status below.
                  </p>
                )}
                {error && <p className="tracking-error csp-inline-c2082e775903" role="alert">{error}</p>}
                <div className="csp-inline-a7926db47516">
                  <button
                    type="button"
                    className="auth-submit checkout-submit csp-inline-6b594fb0cf7f"
                    disabled={submitting}
                    onClick={() => void handleStartCheckout()}
                  >
                    <Lock size={16} aria-hidden="true" className="csp-inline-a86e7bee5271" />
                    {submitting && <BiteWayLoading variant="button" message="Redirecting to Stripe" />}
                    {submitting ? "Connecting to Stripe…" : `Continue to Stripe (${price(deal.budgetCents)})`}
                  </button>
                  <button
                    type="button"
                    className="commerce-action secondary"
                    disabled={submitting}
                    onClick={() => void loadDeal()}
                  >
                    <RefreshCw size={15} aria-hidden="true" /> Refresh status
                  </button>
                </div>
              </section>
            </div>

            <aside className="checkout-order-summary csp-inline-fee2acb08693">
              <span className="tracking-eyebrow csp-inline-53bddaf1e89e">DEAL SUMMARY</span>
              <h2 className="csp-inline-af12975d0662">{deal.restaurantName || "Your Restaurant"}</h2>
              <div className="checkout-items">
                <div className="checkout-item csp-inline-f651dadeec7e">
                  <span>{deal.title}</span>
                  <strong>{deal.discountPercent}% OFF</strong>
                </div>
                {deal.description && (
                  <p className="checkout-note csp-inline-4046e20e1c1a">{deal.description}</p>
                )}
              </div>
              <div className="checkout-totals csp-inline-f651dadeec7e">
                <div><span>Badge</span><strong>{deal.badgeText}</strong></div>
                <div><span>Duration</span><strong>{deal.durationWeeks ?? 1} week{(deal.durationWeeks ?? 1) === 1 ? "" : "s"} ($10/week)</strong></div>
                <div><span>Menu-wide discount</span><strong>{deal.discountPercent}% off all dishes</strong></div>
                <div className="checkout-grand-total csp-inline-af12975d0662"><span>Total due</span><strong>{price(deal.budgetCents)}</strong></div>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </main>
  );
}

export default function RestaurantDealPaymentPage() {
  return (
    <Suspense
      fallback={
        <CustomerPageLoading
          title="Loading deal checkout"
          description="Preparing your Stripe promotion checkout."
          backHref="/restaurant/dashboard"
          backLabel="Back to restaurant dashboard"
        />
      }
    >
      <DealPaymentContent />
    </Suspense>
  );
}

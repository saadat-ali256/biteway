"use client";

import Link from "next/link";
import { FormEvent, Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, CreditCard, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import { Header } from "@/components/layout/Header";
import { CustomerPageLoading } from "@/components/loading/CustomerPageLoading";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  getOwnedMarketingSlot,
  payOwnedMarketingSlot,
  type RestaurantMarketingSlotDto
} from "@/services/marketingService";

function price(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function MarketingPaymentContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const slotId = searchParams.get("slot_id") ?? "";
  const queryPaymentIntent = searchParams.get("payment_intent") ?? "";
  const { user, loading: sessionLoading } = useAuth();

  const [slot, setSlot] = useState<RestaurantMarketingSlotDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [paidSlot, setPaidSlot] = useState<RestaurantMarketingSlotDto | null>(null);
  const [paymentIntentId, setPaymentIntentId] = useState(queryPaymentIntent);

  const loadSlot = useCallback(async () => {
    if (!slotId) {
      setError("Marketing slot ID is missing.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const loaded = await getOwnedMarketingSlot(slotId);
      setSlot(loaded);
      if (loaded.paymentStatus === "PAID") {
        setPaidSlot(loaded);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load marketing slot details.");
    } finally {
      setLoading(false);
    }
  }, [slotId]);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      const next = slotId
        ? `/restaurant/marketing/payment?slot_id=${encodeURIComponent(slotId)}`
        : "/restaurant/marketing/payment";
      router.replace(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    if (user.role !== "RESTAURANT_OWNER" && user.role !== "RESTAURANT" && user.role !== "SUPER_ADMIN" && user.role !== "ADMIN") {
      setError("Only authorized restaurant owners can activate marketing slots.");
      setLoading(false);
      return;
    }
    void loadSlot();
  }, [loadSlot, router, sessionLoading, slotId, user]);

  async function handleVerifyIntent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!slot || submitting) return;
    const trimmedIntent = paymentIntentId.trim();
    if (!trimmedIntent.startsWith("pi_")) {
      setError("Enter a valid verified Stripe PaymentIntent ID (starts with pi_).");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const updated = await payOwnedMarketingSlot(slot.id, {
        paymentIntentId: trimmedIntent
      });
      setPaidSlot(updated);
      setSlot(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to verify Stripe payment for this marketing slot.");
    } finally {
      setSubmitting(false);
    }
  }

  if (sessionLoading || loading) {
    return (
      <CustomerPageLoading
        title="Loading marketing checkout"
        description="Checking your marketing placement status."
        backHref="/restaurant/dashboard"
        backLabel="Back to restaurant dashboard"
      />
    );
  }

  if (!slot) {
    return (
      <main className="tracking-page csp-inline-48cc02fb7da0">
        <Header />
        <section className="tracking-shell csp-inline-50d3e03d8db8">
          <div className="tracking-content checkout-content">
            <Link className="checkout-back-link csp-inline-53bddaf1e89e" href="/restaurant/dashboard">← Back to restaurant dashboard</Link>
            <div className="checkout-panel csp-inline-fee2acb08693">
              <h1 className="csp-inline-af12975d0662">Marketing slot unavailable</h1>
              <p className="tracking-error csp-inline-c2082e775903" role="alert">{error || "We could not find this marketing slot."}</p>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (paidSlot) {
    return (
      <main className="tracking-page csp-inline-48cc02fb7da0">
        <Header />
        <section className="tracking-shell csp-inline-d3320fed3bb9">
          <div className="tracking-content checkout-content">
            <div className="checkout-panel csp-inline-ab5f4a25d639">
              <CheckCircle2 size={46} color="#0f766e" className="csp-inline-acf9e311d19a" aria-hidden="true" />
              <span className="tracking-eyebrow csp-inline-53bddaf1e89e">MARKETING SLOT LIVE</span>
              <h1 className="csp-inline-d65880e487fd">{paidSlot.title} is now live!</h1>
              <p className="checkout-note csp-inline-3681b1883386">
                Your {paidSlot.mediaType === "VIDEO" ? "homepage ad video" : "Promotions & highlights banner"} is now live for{" "}
                <strong>{paidSlot.durationWeeks} week{paidSlot.durationWeeks === 1 ? "" : "s"}</strong>.
              </p>
              <div className="csp-inline-a7926db47516">
                <Link className="commerce-action" href="/#promotions-highlights">View on Homepage</Link>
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
              <span className="tracking-eyebrow csp-inline-53bddaf1e89e">MARKETING SLOT PAYMENT</span>
              <h1 className="csp-inline-af12975d0662">Verify &amp; activate homepage highlight</h1>
              <p className="csp-inline-25d16bd82e33">Confirm a verified Stripe PaymentIntent to publish your {slot.mediaType === "VIDEO" ? "homepage ad video" : "Promotions & highlights banner"} cleanly.</p>
            </div>
          </div>

          <div className="checkout-layout">
            <div className="checkout-form">
              <section className="checkout-panel csp-inline-fee2acb08693">
                <div className="csp-inline-647e09dfc90a">
                  <CreditCard size={18} aria-hidden="true" />
                  <h2 className="csp-inline-6bdae62edf4d">Stripe payment verification</h2>
                </div>
                <form className="bw-stripe-form" onSubmit={(e) => void handleVerifyIntent(e)}>
                  <div className="checkout-address-fields">
                    <label className="checkout-address-field--wide csp-inline-f651dadeec7e">
                      Verified Stripe PaymentIntent ID
                      <input
                        required
                        value={paymentIntentId}
                        onChange={(e) => setPaymentIntentId(e.target.value)}
                        placeholder="pi_..."
                        className="csp-inline-014e38217962"
                      />
                    </label>
                  </div>
                  <div className="bw-payment-security-note csp-inline-487070b73b38">
                    <ShieldCheck size={16} aria-hidden="true" />
                    <span>BiteWay verifies all marketing slot payments directly with Stripe. Raw card numbers and CVC codes are never accepted here.</span>
                  </div>
                  {error && <p className="tracking-error csp-inline-c2082e775903" role="alert">{error}</p>}
                  <div className="csp-inline-a7926db47516">
                    <button
                      type="submit"
                      className="auth-submit checkout-submit csp-inline-6b594fb0cf7f"
                      disabled={submitting || !paymentIntentId.trim()}
                    >
                      <Lock size={16} aria-hidden="true" className="csp-inline-a86e7bee5271" />
                      {submitting && <BiteWayLoading variant="button" message="Verifying payment" />}
                      {submitting ? "Verifying payment…" : `Verify ${price(slot.feeCents)} & Activate Slot`}
                    </button>
                    <button
                      type="button"
                      className="commerce-action secondary"
                      disabled={submitting}
                      onClick={() => void loadSlot()}
                    >
                      <RefreshCw size={15} aria-hidden="true" /> Refresh status
                    </button>
                  </div>
                </form>
              </section>
            </div>

            <aside className="checkout-order-summary csp-inline-fee2acb08693">
              <span className="tracking-eyebrow csp-inline-53bddaf1e89e">SLOT SUMMARY</span>
              <h2 className="csp-inline-af12975d0662">{slot.restaurantName || "Your Restaurant"}</h2>
              <div className="checkout-items">
                <div className="checkout-item csp-inline-f651dadeec7e">
                  <span>{slot.title}</span>
                  <strong>{slot.mediaType}</strong>
                </div>
              </div>
              <div className="checkout-totals csp-inline-f651dadeec7e">
                <div><span>Placement</span><strong>{slot.mediaType === "VIDEO" ? "Homepage Ad Video" : "Promotions & Highlights"}</strong></div>
                <div><span>Duration</span><strong>{slot.durationWeeks} week{slot.durationWeeks === 1 ? "" : "s"} ($10/week)</strong></div>
                <div className="checkout-grand-total csp-inline-af12975d0662"><span>Total due</span><strong>{price(slot.feeCents)}</strong></div>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </main>
  );
}

export default function RestaurantMarketingPaymentPage() {
  return (
    <Suspense
      fallback={
        <CustomerPageLoading
          title="Loading marketing checkout"
          description="Checking your marketing placement status."
          backHref="/restaurant/dashboard"
          backLabel="Back to restaurant dashboard"
        />
      }
    >
      <MarketingPaymentContent />
    </Suspense>
  );
}

"use client";

import Link from "next/link";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, CreditCard, Lock, ShieldCheck } from "lucide-react";
import { Header } from "@/components/layout/Header";
import { CustomerPageLoading } from "@/components/loading/CustomerPageLoading";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import { getOwnedMarketingSlot, payOwnedMarketingSlot, type RestaurantMarketingSlotDto } from "@/services/marketingService";

function price(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function formatCardNumber(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, "$1 ").trim();
}

function formatExpiry(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

function MarketingPaymentContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const slotId = searchParams.get("slot_id") ?? "";
  const { user, loading: sessionLoading } = useAuth();

  const [slot, setSlot] = useState<RestaurantMarketingSlotDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [paidSlot, setPaidSlot] = useState<RestaurantMarketingSlotDto | null>(null);

  const [cardholderName, setCardholderName] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvc, setCvc] = useState("");

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    if (!slotId) {
      setError("Marketing slot ID is missing.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    getOwnedMarketingSlot(slotId)
      .then((loaded) => {
        setSlot(loaded);
        if (loaded.paymentStatus === "PAID") {
          setPaidSlot(loaded);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Unable to load marketing slot details.");
      })
      .finally(() => setLoading(false));
  }, [slotId, router, sessionLoading, user]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!slot || submitting) return;
    setError("");

    const cleanName = cardholderName.trim();
    const digits = cardNumber.replace(/\D/g, "");
    const cleanExpiry = expiry.replace(/\D/g, "");
    const cleanCvc = cvc.replace(/\D/g, "");

    if (cleanName.length < 2) {
      setError("Enter the cardholder name.");
      return;
    }
    if (digits.length < 12 || digits.length > 16) {
      setError("Enter a valid card number.");
      return;
    }
    if (cleanExpiry.length !== 4) {
      setError("Enter expiry as MM/YY.");
      return;
    }
    const month = Number(cleanExpiry.slice(0, 2));
    if (month < 1 || month > 12) {
      setError("Enter a valid expiry month (01-12).");
      return;
    }
    if (cleanCvc.length < 3 || cleanCvc.length > 4) {
      setError("Enter a valid 3 or 4 digit CVC.");
      return;
    }

    setSubmitting(true);
    try {
      const updated = await payOwnedMarketingSlot(slot.id, {
        cardholderName: cleanName,
        last4: digits.slice(-4)
      });
      setPaidSlot(updated);
      setSlot(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to process marketing slot payment.");
    } finally {
      setSubmitting(false);
    }
  }

  if (sessionLoading || loading) {
    return (
      <CustomerPageLoading
        title="Loading marketing checkout"
        description="Preparing your card payment details."
        backHref="/restaurant/dashboard"
        backLabel="Back to restaurant dashboard"
      />
    );
  }

  if (!slot) {
    return (
      <main className="tracking-page csp-inline-48cc02fb7da0" >
        <Header />
        <section className="tracking-shell csp-inline-50d3e03d8db8" >
          <div className="tracking-content checkout-content">
            <Link className="checkout-back-link csp-inline-53bddaf1e89e" href="/restaurant/dashboard" >← Back to restaurant dashboard</Link>
            <div className="checkout-panel csp-inline-fee2acb08693" style={{ marginTop: 14 }}>
              <h1 className="csp-inline-af12975d0662" style={{ marginBottom: 8 }}>Marketing slot unavailable</h1>
              <p className="tracking-error csp-inline-c2082e775903" role="alert">{error || "We could not find this marketing slot."}</p>
            </div>
          </div>
        </section>
      </main>
    );
  }

  if (paidSlot) {
    return (
      <main className="tracking-page csp-inline-48cc02fb7da0" >
        <Header />
        <section className="tracking-shell csp-inline-d3320fed3bb9" >
          <div className="tracking-content checkout-content">
            <div
              className="checkout-panel csp-inline-ab5f4a25d639"

            >
              <CheckCircle2 size={46} color="#0f766e" className="csp-inline-acf9e311d19a" aria-hidden="true" />
              <span className="tracking-eyebrow csp-inline-53bddaf1e89e" >MARKETING SLOT LIVE</span>
              <h1 className="csp-inline-d65880e487fd">{paidSlot.title} is now live!</h1>
              <p className="checkout-note csp-inline-3681b1883386" >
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
    <main className="tracking-page csp-inline-48cc02fb7da0" >
      <Header />
      <section className="tracking-shell csp-inline-4c1c83a5328d" >
        <div className="tracking-content checkout-content">
          <Link className="checkout-back-link csp-inline-53bddaf1e89e" href="/restaurant/dashboard" >← Back to restaurant dashboard</Link>
          <div className="checkout-heading">
            <div>
              <span className="tracking-eyebrow csp-inline-53bddaf1e89e" >MARKETING SLOT PAYMENT</span>
              <h1 className="csp-inline-af12975d0662">Pay &amp; activate homepage highlight</h1>
              <p className="csp-inline-25d16bd82e33">Complete card payment to publish your {slot.mediaType === "VIDEO" ? "homepage ad video" : "Promotions & highlights banner"} immediately.</p>
            </div>
          </div>

          <div className="checkout-layout">
            <div className="checkout-form">
              <section
                className="checkout-panel csp-inline-fee2acb08693"

              >
                <div className="csp-inline-647e09dfc90a">
                  <CreditCard size={18} aria-hidden="true" />
                  <h2 className="csp-inline-6bdae62edf4d">Card details</h2>
                </div>
                <form className="bw-stripe-form" onSubmit={(e) => void handleSubmit(e)}>
                  <div className="checkout-address-fields">
                    <label className="checkout-address-field--wide csp-inline-f651dadeec7e" >
                      Cardholder name
                      <input
                        required
                        value={cardholderName}
                        onChange={(e) => setCardholderName(e.target.value)}
                        placeholder="Name on card"
                        autoComplete="cc-name"
                        className="csp-inline-014e38217962"
                      />
                    </label>
                    <label className="checkout-address-field--wide csp-inline-f651dadeec7e" >
                      Card number
                      <input
                        required
                        inputMode="numeric"
                        value={cardNumber}
                        onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                        placeholder="1234 5678 9012 3456"
                        autoComplete="cc-number"
                        className="csp-inline-014e38217962"
                      />
                    </label>
                    <label className="csp-inline-f651dadeec7e">
                      Expiry (MM/YY)
                      <input
                        required
                        inputMode="numeric"
                        value={expiry}
                        onChange={(e) => setExpiry(formatExpiry(e.target.value))}
                        placeholder="MM/YY"
                        autoComplete="cc-exp"
                        className="csp-inline-014e38217962"
                      />
                    </label>
                    <label className="csp-inline-f651dadeec7e">
                      CVC
                      <input
                        required
                        inputMode="numeric"
                        maxLength={4}
                        value={cvc}
                        onChange={(e) => setCvc(e.target.value.replace(/\D/g, "").slice(0, 4))}
                        placeholder="123"
                        autoComplete="cc-csc"
                        className="csp-inline-014e38217962"
                      />
                    </label>
                  </div>
                  <div className="bw-payment-security-note csp-inline-487070b73b38" >
                    <ShieldCheck size={16} aria-hidden="true" />
                    <span>Encrypted marketing billing. BiteWay never stores raw card numbers or CVC.</span>
                  </div>
                  {error && <p className="tracking-error csp-inline-c2082e775903" role="alert" >{error}</p>}
                  <button
                    type="submit"
                    className="auth-submit checkout-submit csp-inline-6b594fb0cf7f"
                    disabled={submitting}

                  >
                    <Lock size={16} aria-hidden="true" className="csp-inline-a86e7bee5271" />
                    {submitting && <BiteWayLoading variant="button" message="Activating slot" />}
                    {submitting ? "Processing payment…" : `Pay ${price(slot.feeCents)} & Activate Slot`}
                  </button>
                </form>
              </section>
            </div>

            <aside
              className="checkout-order-summary csp-inline-fee2acb08693"

            >
              <span className="tracking-eyebrow csp-inline-53bddaf1e89e" >SLOT SUMMARY</span>
              <h2 className="csp-inline-af12975d0662">{slot.restaurantName || "Your Restaurant"}</h2>
              <div className="checkout-items">
                <div className="checkout-item csp-inline-f651dadeec7e" >
                  <span>{slot.title}</span>
                  <strong>{slot.mediaType}</strong>
                </div>
              </div>
              <div className="checkout-totals csp-inline-f651dadeec7e" >
                <div><span>Placement</span><strong>{slot.mediaType === "VIDEO" ? "Homepage Ad Video" : "Promotions & Highlights"}</strong></div>
                <div><span>Duration</span><strong>{slot.durationWeeks} week{slot.durationWeeks === 1 ? "" : "s"} ($10/week)</strong></div>
                <div className="checkout-grand-total csp-inline-af12975d0662" ><span>Total due</span><strong>{price(slot.feeCents)}</strong></div>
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
          description="Preparing your card payment details."
          backHref="/restaurant/dashboard"
          backLabel="Back to restaurant dashboard"
        />
      }
    >
      <MarketingPaymentContent />
    </Suspense>
  );
}

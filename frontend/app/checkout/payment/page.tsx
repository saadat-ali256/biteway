"use client";

import Link from "next/link";
import { FormEvent, Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe, type StripeElementsOptions } from "@stripe/stripe-js";
import { Lock, ShieldCheck, CreditCard, RefreshCw, ArrowLeft, CheckCircle2 } from "lucide-react";
import { Header } from "@/components/layout/Header";
import { CustomerPageLoading } from "@/components/loading/CustomerPageLoading";
import { CheckoutProgress } from "@/components/checkout/CheckoutProgress";
import { useAuth } from "@/components/auth/AuthProvider";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import {
  confirmStripeOrderPayment,
  createStripePaymentIntent,
  getCustomerOrder,
  type CustomerOrder
} from "@/services/orderService";
import { formatConfiguredDiscountPercent, formatPercentOff } from "@/utils/discount";

function price(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function StripePaymentForm({
  order,
  onSuccess,
  onError
}: {
  order: CustomerOrder;
  onSuccess: () => void;
  onError: (msg: string) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripe || !elements || submitting) return;
    setSubmitting(true);
    onError("");
    try {
      const returnUrl = `${window.location.origin}/checkout/return?order_id=${encodeURIComponent(order.id)}`;
      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: { return_url: returnUrl },
        redirect: "if_required"
      });
      if (error) {
        onError(error.message || "Your card could not be charged. Please check your details and try again.");
      } else if (paymentIntent?.status === "succeeded" || paymentIntent?.status === "processing") {
        onSuccess();
      } else {
        onSuccess();
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Unable to complete payment.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="bw-stripe-form">
      <div className="bw-stripe-element-box">
        <PaymentElement options={{ layout: "tabs" }} />
      </div>
      <div className="bw-payment-security-note">
        <ShieldCheck size={16} aria-hidden="true" />
        <span>Encrypted card processing via Stripe Elements. BiteWay never sees or stores raw card numbers or CVC.</span>
      </div>
      <button
        type="submit"
        className="auth-submit checkout-submit"
        disabled={!stripe || !elements || submitting}
      >
        <Lock size={16} aria-hidden="true" style={{ marginRight: 8 }} />
        {submitting && <BiteWayLoading variant="button" message="Processing payment" />}
        {submitting ? "Processing payment…" : `Pay ${price(order.total)} with Stripe`}
      </button>
    </form>
  );
}

function CheckoutPaymentContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const orderId = searchParams.get("order_id") ?? "";
  const checkoutHref = orderId
    ? `/checkout?order_id=${encodeURIComponent(orderId)}`
    : "/checkout";
  const { user, loading: sessionLoading } = useAuth();

  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [customerSessionClientSecret, setCustomerSessionClientSecret] = useState<string | null>(null);
  const [publishableKey, setPublishableKey] = useState<string | null>(
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [paymentPhase, setPaymentPhase] = useState<"idle" | "confirming" | "done">("idle");

  async function initPayment() {
    if (!orderId) {
      setError("Missing order reference for payment.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [ord, intent] = await Promise.all([
        getCustomerOrder(orderId),
        createStripePaymentIntent(orderId)
      ]);
      setOrder(ord);
      if (intent.status === "PAID") {
        router.replace(`/orders/${encodeURIComponent(orderId)}`);
        return;
      }
      if (intent.publishableKey) setPublishableKey(intent.publishableKey);
      setClientSecret(intent.clientSecret);
      setCustomerSessionClientSecret(intent.customerSessionClientSecret);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to initialize secure card payment.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      const next = orderId ? `/checkout/payment?order_id=${encodeURIComponent(orderId)}` : "/checkout";
      router.replace(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    void initPayment();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionLoading, user, orderId]);

  const stripePromise = useMemo(
    () => (publishableKey ? loadStripe(publishableKey) : null),
    [publishableKey]
  );

  const elementsOptions: StripeElementsOptions | undefined = useMemo(() => {
    if (!clientSecret) return undefined;
    return {
      clientSecret,
      ...(customerSessionClientSecret ? { customerSessionClientSecret } : {}),
      appearance: {
        theme: "stripe",
        variables: {
          colorPrimary: "#0D9488",
          colorBackground: "#FFFFFF",
          colorText: "#172B2A",
          colorDanger: "#DC2626",
          borderRadius: "10px",
          fontFamily: "inherit"
        }
      }
    };
  }, [clientSecret, customerSessionClientSecret]);

  if (sessionLoading || loading) {
    return (
      <CustomerPageLoading
        title="Preparing your secure payment"
        description="Loading your order and secure payment form."
        backHref={checkoutHref}
        backLabel="Back to checkout"
      />
    );
  }

  const productSavingsCents = order?.items.reduce((sum, item) => sum + (item.itemDiscountCents ?? 0), 0) ?? 0;
  const totalSavingsCents = productSavingsCents + (order?.discountCents ?? 0);

  return (
    <main className="tracking-page">
      <Header />
      <section className="tracking-shell">
        <div className="tracking-content checkout-content">
          <Link className="checkout-back-link" href={checkoutHref}>
            <ArrowLeft size={14} aria-hidden="true" style={{ marginRight: 6 }} />
            Back to checkout
          </Link>
          <div className="checkout-heading">
            <div>
              <span className="tracking-eyebrow">SECURE BITEWAY PAYMENT</span>
              <h1>Complete your payment</h1>
              <p>{order ? `Order #${order.orderReference} · ${order.restaurant?.name || "Restaurant"}` : "Pay securely inside BiteWay."}</p>
            </div>
            <CheckoutProgress currentStep="payment" />
          </div>

          <div className="checkout-layout">
            <div className="checkout-form">
              <section className="checkout-panel">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 12 }}>
                  <div>
                    <span className="tracking-eyebrow">CARD &amp; DIGITAL PAYMENT</span>
                    <h2 style={{ margin: "4px 0 0" }}>Payment method</h2>
                  </div>
                  <CreditCard size={22} color="#0D9488" aria-hidden="true" />
                </div>

                {paymentPhase === "confirming" && (
                  <div
                    role="status"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      padding: "16px 18px",
                      borderRadius: 14,
                      background: "#f0fdfa",
                      border: "1px solid #99f6e4",
                      color: "#0f766e",
                      marginBottom: 14
                    }}
                  >
                    <BiteWayLoading variant="button" message="Finalizing payment" />
                    <div>
                      <strong style={{ display: "block", fontSize: 15 }}>Processing payment…</strong>
                      <span style={{ fontSize: 13 }}>Verifying your card transaction and confirming order…</span>
                    </div>
                  </div>
                )}

                {paymentPhase === "done" && (
                  <div
                    role="status"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      padding: "18px",
                      borderRadius: 14,
                      background: "#ecfdf5",
                      border: "1px solid #86efac",
                      color: "#166534",
                      marginBottom: 14
                    }}
                  >
                    <CheckCircle2 size={28} color="#16a34a" aria-hidden="true" />
                    <div>
                      <strong style={{ display: "block", fontSize: 16 }}>Payment done! Order #{order?.orderReference} confirmed</strong>
                      <span style={{ fontSize: 13 }}>Taking you to your confirmed order now…</span>
                    </div>
                  </div>
                )}

                {statusNote && paymentPhase === "idle" && (
                  <p className="product-view-notice" role="status" style={{ marginBottom: 14 }}>
                    {statusNote}
                  </p>
                )}

                {error && (
                  <div className="tracking-error" role="alert" style={{ marginBottom: 14 }}>
                    <p style={{ margin: "0 0 8px" }}>{error}</p>
                    <button type="button" className="checkout-back-link" onClick={() => void initPayment()}>
                      <RefreshCw size={14} aria-hidden="true" style={{ marginRight: 6 }} />
                      Try again
                    </button>
                  </div>
                )}

                {paymentPhase === "idle" && clientSecret && stripePromise && elementsOptions && order ? (
                  <Elements stripe={stripePromise} options={elementsOptions}>
                    <StripePaymentForm
                      order={order}
                      onError={setError}
                      onSuccess={() => {
                        setPaymentPhase("confirming");
                        setStatusNote("");
                        void confirmStripeOrderPayment(order.id)
                          .then((res) => {
                            if (res.confirmed || res.paymentStatus === "PAID") {
                              setPaymentPhase("done");
                              window.setTimeout(() => {
                                router.replace(`/orders/${encodeURIComponent(order.id)}`);
                              }, 1000);
                            } else {
                              router.replace(`/checkout/return?order_id=${encodeURIComponent(order.id)}`);
                            }
                          })
                          .catch(() => {
                            router.replace(`/checkout/return?order_id=${encodeURIComponent(order.id)}`);
                          });
                      }}
                    />
                  </Elements>
                ) : (
                  paymentPhase === "idle" && !error && (
                    <div className="bw-payment-unavailable">
                      <p>
                        Stripe publishable key is not configured for embedded card entry in this environment.
                        You can still review your order or switch to Cash on Delivery at checkout.
                      </p>
                      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
                        {order && (
                          <Link className="commerce-action" href={`/orders/${encodeURIComponent(order.id)}`}>
                            View order #{order.orderReference}
                          </Link>
                        )}
                        <Link className="commerce-action secondary" href={checkoutHref}>
                          <ArrowLeft size={14} aria-hidden="true" style={{ marginRight: 6 }} />
                          Back to checkout
                        </Link>
                      </div>
                    </div>
                  )
                )}
              </section>

              <section className="checkout-panel">
                <p className="checkout-note" style={{ margin: 0 }}>
                  Saved cards appear in the secure Stripe payment form. You can save a card for future orders or remove a saved card there; BiteWay never stores card numbers or security codes.
                </p>
              </section>
            </div>

            {order && (
              <aside className="checkout-order-summary">
                <span className="tracking-eyebrow">ORDER SUMMARY</span>
                <h2>{order.restaurant?.name || "Restaurant"}</h2>
                <div className="checkout-items">
                  {order.items.map((item, idx) => {
                    const offerItem = (order.offerSnapshots ?? [])
                      .flatMap((offer) => offer.items)
                      .find((offer) => offer.menuItemId === item.menuItemId);
                    const discountPercent = offerItem
                      ? formatPercentOff(offerItem.discountCents, offerItem.originalLineTotalCents)
                      : null;
                    const productDiscountCents = item.itemDiscountCents ?? 0;
                    const originalLineTotal = (item.originalUnitPrice ?? item.unitPrice) * item.quantity;
                    const finalLineTotal = offerItem?.finalLineTotalCents ?? item.lineTotal;
                    return <div key={`${item.itemName}-${idx}`}>
                      <span>
                        {item.quantity} × {item.itemName}
                        {productDiscountCents > 0 && <small style={{ display: "block", color: "#0f766e", fontWeight: 800 }}>−{price(productDiscountCents)} saved · {formatConfiguredDiscountPercent(item.discountPercent)}</small>}
                        {offerItem && offerItem.discountCents > 0 && discountPercent && (
                          <small style={{ display: "block" }}>
                            −{price(offerItem.discountCents)} · {discountPercent}
                          </small>
                        )}
                      </span>
                      <strong>{productDiscountCents > 0 || (offerItem?.discountCents ?? 0) > 0
                        ? <><s>{price(originalLineTotal)}</s> {price(finalLineTotal)}</>
                        : price(item.lineTotal)}</strong>
                    </div>;
                  })}
                </div>
                <div className="checkout-total">
                  <span>Fulfilment</span>
                  <strong>{order.type === "DELIVERY" ? "Home delivery" : "Pickup"}</strong>
                </div>
                <div className="checkout-total">
                  <span>Subtotal after item discounts</span>
                  <strong>{price(order.subtotal)}</strong>
                </div>
                {productSavingsCents > 0 && (
                  <div className="checkout-total">
                    <span>Product savings</span>
                    <strong>−{price(productSavingsCents)}</strong>
                  </div>
                )}
                <div className="checkout-total">
                  <span>Delivery fee</span>
                  <strong>{order.deliveryFee > 0 ? price(order.deliveryFee) : "Free"}</strong>
                </div>
                {(order.platformFeeCents ?? 0) > 0 && (
                  <div className="checkout-total">
                    <span>Platform fee</span>
                    <strong>{price(order.platformFeeCents ?? 0)}</strong>
                  </div>
                )}
                {(order.taxCents ?? 0) > 0 && (
                  <div className="checkout-total">
                    <span>Tax</span>
                    <strong>{price(order.taxCents ?? 0)}</strong>
                  </div>
                )}
                {(order.discountCents ?? 0) > 0 && (
                  <div className="checkout-total">
                    <span>Discount</span>
                    <strong>−{price(order.discountCents ?? 0)} · {formatPercentOff(
                      order.discountCents ?? 0,
                      order.offerSnapshots?.reduce((total, offer) => total + offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0), 0) ||
                        order.offerSnapshots?.[0]?.originalSubtotalCents ||
                        order.subtotal
                    )}</strong>
                  </div>
                )}
                {totalSavingsCents > 0 && (
                  <div className="checkout-total">
                    <span>Total saved</span>
                    <strong>−{price(totalSavingsCents)}</strong>
                  </div>
                )}
                <div className="checkout-total">
                  <span>Total due</span>
                  <strong>{price(order.total)}</strong>
                </div>
                <p className="checkout-note">
                  Order #{order.orderReference} · Payment status: {order.paymentStatus}
                </p>
              </aside>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}

function CheckoutPaymentFallback() {
  const [backHref, setBackHref] = useState("/checkout");

  useEffect(() => {
    const orderId = new URLSearchParams(window.location.search).get("order_id");
    if (orderId) setBackHref(`/checkout?order_id=${encodeURIComponent(orderId)}`);
  }, []);

  return (
    <CustomerPageLoading
      title="Loading payment"
      description="Preparing the secure checkout form."
      backHref={backHref}
      backLabel="Back to checkout"
    />
  );
}

export default function CheckoutPaymentPage() {
  return (
    <Suspense fallback={<CheckoutPaymentFallback />}>
      <CheckoutPaymentContent />
    </Suspense>
  );
}

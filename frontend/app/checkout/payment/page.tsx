"use client";

import Link from "next/link";
import { FormEvent, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe, type Stripe, type StripeElementsOptions } from "@stripe/stripe-js";
import { Lock, ShieldCheck, CreditCard, RefreshCw, ArrowLeft, CheckCircle2 } from "lucide-react";
import { Header } from "@/components/layout/Header";
import { CustomerPageLoading } from "@/components/loading/CustomerPageLoading";
import { CheckoutProgress } from "@/components/checkout/CheckoutProgress";
import { useAuth } from "@/components/auth/AuthProvider";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import {
  confirmStripeOrderPayment,
  createStripePaymentIntent,
  getCachedPendingPaymentOrder,
  getCustomerOrder,
  type CustomerOrder
} from "@/services/orderService";

const stripePromiseCache = new Map<string, Promise<Stripe | null>>();
function getCachedStripePromise(key: string): Promise<Stripe | null> {
  let cached = stripePromiseCache.get(key);
  if (!cached) {
    cached = loadStripe(key);
    stripePromiseCache.set(key, cached);
  }
  return cached;
}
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
  const submitLockRef = useRef(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripe || !elements || submitting || submitLockRef.current) return;
    submitLockRef.current = true;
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
      } else if (paymentIntent?.status === "succeeded" || paymentIntent?.status === "processing" || paymentIntent?.status === "requires_capture") {
        onSuccess();
      } else {
        onError(`Payment is ${paymentIntent?.status || "incomplete"}. Please complete verification or try again.`);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : "Unable to complete payment.");
    } finally {
      submitLockRef.current = false;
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
        <Lock className="checkout-icon-spaced" size={16} aria-hidden="true" />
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

  const [order, setOrder] = useState<CustomerOrder | null>(() =>
    orderId ? getCachedPendingPaymentOrder(orderId) : null
  );
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [customerSessionClientSecret, setCustomerSessionClientSecret] = useState<string | null>(null);
  const [publishableKey, setPublishableKey] = useState<string | null>(
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? null
  );
  const [loading, setLoading] = useState(() => !(orderId && getCachedPendingPaymentOrder(orderId)));
  const [intentLoading, setIntentLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [paymentPhase, setPaymentPhase] = useState<"idle" | "confirming" | "done">("idle");

  async function initPayment(forceFreshIntent = false) {
    if (!orderId) {
      setError("Missing order reference for payment.");
      setLoading(false);
      setIntentLoading(false);
      return;
    }
    const cachedOrder = getCachedPendingPaymentOrder(orderId);
    if (cachedOrder) {
      setOrder(cachedOrder);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setIntentLoading(true);
    setError("");
    try {
      const [ord, intent] = await Promise.all([
        cachedOrder ? Promise.resolve(cachedOrder) : getCustomerOrder(orderId),
        createStripePaymentIntent(orderId, forceFreshIntent)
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
      setIntentLoading(false);
    }
  }

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) {
      const next = orderId ? `/checkout/payment?order_id=${encodeURIComponent(orderId)}` : "/checkout";
      router.replace(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    if (orderId) {
      router.prefetch(`/orders/${encodeURIComponent(orderId)}`);
    }
    void initPayment(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionLoading, user, orderId]);

  const stripePromise = useMemo(
    () => (publishableKey ? getCachedStripePromise(publishableKey) : null),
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

  if ((sessionLoading && !order) || (loading && !order)) {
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
            <ArrowLeft className="checkout-icon-spaced-small" size={14} aria-hidden="true" />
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
                <div className="checkout-payment-heading">
                  <div>
                    <span className="tracking-eyebrow">CARD &amp; DIGITAL PAYMENT</span>
                    <h2 className="checkout-payment-heading-title">Payment method</h2>
                  </div>
                  <CreditCard size={22} color="#0D9488" aria-hidden="true" />
                </div>

                {paymentPhase === "confirming" && (
                  <div
                    role="status"
                    className="checkout-payment-status checkout-payment-status--processing"
                  >
                    <BiteWayLoading variant="button" message="Finalizing payment" />
                    <div>
                      <strong className="checkout-payment-status-title">Processing payment…</strong>
                      <span className="checkout-payment-status-detail">Verifying your card transaction and confirming order…</span>
                    </div>
                  </div>
                )}

                {paymentPhase === "done" && (
                  <div
                    role="status"
                    className="checkout-payment-status checkout-payment-status--complete"
                  >
                    <CheckCircle2 size={28} color="#16a34a" aria-hidden="true" />
                    <div>
                      <strong className="checkout-payment-status-title checkout-payment-status-title--complete">Payment done! Order #{order?.orderReference} confirmed</strong>
                      <span className="checkout-payment-status-detail">Taking you to your confirmed order now…</span>
                    </div>
                  </div>
                )}

                {statusNote && paymentPhase === "idle" && (
                  <p className="product-view-notice checkout-payment-notice" role="status">
                    {statusNote}
                  </p>
                )}

                {error && (
                  <div className="tracking-error checkout-payment-error" role="alert">
                    <p className="checkout-payment-error-message">{error}</p>
                    <button type="button" className="checkout-back-link" onClick={() => void initPayment(!clientSecret)}>
                      <RefreshCw className="checkout-icon-spaced-small" size={14} aria-hidden="true" />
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
                              router.replace(`/orders/${encodeURIComponent(order.id)}`);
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
                ) : paymentPhase === "idle" && intentLoading && !error ? (
                  <div className="checkout-payment-status checkout-payment-status--processing" role="status">
                    <BiteWayLoading variant="button" message="Loading card form" />
                    <div>
                      <strong className="checkout-payment-status-title">Preparing secure card form…</strong>
                      <span className="checkout-payment-status-detail">Connecting to Stripe Elements…</span>
                    </div>
                  </div>
                ) : (
                  paymentPhase === "idle" && !error && (
                    <div className="bw-payment-unavailable">
                      <p>
                        Stripe publishable key is not configured for embedded card entry in this environment.
                        You can view your order details or start a new Cash on Delivery order at checkout.
                      </p>
                      <div className="checkout-payment-fallback-actions">
                        {order && (
                          <Link className="commerce-action" href={`/orders/${encodeURIComponent(order.id)}`}>
                            View order #{order.orderReference}
                          </Link>
                        )}
                        <Link className="commerce-action secondary" href={checkoutHref}>
                          <ArrowLeft className="checkout-icon-spaced-small" size={14} aria-hidden="true" />
                          Back to checkout
                        </Link>
                      </div>
                    </div>
                  )
                )}
              </section>

              <section className="checkout-panel">
                <p className="checkout-note checkout-payment-saved-card-note">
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
                        {productDiscountCents > 0 && <small className="checkout-item-savings">{price(productDiscountCents)} saved · {formatConfiguredDiscountPercent(item.discountPercent)}</small>}
                        {offerItem && offerItem.discountCents > 0 && discountPercent && (
                          <small className="checkout-item-discount">
                            {price(offerItem.discountCents)} saved · {discountPercent}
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
                    <strong>{price(productSavingsCents)}</strong>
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
                    <strong>{price(order.discountCents ?? 0)} saved · {formatPercentOff(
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
                    <strong>{price(totalSavingsCents)}</strong>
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

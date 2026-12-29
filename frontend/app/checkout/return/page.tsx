"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Header } from "@/components/layout/Header";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import { confirmStripeOrderPayment, getCustomerOrder, type CustomerOrder } from "@/services/orderService";

export default function CheckoutReturnPage() {
  const router = useRouter();
  const { user, loading: sessionLoading } = useAuth();
  const [orderId, setOrderId] = useState("");
  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [message, setMessage] = useState("Confirming your payment securely…");
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    if (sessionLoading) return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get("order_id") ?? "";
    setOrderId(id);
    if (!user) {
      const next = id ? `/checkout/return?order_id=${encodeURIComponent(id)}` : "/checkout/return";
      router.replace(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    if (!id) {
      setChecking(false);
      setError("The payment return link is missing its order reference.");
      return;
    }

    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancelled = params.get("cancelled") === "1";
    setError("");
    setChecking(!cancelled);
    if (cancelled) setMessage("Checkout was cancelled. No payment confirmation has been received.");

    async function checkPayment(attempt: number) {
      try {
        if (attempt === 0 && !cancelled) {
          const confirmed = await confirmStripeOrderPayment(id).catch(() => null);
          if (!active) return;
          if (confirmed?.confirmed || confirmed?.paymentStatus === "PAID") {
            setMessage("Payment done! Your order is confirmed.");
            setOrder((prev) => (prev ? { ...prev, paymentStatus: "PAID" } : prev));
            setChecking(false);
            router.replace(`/orders/${encodeURIComponent(id)}`);
            return;
          }
        }
        const result = await getCustomerOrder(id);
        if (!active) return;
        setOrder(result);
        if (result.paymentStatus === "PAID") {
          setMessage("Payment done! Your order is confirmed.");
          setChecking(false);
          router.replace(`/orders/${encodeURIComponent(id)}`);
          return;
        }
        if (result.paymentStatus === "FAILED") {
          setChecking(false);
          setMessage("This payment session expired or was not completed. You can securely try again.");
          return;
        }
        if (attempt < 20) {
          timer = setTimeout(() => void checkPayment(attempt + 1), 1500);
        } else {
          setChecking(false);
          setMessage("Payment is still processing. Click Retry verification or check your order status.");
        }
      } catch (requestError) {
        if (active) {
          setChecking(false);
          setError(requestError instanceof Error ? requestError.message : "Unable to verify this payment.");
        }
      }
    }
    void checkPayment(0);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [retrySeq, router, sessionLoading, user]);

  function resumePayment() {
    if (!orderId) return;
    router.push(`/checkout/payment?order_id=${encodeURIComponent(orderId)}`);
  }

  return <main className="tracking-page">
    <Header />
    <section className="tracking-shell checkout-return-shell">
      <div className="tracking-content checkout-return-content">
        <span className="tracking-eyebrow">SECURE PAYMENT</span>
        <div className="checkout-return-mark" aria-hidden="true">
          {order?.paymentStatus === "PAID" ? "✓" : checking ? <BiteWayLoading variant="button" message="Verifying" /> : "!"}
        </div>
        <h1>Payment status</h1>
        <p role="status">{message}</p>
        {order && <p className="checkout-return-reference">Order #{order.orderReference} · {order.paymentStatus}</p>}
        {error && <p className="tracking-error" role="alert">{error}</p>}
        <div className="checkout-return-actions">
          {orderId && order?.paymentStatus !== "PAID" && (
            <button className="auth-submit checkout-submit" type="button" onClick={resumePayment}>
              Return to secure checkout
            </button>
          )}
          {orderId && !checking && order?.paymentStatus !== "PAID" && (
            <button className="commerce-action secondary" type="button" onClick={() => setRetrySeq((n) => n + 1)}>
              Retry verification
            </button>
          )}
          {order && <Link className="checkout-back-link" href={`/orders/${encodeURIComponent(order.id)}`}>View order details</Link>}
          {!order && <Link className="checkout-back-link" href="/orders">View my orders</Link>}
        </div>
      </div>
    </section>
  </main>;
}

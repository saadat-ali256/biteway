"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Header } from "@/components/layout/Header";
import { confirmStripeOrderPayment, getCustomerOrder, type CustomerOrder } from "@/services/orderService";

export default function CheckoutReturnPage() {
  const [orderId, setOrderId] = useState("");
  const [order, setOrder] = useState<CustomerOrder | null>(null);
  const [message, setMessage] = useState("Confirming your payment securely…");
  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("order_id") ?? "";
    setOrderId(id);
    if (!id) {
      setError("The payment return link is missing its order reference.");
      return;
    }

    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancelled = params.get("cancelled") === "1";
    if (cancelled) setMessage("Checkout was cancelled. No payment confirmation has been received.");

    async function checkPayment(attempt: number) {
      try {
        if (attempt === 0 && !cancelled) {
          const confirmed = await confirmStripeOrderPayment(id).catch(() => null);
          if (!active) return;
          if (confirmed?.confirmed || confirmed?.paymentStatus === "PAID") {
            setMessage("Payment done! Your order is confirmed.");
            setOrder((prev) => (prev ? { ...prev, paymentStatus: "PAID" } : prev));
            timer = setTimeout(() => {
              if (active) window.location.replace(`/orders/${encodeURIComponent(id)}`);
            }, 1000);
            return;
          }
        }
        const result = await getCustomerOrder(id);
        if (!active) return;
        setOrder(result);
        if (result.paymentStatus === "PAID") {
          setMessage("Payment done! Your order is confirmed.");
          timer = setTimeout(() => {
            if (active) window.location.replace(`/orders/${encodeURIComponent(id)}`);
          }, 1000);
          return;
        }
        if (result.paymentStatus === "FAILED") {
          setMessage("This payment session expired or was not completed. You can securely try again.");
          return;
        }
        if (attempt < 20) {
          timer = setTimeout(() => void checkPayment(attempt + 1), 1500);
        } else {
          setMessage("Payment is still processing. You can check the order or safely reopen checkout.");
        }
      } catch (requestError) {
        if (active) setError(requestError instanceof Error ? requestError.message : "Unable to verify this payment.");
      }
    }
    void checkPayment(0);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  async function resumePayment() {
    if (!orderId) return;
    setRetrying(true);
    setError("");
    try {
      window.location.assign(`/checkout/payment?order_id=${encodeURIComponent(orderId)}`);
    } finally {
      setRetrying(false);
    }
  }

  return <main className="tracking-page">
    <Header />
    <section className="tracking-shell checkout-return-shell">
      <div className="tracking-content checkout-return-content">
        <span className="tracking-eyebrow">SECURE PAYMENT</span>
        <div className="checkout-return-mark" aria-hidden="true">{order?.paymentStatus === "PAID" ? "✓" : "•"}</div>
        <h1>Payment status</h1>
        <p role="status">{message}</p>
        {order && <p className="checkout-return-reference">Order #{order.orderReference} · {order.paymentStatus}</p>}
        {error && <p className="tracking-error" role="alert">{error}</p>}
        <div className="checkout-return-actions">
          {orderId && <button className="auth-submit checkout-submit" type="button" disabled={retrying} onClick={() => void resumePayment()}>
            {retrying ? "Opening secure checkout…" : "Return to secure checkout"}
          </button>}
          {order && <Link className="checkout-back-link" href={`/orders/${encodeURIComponent(order.id)}`}>View order details</Link>}
          {!order && <Link className="checkout-back-link" href="/account">Return to your account</Link>}
        </div>
      </div>
    </section>
  </main>;
}

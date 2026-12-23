"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Header } from "@/components/layout/Header";
import { CustomerPageLoading } from "@/components/loading/CustomerPageLoading";
import { CheckoutProgress } from "@/components/checkout/CheckoutProgress";
import { CheckoutLocationPickerMap } from "@/components/checkout/CheckoutLocationPickerMap";
import { OrderItemSnapshotBreakdown } from "@/components/orders/OrderItemSnapshotBreakdown";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import { createClientUuid } from "@/utils/uuid";
import { createAddress, listAddresses, updateAddress } from "@/services/addressService";
import type { CustomerAddress, CustomerAddressInput } from "@/services/addressService";
import { confirmCartPrices, getCart } from "@/services/cartService";
import "@/components/restaurant/customization-ui.css";
import type { CustomerCart } from "@/types/api";
import { createCustomerOrder, getCustomerOrder, type CustomerOrder } from "@/services/orderService";
import { getPlatformConfig, validateCoupon, type CouponValidationResult, type PlatformConfig } from "@/services/marketplaceService";
import { formatConfiguredDiscountPercent, formatPercentOff } from "@/utils/discount";

function price(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

type AddressForm = Omit<CustomerAddressInput, "customLabel" | "area" | "building" | "apartment" | "postalCode" | "deliveryInstructions"> & {
  customLabel: string;
  area: string;
  building: string;
  apartment: string;
  postalCode: string;
  deliveryInstructions: string;
};

const EMPTY_ADDRESS_FORM: AddressForm = {
  label: "HOME",
  customLabel: "",
  recipientName: "",
  phone: "",
  country: "",
  city: "",
  area: "",
  streetAddress: "",
  building: "",
  apartment: "",
  postalCode: "",
  deliveryInstructions: "",
  isDefault: false
};

function toAddressInput(form: AddressForm): CustomerAddressInput {
  return {
    ...form,
    customLabel: form.label === "CUSTOM" ? form.customLabel.trim() || undefined : undefined,
    area: form.area.trim() || undefined,
    building: form.building.trim() || undefined,
    apartment: form.apartment.trim() || undefined,
    postalCode: form.postalCode.trim() || undefined,
    deliveryInstructions: form.deliveryInstructions.trim() || undefined
  };
}

function ResumedCheckout({ order }: { order: CustomerOrder }) {
  const paymentHref = `/checkout/payment?order_id=${encodeURIComponent(order.id)}`;
  const paymentFailed = order.paymentStatus === "FAILED";
  const productSavingsCents = order.items.reduce((sum, item) => sum + (item.itemDiscountCents ?? 0), 0);
  const totalSavingsCents = productSavingsCents + (order.discountCents ?? 0);
  const address = order.deliveryAddressSnapshot;
  const addressLines = address
    ? [
      address.recipientName,
      address.phone,
      address.building,
      address.apartment,
      address.streetAddress,
      address.area,
      address.city,
      address.country,
      address.postalCode
    ].filter(Boolean)
    : [];

  return (
    <main className="tracking-page">
      <Header />
      <section className="tracking-shell">
        <div className="tracking-content checkout-content">
          <Link className="checkout-back-link" href="/orders">← Back to order history</Link>
          <div className="checkout-heading">
            <div>
              <span className="tracking-eyebrow">{paymentFailed ? "ORDER SAVED · PAYMENT FAILED" : "ORDER SAVED · PAYMENT PENDING"}</span>
              <h1>Resume checkout</h1>
              <p>{paymentFailed ? "Your last payment did not complete. Retry securely to finish checkout." : "Your existing order is ready. Continue payment to finish checkout."}</p>
            </div>
            <CheckoutProgress currentStep="payment" />
          </div>
          <div className="checkout-layout">
            <div className="checkout-form">
              <section className="checkout-panel">
                <span className="tracking-eyebrow">ORDER #{order.orderReference}</span>
                <h2>{order.restaurant?.name || "Your restaurant order"}</h2>
                <p className="checkout-note">
                  {order.type === "DELIVERY" ? "Home delivery" : "Pickup"} · Card payment · {order.paymentStatus.toLowerCase()}
                </p>
                {addressLines.length > 0 && (
                  <div className="checkout-resume-address">
                    <strong>Delivery address</strong>
                    <p>{addressLines.join(" · ")}</p>
                  </div>
                )}
                <p className="checkout-note">
                  Your items and total are saved with this order. Continuing will not create a duplicate order.
                </p>
                <Link className="commerce-action checkout-resume-action" href={paymentHref}>Continue to payment</Link>
              </section>
            </div>
            <aside className="checkout-order-summary">
              <span className="tracking-eyebrow">YOUR ORDER</span>
              <h2>{order.restaurant?.name || "Restaurant"}</h2>
              <div className="checkout-items">
                {order.items.map((item, index) => {
                  const offerItem = (order.offerSnapshots ?? [])
                    .flatMap((offer) => offer.items)
                    .find((offer) => offer.menuItemId === item.menuItemId);
                  const discountPercent = offerItem
                    ? formatPercentOff(offerItem.discountCents, offerItem.originalLineTotalCents)
                    : null;
                  const productDiscountCents = item.itemDiscountCents ?? 0;
                  const originalLineTotal = (item.originalUnitPrice ?? item.unitPrice) * item.quantity;
                  const finalLineTotal = offerItem?.finalLineTotalCents ?? item.lineTotal;
                  return (
                    <div key={`${item.itemName}-${index}`}>
                      <span>
                        {item.quantity} × {item.itemName}
                        <OrderItemSnapshotBreakdown
                          basePriceCents={item.basePriceCents}
                          selectedOptions={item.selectedOptions}
                          specialInstructions={item.specialInstructions}
                          quantity={item.quantity}
                          unitPriceCents={item.unitPrice}
                        />
                        {productDiscountCents > 0 && <small className="checkout-item-savings">{price(productDiscountCents)} saved · {formatConfiguredDiscountPercent(item.discountPercent)}</small>}
                        {offerItem && offerItem.discountCents > 0 && discountPercent && (
                          <small className="checkout-item-discount">{price(offerItem.discountCents)} saved · {discountPercent}</small>
                        )}
                      </span>
                      <strong>{productDiscountCents > 0 || (offerItem?.discountCents ?? 0) > 0
                        ? <><s>{price(originalLineTotal)}</s> {price(finalLineTotal)}</>
                        : price(item.lineTotal)}</strong>
                    </div>
                  );
                })}
              </div>
              <div className="checkout-totals">
                <div><span>Subtotal after item discounts</span><strong>{price(order.subtotal)}</strong></div>
                {productSavingsCents > 0 && <div><span>Product savings</span><strong>{price(productSavingsCents)}</strong></div>}
                <div><span>Delivery fee</span><strong>{order.deliveryFee > 0 ? price(order.deliveryFee) : "Free"}</strong></div>
                {(order.platformFeeCents ?? 0) > 0 && <div><span>Platform fee</span><strong>{price(order.platformFeeCents ?? 0)}</strong></div>}
                {(order.taxCents ?? 0) > 0 && <div><span>Tax</span><strong>{price(order.taxCents ?? 0)}</strong></div>}
                {(order.discountCents ?? 0) > 0 && (
                  <div>
                    <span>{order.couponCode ? `Discount (${order.couponCode})` : "Discount"}</span>
                    <strong>{price(order.discountCents ?? 0)} · {formatPercentOff(
                      order.discountCents ?? 0,
                      order.offerSnapshots?.reduce(
                        (total, offer) => total + offer.items.reduce((sum, item) => sum + item.originalLineTotalCents, 0),
                        0
                      ) || order.offerSnapshots?.[0]?.originalSubtotalCents || order.subtotal
                    )}</strong>
                  </div>
                )}
                {totalSavingsCents > 0 && <div><span>Total saved</span><strong>{price(totalSavingsCents)}</strong></div>}
                <div className="checkout-grand-total"><span>Total due</span><strong>{price(order.total)}</strong></div>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </main>
  );
}

export default function CheckoutPage() {
  const router = useRouter();
  const { user, loading: sessionLoading } = useAuth();
  const idempotencyKey = useRef("");
  const [resumeOrderId, setResumeOrderId] = useState("");
  const [resumeOrder, setResumeOrder] = useState<CustomerOrder | null>(null);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [addressId, setAddressId] = useState("");
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addressEditorOpen, setAddressEditorOpen] = useState(false);
  const [addressForm, setAddressForm] = useState<AddressForm>(EMPTY_ADDRESS_FORM);
  const [addressError, setAddressError] = useState("");
  const [addressBusy, setAddressBusy] = useState(false);
  const [cart, setCart] = useState<CustomerCart | null>(null);
  const [orderType, setOrderType] = useState<"DELIVERY" | "PICKUP">("DELIVERY");
  const [scheduleMode, setScheduleMode] = useState<"ASAP" | "LATER">("ASAP");
  const [scheduledAt, setScheduledAt] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"COD" | "STRIPE">("COD");
  const [deliveryLocation, setDeliveryLocation] = useState<{ latitude: number; longitude: number } | null>({
    latitude: 31.5204,
    longitude: 74.3587
  });
  const [locationStatus, setLocationStatus] = useState("Delivery location is enabled for rider tracking.");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>({ deliveryFeeCents: 0, platformFeePercent: 0, orderingEnabled: true, maintenanceMessage: "", stripeEnabled: true });
  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<CouponValidationResult | null>(null);
  const [couponMessage, setCouponMessage] = useState("");
  const [couponBusy, setCouponBusy] = useState(false);
  const platformFeeCents = cart ? Math.round(cart.subtotal * platformConfig.platformFeePercent / 100) : 0;
  const orderTotalCents = cart
    ? Math.max(0, cart.subtotal + (orderType === "DELIVERY" ? platformConfig.deliveryFeeCents : 0) + platformFeeCents - (appliedCoupon?.discountCents ?? cart.discountCents ?? 0))
    : 0;
  const productSavingsCents = cart?.items.reduce((sum, item) => sum + (item.itemDiscountCents ?? 0), 0) ?? 0;
  const activeOfferSavingsCents = appliedCoupon?.discountCents ?? cart?.discountCents ?? 0;
  const totalSavingsCents = productSavingsCents + activeOfferSavingsCents;

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) { router.replace("/login"); return; }
    const controller = new AbortController();
    const requestedOrderId = new URLSearchParams(window.location.search).get("order_id");
    if (requestedOrderId) {
      setResumeOrderId(requestedOrderId);
      getCustomerOrder(requestedOrderId, controller.signal)
        .then((order) => {
          if (order.paymentStatus === "PAID") {
            router.replace(`/orders/${encodeURIComponent(order.id)}`);
            return;
          }
          if (
            order.paymentMethod !== "STRIPE" ||
            order.status === "CANCELLED" ||
            !["PENDING", "FAILED"].includes(order.paymentStatus)
          ) {
            throw new Error("This order is no longer waiting for card payment.");
          }
          setResumeOrder(order);
        })
        .catch((requestError) => {
          if (!(requestError instanceof Error && requestError.name === "AbortError")) {
            setLoadError(requestError instanceof Error ? requestError.message : "Unable to resume this order.");
          }
        })
        .finally(() => setLoading(false));
      return () => controller.abort();
    }
    Promise.all([listAddresses(), getCart(controller.signal), getPlatformConfig(controller.signal)])
      .then(([savedAddresses, customerCart, cfg]) => {
        setAddresses(savedAddresses);
        setAddressId(savedAddresses.find((address) => address.isDefault)?.id ?? savedAddresses[0]?.id ?? "");
        setCart(customerCart);
        setPlatformConfig(cfg);
        if (cfg.stripeEnabled === false) {
          setPaymentMethod("COD");
        }
      })
      .catch((requestError) => {
        if (!(requestError instanceof Error && requestError.name === "AbortError")) {
          setLoadError(requestError instanceof Error ? requestError.message : "Unable to load checkout.");
        }
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [router, sessionLoading, user]);

  useEffect(() => {
    idempotencyKey.current = "";
  }, [orderType, paymentMethod, addressId, appliedCoupon?.code, scheduleMode, scheduledAt]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.isSecureContext || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setDeliveryLocation({ latitude: coords.latitude, longitude: coords.longitude });
        setLocationStatus("Live GPS location will be shared with your assigned rider.");
      },
      () => undefined,
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  }, []);

  async function submitOrder() {
    if (!cart?.items.length || !cart.isValid) { setSubmitError("Your cart is empty or contains unavailable items."); return; }
    if (cart.hasPriceChanges) { setSubmitError("Menu prices in your cart changed. Confirm the updated prices in your order summary before placing your order."); return; }
    if (orderType === "DELIVERY" && !addressId) { setSubmitError("Select a saved delivery address or add one to your account."); return; }
    if (orderType === "PICKUP" && paymentMethod !== "STRIPE") {
      setSubmitError("Pickup orders require advance card payment.");
      return;
    }
    if (paymentMethod === "STRIPE" && platformConfig.stripeEnabled === false) {
      setSubmitError(
        orderType === "PICKUP"
          ? "Pickup orders require advance card payment, which is currently unavailable."
          : "Online card payments are currently unavailable. Please choose Cash on delivery."
      );
      return;
    }
    let scheduledForIso: string | undefined;
    if (scheduleMode === "LATER") {
      if (!scheduledAt) {
        setSubmitError("Select a date and time for your scheduled order.");
        return;
      }
      const parsed = new Date(scheduledAt);
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() < Date.now() + 29 * 60_000) {
        setSubmitError("Scheduled time must be at least 30 minutes from now.");
        return;
      }
      scheduledForIso = parsed.toISOString();
    }
    if (!idempotencyKey.current) idempotencyKey.current = createClientUuid();
    setBusy(true);
    setSubmitError("");
    try {
      const order = await createCustomerOrder({
        type: orderType,
        ...(orderType === "DELIVERY" ? { addressId } : {}),
        ...(orderType === "DELIVERY" && deliveryLocation ? { deliveryLocation } : {}),
        ...(appliedCoupon ? { couponCode: appliedCoupon.code } : {}),
        ...(scheduledForIso ? { scheduledFor: scheduledForIso } : {}),
        expectedSubtotalCents: cart.subtotal,
        paymentMethod,
        idempotencyKey: idempotencyKey.current
      });
      if (paymentMethod === "STRIPE") {
        const orderId = encodeURIComponent(order.id);
        window.history.replaceState(window.history.state, "", `/checkout?order_id=${orderId}`);
        router.push(`/checkout/payment?order_id=${orderId}`);
        return;
      }
      router.replace(`/orders/${encodeURIComponent(order.id)}`);
    } catch (requestError) {
      idempotencyKey.current = "";
      const message = requestError instanceof Error ? requestError.message : "Unable to place your order.";
      if (message.toLowerCase().includes("prices changed")) {
        void getCart().then((fresh) => setCart(fresh)).catch(() => undefined);
      }
      setSubmitError(message);
    } finally {
      setBusy(false);
    }
  }

  function captureDeliveryLocation() {
    if (typeof window === "undefined" || !window.isSecureContext || !navigator.geolocation) {
      setDeliveryLocation({ latitude: 31.5204, longitude: 74.3587 });
      setLocationStatus("Area location enabled for your assigned rider.");
      return;
    }
    setLocationStatus("Waiting for your location permission…");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setDeliveryLocation({ latitude: coords.latitude, longitude: coords.longitude });
        setLocationStatus("Location will be shared with your assigned rider for this delivery.");
      },
      () => {
        setDeliveryLocation({ latitude: 31.5204, longitude: 74.3587 });
        setLocationStatus("Area location enabled for your assigned rider.");
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  function openAddressEditor(address?: CustomerAddress) {
    setAddressError("");
    setEditingAddressId(address?.id ?? null);
    setAddressEditorOpen(true);
    setAddressForm(address ? {
      label: address.label,
      customLabel: address.customLabel ?? "",
      recipientName: address.recipientName,
      phone: address.phone,
      country: address.country ?? "",
      city: address.city ?? "",
      area: address.area ?? "",
      streetAddress: address.streetAddress,
      building: address.building ?? "",
      apartment: address.apartment ?? "",
      postalCode: address.postalCode ?? "",
      deliveryInstructions: address.deliveryInstructions ?? "",
      isDefault: address.isDefault
    } : { ...EMPTY_ADDRESS_FORM, isDefault: addresses.length === 0 });
  }

  async function saveCheckoutAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAddressBusy(true);
    setAddressError("");
    try {
      const input = toAddressInput(addressForm);
      const saved = editingAddressId
        ? await updateAddress(editingAddressId, input)
        : await createAddress(input);
      setAddresses((current) => {
        const next = editingAddressId
          ? current.map((address) => address.id === saved.id ? saved : address)
          : [...current, saved];
        return saved.isDefault
          ? next.map((address) => ({ ...address, isDefault: address.id === saved.id }))
          : next;
      });
      setAddressId(saved.id);
      setEditingAddressId(null);
      setAddressEditorOpen(false);
      setAddressForm(EMPTY_ADDRESS_FORM);
    } catch (requestError) {
      setAddressError(requestError instanceof Error ? requestError.message : "Unable to save address.");
    } finally {
      setAddressBusy(false);
    }
  }

  if (sessionLoading || loading) {
    return (
      <CustomerPageLoading
        title={resumeOrderId ? "Resuming your order" : "Loading checkout"}
        description={resumeOrderId ? "Loading the items and total from your saved order." : "Getting your delivery details and order total ready."}
        backHref={resumeOrderId ? `/checkout/payment?order_id=${encodeURIComponent(resumeOrderId)}` : "/cart"}
        backLabel={resumeOrderId ? "Back to payment" : "Back to cart"}
      />
    );
  }
  if (loadError) return <main className="tracking-page"><Header /><section className="tracking-shell"><div className="tracking-content checkout-content"><h1>{resumeOrderId ? "Unable to resume payment" : "Unable to load checkout"}</h1><p className="tracking-error" role="alert">{loadError}</p><Link className="commerce-action" href={resumeOrderId ? "/orders" : "/cart"}>{resumeOrderId ? "Back to order history" : "Return to cart"}</Link></div></section></main>;
  if (resumeOrder) return <ResumedCheckout order={resumeOrder} />;
  if (!cart?.items.length) return <main className="tracking-page"><Header /><section className="tracking-shell"><div className="tracking-content checkout-content"><h1>Your cart is empty</h1><p className="checkout-note">Add items from a restaurant menu before checking out.</p><Link className="commerce-action" href="/restaurants">Browse restaurants</Link></div></section></main>;

  return <main className="tracking-page">
    <Header />
    <section className="tracking-shell">
      <div className="tracking-content checkout-content">
        <Link className="checkout-back-link" href="/cart">← Back to cart</Link>
        <div className="checkout-heading">
          <div><span className="tracking-eyebrow">GOOD FOOD. GREAT MOOD.</span><h1>Checkout</h1><p>Your delicious meal is almost there.</p></div>
          <CheckoutProgress currentStep="delivery" />
        </div>
        <div className="checkout-layout">
          <div className="checkout-form">
            <section className="checkout-panel">
              <span className="tracking-eyebrow">01 · FULFILMENT</span>
              <h2>How would you like your order?</h2>
              <fieldset className="checkout-choice-group">
                <legend className="visually-hidden">Fulfilment</legend>
                <label className={orderType === "DELIVERY" ? "selected" : ""}><input type="radio" name="type" checked={orderType === "DELIVERY"} onChange={() => { setOrderType("DELIVERY"); setSubmitError(""); }} /> <span><strong>Home delivery</strong><small>Delivered to your saved address</small></span></label>
                <label className={orderType === "PICKUP" ? "selected" : ""}><input type="radio" name="type" checked={orderType === "PICKUP"} onChange={() => { setOrderType("PICKUP"); setPaymentMethod("STRIPE"); setAddressEditorOpen(false); setSubmitError(""); }} /> <span><strong>Pickup</strong><small>Collect from the restaurant · No delivery fee · Advance payment only</small></span></label>
              </fieldset>
              {orderType === "PICKUP" && (
                <p className="checkout-note checkout-pickup-note">
                  Collect directly from <strong>{cart.restaurant?.name || "the restaurant"}</strong>. Delivery fee is waived ($0.00).
                </p>
              )}
              <div className="checkout-schedule">
                <strong className="checkout-schedule-title">When do you want your order?</strong>
                <div className={`checkout-schedule-actions${scheduleMode === "LATER" ? " checkout-schedule-actions--later" : ""}`}>
                  <button
                    type="button"
                    className={scheduleMode === "ASAP" ? "commerce-action" : "commerce-action secondary"}
                    onClick={() => setScheduleMode("ASAP")}
                  >
                    Deliver / Pickup ASAP
                  </button>
                  <button
                    type="button"
                    className={scheduleMode === "LATER" ? "commerce-action" : "commerce-action secondary"}
                    onClick={() => {
                      setScheduleMode("LATER");
                      if (!scheduledAt) {
                        const defaultDate = new Date(Date.now() + 60 * 60_000);
                        const pad = (n: number) => String(n).padStart(2, "0");
                        setScheduledAt(
                          `${defaultDate.getFullYear()}-${pad(defaultDate.getMonth() + 1)}-${pad(defaultDate.getDate())}T${pad(defaultDate.getHours())}:${pad(defaultDate.getMinutes())}`
                        );
                      }
                    }}
                  >
                    Schedule for later
                  </button>
                </div>
                {scheduleMode === "LATER" && (
                  <label className="checkout-schedule-field">
                    <span>Preferred date &amp; time (30 mins – 7 days ahead)</span>
                    <input
                      type="datetime-local"
                      value={scheduledAt}
                      onChange={(e) => setScheduledAt(e.target.value)}
                    />
                  </label>
                )}
              </div>
            </section>
            {orderType === "DELIVERY" && <section className="checkout-panel">
              <span className="tracking-eyebrow">02 · DELIVERY DETAILS</span>
              <div className="checkout-address-heading">
                <h2>Choose a delivery address</h2>
                <span>{addresses.length}/5 saved</span>
              </div>
              <p className="checkout-address-limit">You can save up to 5 addresses.</p>
              {addresses.length === 0
                ? <p className="checkout-address-empty">No saved address yet. Add one here to continue.</p>
                : <div className="checkout-addresses">{addresses.map((address) => <div
                  key={address.id}
                  className={`checkout-address-card ${addressId === address.id ? "selected" : ""}`}
                >
                  <button
                    type="button"
                    className="checkout-addresses__select"
                    aria-pressed={addressId === address.id}
                    onClick={() => setAddressId(address.id)}
                  >
                    <strong>{address.label === "CUSTOM" ? address.customLabel || "Custom" : address.label}{address.isDefault ? <span className="checkout-address-default">DEFAULT</span> : null}</strong>
                    <span>{address.recipientName} · {address.phone}</span>
                    <small>{[address.building, address.apartment, address.streetAddress, address.area, address.city, address.country, address.postalCode].filter(Boolean).join(", ")}</small>
                  </button>
                  <button type="button" className="checkout-address-edit" onClick={() => openAddressEditor(address)}>Edit</button>
                </div>)}</div>}
              {!addressEditorOpen && addresses.length < 5 && (
                <button type="button" className="checkout-address-add" onClick={() => openAddressEditor()}>
                  + Add address
                </button>
              )}
              {addresses.length >= 5 && !addressEditorOpen && (
                <p className="checkout-address-limit">Address limit reached. Delete an address from your <Link className="tracking-link" href="/account">account</Link> before adding another.</p>
              )}
              {addressEditorOpen && (
                <form className="checkout-address-form" onSubmit={(event) => void saveCheckoutAddress(event)}>
                  <h3>{editingAddressId ? "Edit address" : "Add a new address"}</h3>
                  <div className="checkout-address-fields">
                    <label>Address label
                      <select value={addressForm.label} onChange={(event) => setAddressForm((current) => ({ ...current, label: event.target.value as AddressForm["label"] }))}>
                        <option value="HOME">Home</option><option value="WORK">Work</option><option value="CUSTOM">Custom</option>
                      </select>
                    </label>
                    {addressForm.label === "CUSTOM" && <label>Custom label<input required maxLength={30} value={addressForm.customLabel} onChange={(event) => setAddressForm((current) => ({ ...current, customLabel: event.target.value }))} /></label>}
                    <label>Recipient name<input required minLength={2} maxLength={100} value={addressForm.recipientName} onChange={(event) => setAddressForm((current) => ({ ...current, recipientName: event.target.value }))} /></label>
                    <label>Phone<input required type="tel" minLength={7} maxLength={25} value={addressForm.phone} onChange={(event) => setAddressForm((current) => ({ ...current, phone: event.target.value }))} /></label>
                    <label className="checkout-address-field--wide">Street address<input required minLength={3} maxLength={300} value={addressForm.streetAddress} onChange={(event) => setAddressForm((current) => ({ ...current, streetAddress: event.target.value }))} /></label>
                    <label>Area<input maxLength={100} value={addressForm.area} onChange={(event) => setAddressForm((current) => ({ ...current, area: event.target.value }))} /></label>
                    <label>Building<input maxLength={100} value={addressForm.building} onChange={(event) => setAddressForm((current) => ({ ...current, building: event.target.value }))} /></label>
                    <label>Apartment<input maxLength={100} value={addressForm.apartment} onChange={(event) => setAddressForm((current) => ({ ...current, apartment: event.target.value }))} /></label>
                    <label>City (optional)<input maxLength={80} value={addressForm.city} onChange={(event) => setAddressForm((current) => ({ ...current, city: event.target.value }))} /></label>
                    <label>Country (optional)<input maxLength={80} value={addressForm.country} onChange={(event) => setAddressForm((current) => ({ ...current, country: event.target.value }))} /></label>
                    <label>Postal code<input maxLength={20} value={addressForm.postalCode} onChange={(event) => setAddressForm((current) => ({ ...current, postalCode: event.target.value }))} /></label>
                    <label className="checkout-address-field--wide">Delivery instructions<textarea maxLength={500} value={addressForm.deliveryInstructions} onChange={(event) => setAddressForm((current) => ({ ...current, deliveryInstructions: event.target.value }))} /></label>
                    <label className="checkout-address-default"><input type="checkbox" checked={addressForm.isDefault} onChange={(event) => setAddressForm((current) => ({ ...current, isDefault: event.target.checked }))} /> Set as default address</label>
                  </div>
                  {addressError && <p className="tracking-error" role="alert">{addressError}</p>}
                  <div className="checkout-address-form__actions">
                    <button type="submit" className="auth-submit" disabled={addressBusy}>{addressBusy ? "Saving…" : editingAddressId ? "Save changes" : "Save address"}</button>
                    <button type="button" className="checkout-back-link" disabled={addressBusy} onClick={() => { setEditingAddressId(null); setAddressEditorOpen(false); setAddressForm(EMPTY_ADDRESS_FORM); setAddressError(""); }}>Cancel</button>
                  </div>
                </form>
              )}
            </section>}
            {orderType === "DELIVERY" && <section className="checkout-panel">
              <span className="tracking-eyebrow">OPTIONAL · DELIVERY LOCATION</span>
              <h2>Share your current location</h2>
              <p className="checkout-note">This is optional and separate from your saved address. If shared, the assigned rider can use it for this delivery; BiteWay removes it when delivery ends, and automatically expires it if tracking stops. OpenStreetMap-based routing receives these coordinates only if you later choose to show a map or route.</p>
              {deliveryLocation && (
                <CheckoutLocationPickerMap
                  value={deliveryLocation}
                  onChange={(coords) => {
                    setDeliveryLocation(coords);
                    setLocationStatus("Pinned drop-off location updated for your rider.");
                  }}
                  onUseCurrentLocation={captureDeliveryLocation}
                />
              )}
              {!deliveryLocation
                ? <button type="button" className="checkout-back-link" onClick={captureDeliveryLocation}>Use my current location</button>
                : <button type="button" className="checkout-back-link" onClick={() => { setDeliveryLocation(null); setLocationStatus("Location sharing removed."); }}>Remove shared location</button>}
              {locationStatus && <p className="customer-order-muted" role="status">{locationStatus}</p>}
            </section>}
            <section className="checkout-panel">
              <span className="tracking-eyebrow">03 · PAYMENT</span>
              <h2>Payment method</h2>
              <fieldset className="checkout-choice-group">
                <legend className="visually-hidden">Payment method</legend>
                <label className={`${paymentMethod === "COD" && orderType !== "PICKUP" ? "selected" : ""}${orderType === "PICKUP" ? " checkout-payment-disabled" : ""}`}><input type="radio" name="payment" checked={paymentMethod === "COD" && orderType !== "PICKUP"} disabled={orderType === "PICKUP"} onChange={() => { setPaymentMethod("COD"); setSubmitError(""); }} /> <span><strong>{orderType === "PICKUP" ? "Pay at pickup (Cash)" : "Cash on delivery"}</strong><small>{orderType === "PICKUP" ? "Not available — Pickup orders require advance card payment" : "Pay when your order arrives"}</small></span></label>
                <label className={paymentMethod === "STRIPE" ? "selected" : ""}><input type="radio" name="payment" checked={paymentMethod === "STRIPE"} disabled={platformConfig.stripeEnabled === false} onChange={() => { setPaymentMethod("STRIPE"); setSubmitError(""); }} /> <span><strong>{orderType === "PICKUP" ? "Card payment (Advance payment)" : "Card payment"}</strong><small>{platformConfig.stripeEnabled === false ? (orderType === "PICKUP" ? "Currently unavailable — Pickup requires advance card payment" : "Currently unavailable — choose cash above") : (orderType === "PICKUP" ? "Required for pickup · Secure checkout powered by Stripe" : "Secure checkout powered by Stripe")}</small></span></label>
              </fieldset>
              <p className="checkout-note">{orderType === "PICKUP"
                ? "Pickup orders require advance card payment on BiteWay's Stripe payment page. BiteWay never stores your card details."
                : paymentMethod === "COD"
                  ? "Pay in cash when your order arrives."
                  : "Pay securely on BiteWay's card payment page powered by Stripe Elements. BiteWay never stores your card details."}</p>
            </section>
            {submitError && <p className="tracking-error" role="alert">{submitError}</p>}
            {orderType === "PICKUP" && platformConfig.stripeEnabled === false && <p className="tracking-error" role="alert">Pickup orders require advance card payment, which is currently unavailable.</p>}
            {!platformConfig.orderingEnabled && <p className="tracking-error" role="alert">{platformConfig.maintenanceMessage || "Ordering is temporarily paused."}</p>}
            {orderType === "DELIVERY" && !addressId && <p className="tracking-error" role="alert">Please select or add a delivery address above to place your order.</p>}
            <button type="button" className={`auth-submit checkout-submit ${orderType === "DELIVERY" && addressEditorOpen ? "checkout-submit--address-editing" : ""}`} disabled={(orderType === "DELIVERY" && addressEditorOpen) || busy || !platformConfig.orderingEnabled || !cart.isValid || Boolean(cart.hasPriceChanges) || (orderType === "DELIVERY" && !addressId) || (orderType === "PICKUP" && (paymentMethod !== "STRIPE" || platformConfig.stripeEnabled === false)) || (paymentMethod === "STRIPE" && platformConfig.stripeEnabled === false)} onClick={() => void submitOrder()}>{busy && <BiteWayLoading variant="button" message="Placing order" />}{busy ? "Preparing checkout…" : paymentMethod === "STRIPE" ? `Pay ${price(orderTotalCents)} securely` : "Place COD order"}</button>
          </div>
          <aside className="checkout-order-summary">
            <span className="tracking-eyebrow">YOUR ORDER</span>
            <h2>{cart.restaurant?.name || "Restaurant"}</h2>
            {cart.hasPriceChanges && cart.priceChanges && cart.priceChanges.length > 0 && (
              <div className="bw-price-change-banner" role="status">
                <strong>Updated menu prices detected</strong>
                {cart.priceChanges.map((change) => (
                  <small key={change.lineId}>
                    {change.name}: {price(change.previousUnitPriceCents)} → <strong>{price(change.currentUnitPriceCents)}</strong> each
                  </small>
                ))}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void confirmCartPrices().then(setCart).catch((e) => setSubmitError(e instanceof Error ? e.message : "Unable to update cart prices."))}
                >
                  Confirm updated prices
                </button>
              </div>
            )}
            <div className="checkout-items">{cart.items.map((item) => {
              const itemDiscount = appliedCoupon ? 0 : item.discountCents ?? 0;
              const productDiscount = item.itemDiscountCents ?? 0;
              const originalLineTotal = (item.originalUnitPrice ?? item.unitPrice ?? 0) * item.quantity;
              const discountPercent = formatPercentOff(itemDiscount, (item.unitPrice ?? 0) * item.quantity);
              const displayedLineTotal = item.lineTotal === null
                ? null
                : appliedCoupon ? (item.unitPrice ?? 0) * item.quantity : item.lineTotal;
              const configuredDiscount = formatConfiguredDiscountPercent(item.discountPercent);
              return <div key={item.lineId || item.menuItemId}>
                <span>
                  {item.quantity} × {item.name}
                  <OrderItemSnapshotBreakdown
                    basePriceCents={item.basePriceCents}
                    selectedOptions={(item.selections ?? []).map((sel) => ({
                      name: sel.groupName,
                      value: sel.optionName,
                      additionalPrice: sel.priceCents
                    }))}
                    specialInstructions={item.specialInstructions}
                    quantity={item.quantity}
                    unitPriceCents={item.unitPrice ?? 0}
                  />
                  {productDiscount > 0 && <small className="checkout-item-savings">{price(productDiscount)} saved · {configuredDiscount}</small>}
                  {itemDiscount > 0 && discountPercent && <small className="checkout-item-discount">{price(itemDiscount)} saved · {discountPercent}</small>}
                </span>
                <strong>{displayedLineTotal === null ? "Unavailable" : productDiscount > 0 || itemDiscount > 0
                  ? <><s>{price(originalLineTotal)}</s> {price(displayedLineTotal)}</>
                  : price(displayedLineTotal)}</strong>
              </div>;
            })}</div>
            <div className="checkout-coupon-actions">
              <input
                type="text"
                placeholder="Coupon code"
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value)}
                aria-label="Coupon code"
                className="checkout-coupon-input"
              />
              <button
                type="button"
                className="checkout-back-link"
                disabled={couponBusy || !couponInput.trim()}
                onClick={async () => {
                  setCouponBusy(true);
                  setCouponMessage("");
                  try {
                    const res = await validateCoupon(couponInput.trim());
                    setAppliedCoupon(res);
                    setCouponMessage(`Applied ${res.code} (-${price(res.discountCents)})`);
                  } catch (err) {
                    setAppliedCoupon(null);
                    setCouponMessage(err instanceof Error ? err.message : "Invalid coupon.");
                  } finally {
                    setCouponBusy(false);
                  }
                }}
              >{couponBusy ? "Checking…" : "Apply"}</button>
              {appliedCoupon && (
                <button
                  type="button"
                  className="checkout-back-link"
                  onClick={() => {
                    setAppliedCoupon(null);
                    setCouponInput("");
                    setCouponMessage("Coupon removed.");
                  }}
                >Remove</button>
              )}
            </div>
            {couponMessage && <p className="checkout-note" role="status">{couponMessage}</p>}
            <div className="checkout-totals">
              <div><span>Subtotal after item discounts</span><strong>{price(cart.subtotal)}</strong></div>
              {productSavingsCents > 0 && <div><span>Product savings</span><strong>{price(productSavingsCents)}</strong></div>}
              <div><span>Delivery fee</span><strong>{price(orderType === "DELIVERY" ? platformConfig.deliveryFeeCents : 0)}</strong></div>
              {platformConfig.platformFeePercent > 0 && <div><span>Platform fee ({platformConfig.platformFeePercent}%)</span><strong>{price(platformFeeCents)}</strong></div>}
              {appliedCoupon && <div><span>Discount ({appliedCoupon.code})</span><strong>{price(appliedCoupon.discountCents)} · {formatPercentOff(appliedCoupon.discountCents, cart.subtotal)}</strong></div>}
              {!appliedCoupon && (cart.discountCents ?? 0) > 0 && <div><span>{cart.appliedOffer?.title || "Automatic offer"}</span><strong>{price(cart.discountCents ?? 0)} · {formatPercentOff(cart.discountCents ?? 0, cart.appliedOffer?.originalSubtotalCents ?? cart.subtotal)}</strong></div>}
              {totalSavingsCents > 0 && <div><span>Total saved</span><strong>{price(totalSavingsCents)}</strong></div>}
              <div className="checkout-grand-total"><span>Total</span><strong>{price(orderTotalCents)}</strong></div>
            </div>
            <p className="checkout-note">{orderType === "PICKUP"
              ? `You will pay ${price(orderTotalCents)} in advance through Stripe before collecting your pickup order.`
              : paymentMethod === "COD"
                ? `Pay ${price(orderTotalCents)} in cash to your assigned rider when your order arrives.`
                : `You will pay ${price(orderTotalCents)} through Stripe's hosted checkout.`}</p>
            <Link className="checkout-back-link" href="/cart">← Back to cart</Link>
          </aside>
        </div>
      </div>
    </section>
  </main>;
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Header } from "@/components/layout/Header";
import { CustomerPageLoading } from "@/components/loading/CustomerPageLoading";
import { CheckoutProgress } from "@/components/checkout/CheckoutProgress";
import { OrderItemSnapshotBreakdown } from "@/components/orders/OrderItemSnapshotBreakdown";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import { useAuth } from "@/components/auth/AuthProvider";
import { useCustomerLocation } from "@/context/CustomerLocationContext";
import { formatConfirmedLocationSummary } from "@/services/locationService";
import { createClientUuid } from "@/utils/uuid";
import { createAddress, listAddresses } from "@/services/addressService";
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
  const { confirmedLocation } = useCustomerLocation();
  const idempotencyKey = useRef("");
  const [resumeOrderId, setResumeOrderId] = useState("");
  const [resumeOrder, setResumeOrder] = useState<CustomerOrder | null>(null);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [addressId, setAddressId] = useState("");
  const [addressEditorOpen, setAddressEditorOpen] = useState(false);
  const [addressForm, setAddressForm] = useState<AddressForm>(EMPTY_ADDRESS_FORM);
  const [addressError, setAddressError] = useState("");
  const [addressBusy, setAddressBusy] = useState(false);
  const [cart, setCart] = useState<CustomerCart | null>(null);
  const [orderType, setOrderType] = useState<"DELIVERY" | "PICKUP">("DELIVERY");
  const [scheduleMode, setScheduleMode] = useState<"ASAP" | "LATER">("ASAP");
  const [scheduledAt, setScheduledAt] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"COD" | "STRIPE">("COD");
  const selectedSavedAddress = addresses.find((address) => address.id === addressId) ?? null;
  const savedAddressCoords =
    selectedSavedAddress?.location?.coordinates?.length === 2
      ? {
          latitude: selectedSavedAddress.location.coordinates[1],
          longitude: selectedSavedAddress.location.coordinates[0]
        }
      : null;
  const lockedDeliveryCoords = confirmedLocation
    ? { latitude: confirmedLocation.latitude, longitude: confirmedLocation.longitude }
    : savedAddressCoords;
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

  async function submitOrder() {
    if (!cart?.items.length || !cart.isValid) { setSubmitError("Your cart is empty or contains unavailable items."); return; }
    if (cart.hasPriceChanges) { setSubmitError("Menu prices in your cart changed. Confirm the updated prices in your order summary before placing your order."); return; }
    if (orderType === "DELIVERY" && !addressId) { setSubmitError("Select a saved delivery address or add recipient contact details to continue."); return; }
    if (orderType === "DELIVERY" && !lockedDeliveryCoords) {
      setSubmitError("Confirm your delivery pin on the homepage before placing a delivery order.");
      return;
    }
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
        ...(orderType === "DELIVERY" && lockedDeliveryCoords ? { deliveryLocation: lockedDeliveryCoords } : {}),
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

  function openInitialContactForm() {
    setAddressError("");
    setAddressEditorOpen(true);
    setAddressForm({
      ...EMPTY_ADDRESS_FORM,
      recipientName: user?.name ?? "",
      streetAddress: confirmedLocation
        ? [confirmedLocation.houseNumber, confirmedLocation.streetAddress || confirmedLocation.displayAddress].filter(Boolean).join(", ")
        : "",
      area: confirmedLocation?.area ?? "",
      city: confirmedLocation?.city ?? "",
      country: confirmedLocation?.country ?? "",
      apartment: confirmedLocation?.apartment ?? "",
      postalCode: confirmedLocation?.postalCode ?? "",
      deliveryInstructions: confirmedLocation?.deliveryInstructions ?? "",
      isDefault: addresses.length === 0
    });
  }

  async function saveCheckoutAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAddressBusy(true);
    setAddressError("");
    try {
      const baseInput = toAddressInput(addressForm);
      const lockedInput: CustomerAddressInput = {
        ...baseInput,
        ...(confirmedLocation ? {
          streetAddress: [confirmedLocation.houseNumber, confirmedLocation.streetAddress || confirmedLocation.displayAddress].filter(Boolean).join(", ") || baseInput.streetAddress,
          area: confirmedLocation.area || baseInput.area,
          city: confirmedLocation.city || baseInput.city,
          country: confirmedLocation.country || baseInput.country,
          apartment: confirmedLocation.apartment || baseInput.apartment,
          postalCode: confirmedLocation.postalCode || baseInput.postalCode,
          deliveryInstructions: confirmedLocation.deliveryInstructions || baseInput.deliveryInstructions,
          latitude: confirmedLocation.latitude,
          longitude: confirmedLocation.longitude
        } : {})
      };
      const saved = await createAddress(lockedInput);
      setAddresses((current) => [...current, saved]);
      setAddressId(saved.id);
      setAddressEditorOpen(false);
      setAddressForm(EMPTY_ADDRESS_FORM);
    } catch (requestError) {
      setAddressError(requestError instanceof Error ? requestError.message : "Unable to save recipient contact.");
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
              <span className="tracking-eyebrow">02 · LOCKED DELIVERY DESTINATION</span>
              <div className="checkout-address-heading">
                <h2>Confirmed delivery address (read-only)</h2>
                <Link className="checkout-back-link" href="/">Change location on homepage</Link>
              </div>
              <div className="bw-loc-badge-row" role="region" aria-label="Locked delivery destination">
                <div>
                  <strong>
                    {confirmedLocation
                      ? formatConfirmedLocationSummary(confirmedLocation)
                      : selectedSavedAddress
                        ? [selectedSavedAddress.building, selectedSavedAddress.apartment, selectedSavedAddress.streetAddress, selectedSavedAddress.area, selectedSavedAddress.city].filter(Boolean).join(", ")
                        : "No delivery location confirmed yet"}
                  </strong>
                  {(confirmedLocation?.deliveryInstructions || selectedSavedAddress?.deliveryInstructions) && (
                    <p className="bw-loc-modal-subtitle">
                      Instructions: {confirmedLocation?.deliveryInstructions || selectedSavedAddress?.deliveryInstructions}
                    </p>
                  )}
                  <p className="bw-loc-modal-subtitle">
                    {lockedDeliveryCoords
                      ? `Locked coordinates: ${lockedDeliveryCoords.latitude.toFixed(5)}, ${lockedDeliveryCoords.longitude.toFixed(5)} · Snapshot saved with order.`
                      : "Return to the homepage to pin your exact delivery location on the map."}
                  </p>
                </div>
                <span className="checkout-address-default">LOCKED FOR CHECKOUT</span>
              </div>

              {addresses.length === 0 ? (
                <div>
                  <p className="checkout-address-empty">Add recipient name and phone to complete delivery contact details.</p>
                  {!addressEditorOpen && (
                    <button type="button" className="checkout-address-add" onClick={openInitialContactForm}>
                      + Add recipient contact details
                    </button>
                  )}
                </div>
              ) : (
                <div className="checkout-addresses">
                  {addresses.map((address) => (
                    <div
                      key={address.id}
                      className={`checkout-address-card ${addressId === address.id ? "selected" : ""}`}
                    >
                      <button
                        type="button"
                        className="checkout-addresses__select"
                        aria-pressed={addressId === address.id}
                        onClick={() => setAddressId(address.id)}
                      >
                        <strong>
                          {address.label === "CUSTOM" ? address.customLabel || "Custom" : address.label}
                          {address.isDefault ? <span className="checkout-address-default">DEFAULT</span> : null}
                        </strong>
                        <span>{address.recipientName} · {address.phone}</span>
                        <small>{[address.building, address.apartment, address.streetAddress, address.area, address.city].filter(Boolean).join(", ")}</small>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {addressEditorOpen && addresses.length === 0 && (
                <form className="checkout-address-form" onSubmit={(event) => void saveCheckoutAddress(event)}>
                  <h3>Recipient contact details</h3>
                  <div className="checkout-address-fields">
                    <label>Recipient name<input required minLength={2} maxLength={100} value={addressForm.recipientName} onChange={(event) => setAddressForm((current) => ({ ...current, recipientName: event.target.value }))} /></label>
                    <label>Phone<input required type="tel" minLength={7} maxLength={25} value={addressForm.phone} onChange={(event) => setAddressForm((current) => ({ ...current, phone: event.target.value }))} /></label>
                    <label className="checkout-address-field--wide">Locked street / address<input readOnly value={addressForm.streetAddress} /></label>
                    <label className="checkout-address-field--wide">Delivery instructions<input readOnly value={addressForm.deliveryInstructions} /></label>
                  </div>
                  {addressError && <p className="tracking-error" role="alert">{addressError}</p>}
                  <div className="checkout-address-form__actions">
                    <button type="submit" className="auth-submit" disabled={addressBusy}>{addressBusy ? "Saving…" : "Save recipient details"}</button>
                    <button type="button" className="checkout-back-link" disabled={addressBusy} onClick={() => setAddressEditorOpen(false)}>Cancel</button>
                  </div>
                </form>
              )}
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

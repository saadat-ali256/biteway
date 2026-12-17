"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { CreditCard } from "lucide-react";
import { BiteWayLoading } from "@/components/loading/BiteWayLoading";
import {
  completeCardSetup,
  createCardSetupIntent,
  listSavedPaymentCards,
  removeSavedCard,
  setDefaultSavedCard,
  type SavedPaymentCard
} from "@/services/paymentMethodService";

function cardLabel(card: SavedPaymentCard): string {
  return card.brand.charAt(0).toUpperCase() + card.brand.slice(1);
}

function AddCardForm({
  onSaved,
  onCancel,
  onError
}: {
  onSaved: (card: SavedPaymentCard) => Promise<void>;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripe || !elements || saving) return;
    setSaving(true);
    onError("");
    try {
      const { error, setupIntent } = await stripe.confirmSetup({
        elements,
        confirmParams: {
          return_url: `${window.location.origin}/account?payment_method_setup=success`
        },
        redirect: "if_required"
      });
      if (error) {
        onError(error.message || "Your card could not be verified. Check the details and try again.");
      } else if (setupIntent?.status === "succeeded") {
        await onSaved(await completeCardSetup(setupIntent.id));
      } else {
        onError("Card verification has not completed. Please try again.");
      }
    } catch (requestError) {
      onError(requestError instanceof Error ? requestError.message : "Unable to save this card.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="account-card-form" onSubmit={(event) => void submit(event)}>
      <PaymentElement options={{ layout: "tabs" }} />
      <p className="account-card-security">Your card is stored securely by Stripe. BiteWay only receives the card brand and last four digits.</p>
      <div className="account-address-actions">
        <button type="button" disabled={saving} onClick={onCancel}>Cancel</button>
        <button type="submit" className="account-address-add" disabled={!stripe || !elements || saving}>
          {saving && <BiteWayLoading variant="button" message="Saving card" />}
          {saving ? "Verifying…" : "Save card"}
        </button>
      </div>
    </form>
  );
}

export function SavedCardsSection() {
  const router = useRouter();
  const setupReturnHandled = useRef(false);
  const [cards, setCards] = useState<SavedPaymentCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [addingCard, setAddingCard] = useState(false);
  const [clientSecret, setClientSecret] = useState("");
  const [publishableKey, setPublishableKey] = useState("");

  const refreshCards = useCallback(async () => {
    setError("");
    try {
      setCards(await listSavedPaymentCards());
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load saved cards.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshCards();
  }, [refreshCards]);

  useEffect(() => {
    const setupIntentId = new URLSearchParams(window.location.search).get("setup_intent");
    if (!setupIntentId || setupReturnHandled.current) return;
    setupReturnHandled.current = true;
    setBusy("complete");
    setError("");
    completeCardSetup(setupIntentId)
      .then((card) => {
        setCards((current) => [card, ...current.filter((item) => item.id !== card.id)]);
        setNotice(`${cardLabel(card)} ending in ${card.last4} saved.`);
        router.replace("/account");
      })
      .catch((requestError) => {
        setError(requestError instanceof Error ? requestError.message : "Unable to finish saving this card.");
        router.replace("/account");
      })
      .finally(() => setBusy(""));
  }, [router]);

  const stripePromise = useMemo(
    () => (publishableKey ? loadStripe(publishableKey) : null),
    [publishableKey]
  );

  async function beginAddCard() {
    setBusy("setup");
    setError("");
    setNotice("");
    try {
      const setup = await createCardSetupIntent();
      setClientSecret(setup.clientSecret);
      setPublishableKey(setup.publishableKey);
      setAddingCard(true);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to start secure card setup.");
    } finally {
      setBusy("");
    }
  }

  async function handleSaved(card: SavedPaymentCard) {
    setCards((current) => [card, ...current.filter((item) => item.id !== card.id)]);
    setAddingCard(false);
    setClientSecret("");
    setNotice(`${cardLabel(card)} ending in ${card.last4} saved.`);
  }

  async function handleDefault(card: SavedPaymentCard) {
    setBusy(card.id);
    setError("");
    setNotice("");
    try {
      await setDefaultSavedCard(card.id);
      await refreshCards();
      setNotice(`${cardLabel(card)} ending in ${card.last4} is now your default card.`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to update your default card.");
    } finally {
      setBusy("");
    }
  }

  async function handleRemove(card: SavedPaymentCard) {
    if (!window.confirm(`Remove ${cardLabel(card)} ending in ${card.last4}?`)) return;
    setBusy(card.id);
    setError("");
    setNotice("");
    try {
      await removeSavedCard(card.id);
      await refreshCards();
      setNotice("Saved card removed.");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to remove this card.");
    } finally {
      setBusy("");
    }
  }

  function cancelAddCard() {
    setAddingCard(false);
    setClientSecret("");
    setError("");
  }

  return (
    <section className="account-addresses account-saved-cards" aria-labelledby="saved-cards-title">
      <div className="account-address-heading">
        <h2 id="saved-cards-title">Saved payment cards</h2>
        <span>{cards.length} saved</span>
        <button type="button" className="account-address-add" disabled={busy !== "" || addingCard} onClick={() => void beginAddCard()}>
          {busy === "setup" ? "Preparing…" : "Add card"}
        </button>
      </div>
      <p className="account-address-empty">Add a card once, then choose it securely at checkout. Card numbers and security codes are never stored by BiteWay.</p>
      {loading && <p className="account-address-empty" role="status">Loading saved cards…</p>}
      {error && <p className="auth-message error" role="alert">{error} <button type="button" className="auth-text-button" onClick={() => void refreshCards()}>Try again</button></p>}
      {!loading && !error && cards.length === 0 && <p className="account-address-empty">No saved cards yet.</p>}
      {cards.map((card) => (
        <article className="account-address-card account-saved-card" key={card.id}>
          <div className="account-saved-card-details">
            <CreditCard size={22} aria-hidden="true" />
            <div>
              <strong>{cardLabel(card)} ···· {card.last4}</strong>
              {card.isDefault && <span>DEFAULT</span>}
              <p>Expires {String(card.expMonth).padStart(2, "0")}/{card.expYear}</p>
            </div>
          </div>
          <div className="account-address-actions">
            {!card.isDefault && <button type="button" disabled={busy !== ""} onClick={() => void handleDefault(card)}>{busy === card.id ? "Updating…" : "Set default"}</button>}
            <button type="button" disabled={busy !== ""} onClick={() => void handleRemove(card)}>{busy === card.id ? "Working…" : "Remove"}</button>
          </div>
        </article>
      ))}
      {notice && <p className="account-card-notice" role="status">{notice}</p>}
      {addingCard && clientSecret && stripePromise && (
        <div className="account-address-form">
          <h3>Add a card</h3>
          <Elements
            stripe={stripePromise}
            options={{
              clientSecret,
              appearance: {
                theme: "stripe",
                variables: { colorPrimary: "#0D9488", colorText: "#172B2A", borderRadius: "10px", fontFamily: "inherit" }
              }
            }}
          >
            <AddCardForm onSaved={handleSaved} onCancel={cancelAddCard} onError={setError} />
          </Elements>
        </div>
      )}
    </section>
  );
}

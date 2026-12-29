"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight } from "lucide-react";
import { useBodyScrollLock } from "@/utils/bodyScrollLock";
import styles from "./CartSwitchConfirmDialog.module.css";

type CartSwitchRequest = {
  currentRestaurantName: string;
  nextRestaurantName: string;
};

export function useCartSwitchConfirmation() {
  const [request, setRequest] = useState<CartSwitchRequest | null>(null);
  const resolveRequest = useRef<((confirmed: boolean) => void) | null>(null);

  const confirmSwitch = useCallback((currentRestaurantName: string, nextRestaurantName: string) => (
    new Promise<boolean>((resolve) => {
      resolveRequest.current = resolve;
      setRequest({ currentRestaurantName, nextRestaurantName });
    })
  ), []);

  const finish = useCallback((confirmed: boolean) => {
    resolveRequest.current?.(confirmed);
    resolveRequest.current = null;
    setRequest(null);
  }, []);

  useEffect(() => () => {
    resolveRequest.current?.(false);
  }, []);

  const confirm = useCallback(() => finish(true), [finish]);
  const cancel = useCallback(() => finish(false), [finish]);

  return {
    request,
    confirmSwitch,
    confirm,
    cancel
  };
}

export function CartSwitchConfirmDialog({
  request,
  onConfirm,
  onCancel
}: {
  request: CartSwitchRequest | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const topDialogRef = useRef<HTMLDialogElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);
  const titleId = useId();
  const descriptionId = useId();

  useBodyScrollLock(Boolean(request));

  useEffect(() => {
    const dialog = topDialogRef.current;
    const isOpen = Boolean(request);
    if (isOpen && dialog && !dialog.open) {
      dialog.showModal();
    }
    if (isOpen && !wasOpenRef.current) {
      cancelButtonRef.current?.focus();
    }
    wasOpenRef.current = isOpen;
    return () => {
      if (dialog?.open) {
        dialog.close();
      }
    };
  }, [request]);

  if (!request || typeof document === "undefined") return null;

  function handleKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      return;
    }

    if (event.key === "Tab" && event.shiftKey && document.activeElement === cancelButtonRef.current) {
      event.preventDefault();
      confirmButtonRef.current?.focus();
    } else if (event.key === "Tab" && !event.shiftKey && document.activeElement === confirmButtonRef.current) {
      event.preventDefault();
      cancelButtonRef.current?.focus();
    }
  }

  return createPortal(
    <dialog
      ref={topDialogRef}
      className={styles.overlay}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
      onKeyDown={handleKeyDown}
    >
      <section className={styles.dialog}>
        <div className={styles.icon}><ArrowLeftRight size={22} aria-hidden="true" /></div>
        <span className={styles.eyebrow}>CART UPDATE</span>
        <h2 id={titleId}>Switch restaurants?</h2>
        <p id={descriptionId}>
          Your cart has items from <strong>{request.currentRestaurantName}</strong>.
          Clear it and add items from <strong>{request.nextRestaurantName}</strong> instead?
        </p>
        <div className={styles.actions}>
          <button ref={cancelButtonRef} className={styles.cancelButton} type="button" onClick={onCancel}>
            Keep current cart
          </button>
          <button ref={confirmButtonRef} className={styles.confirmButton} type="button" onClick={onConfirm}>
            Clear cart &amp; add item
          </button>
        </div>
      </section>
    </dialog>,
    document.body
  );
}

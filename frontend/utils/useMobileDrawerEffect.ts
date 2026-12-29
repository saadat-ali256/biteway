"use client";

import { useEffect } from "react";
import { acquireBodyScrollLock } from "@/utils/bodyScrollLock";

/**
 * Locks document vertical scrolling on mobile when a slide-over drawer is open,
 * closes it on Escape or when the viewport widens past `desktopMinWidth`,
 * and restores the exact scroll position when closed.
 */
export function useMobileDrawerEffect(
  open: boolean,
  onClose: () => void,
  desktopMinWidth = 851
) {
  useEffect(() => {
    if (!open) return;

    const releaseScrollLock = acquireBodyScrollLock();
    document.documentElement.classList.add("mobile-menu-open");
    document.body.classList.add("mobile-menu-open");

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      document.documentElement.classList.remove("mobile-menu-open");
      document.body.classList.remove("mobile-menu-open");
      window.removeEventListener("keydown", closeOnEscape);
      releaseScrollLock();
    };
  }, [open, onClose]);

  useEffect(() => {
    const desktopViewport = window.matchMedia(`(min-width: ${desktopMinWidth}px)`);
    const closeOnDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) onClose();
    };
    desktopViewport.addEventListener("change", closeOnDesktop);
    return () => desktopViewport.removeEventListener("change", closeOnDesktop);
  }, [desktopMinWidth, onClose]);
}

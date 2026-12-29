"use client";

import { useEffect } from "react";

interface SavedScrollLockState {
  scrollX: number;
  scrollY: number;
  htmlOverflow: string;
  htmlOverscrollBehavior: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
  bodyOverflow: string;
  bodyOverscrollBehavior: string;
  bodyPaddingRight: string;
}

let lockCount = 0;
let savedState: SavedScrollLockState | null = null;
let viewportListenersAttached = false;

function updateVisualViewportVar() {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const height = window.visualViewport?.height ?? window.innerHeight;
  if (Number.isFinite(height) && height > 0) {
    document.documentElement.style.setProperty("--bw-modal-vvh", `${Math.round(height)}px`);
  }
}

function attachVisualViewportSync() {
  if (typeof window === "undefined" || viewportListenersAttached) return;
  updateVisualViewportVar();
  window.visualViewport?.addEventListener("resize", updateVisualViewportVar);
  window.visualViewport?.addEventListener("scroll", updateVisualViewportVar);
  window.addEventListener("resize", updateVisualViewportVar);
  viewportListenersAttached = true;
}

function detachVisualViewportSync() {
  if (typeof window === "undefined" || typeof document === "undefined" || !viewportListenersAttached) return;
  window.visualViewport?.removeEventListener("resize", updateVisualViewportVar);
  window.visualViewport?.removeEventListener("scroll", updateVisualViewportVar);
  window.removeEventListener("resize", updateVisualViewportVar);
  document.documentElement.style.removeProperty("--bw-modal-vvh");
  viewportListenersAttached = false;
}

/**
 * Acquires a reference-counted document scroll lock so nested modals/drawers
 * never unlock early or lose the user's original scroll position.
 */
export function acquireBodyScrollLock(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return () => undefined;
  }

  let released = false;

  if (lockCount === 0) {
    const html = document.documentElement;
    const body = document.body;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const scrollbarWidth = Math.max(0, window.innerWidth - html.clientWidth);
    const computedPaddingRight = parseFloat(window.getComputedStyle(body).paddingRight || "0") || 0;

    savedState = {
      scrollX,
      scrollY,
      htmlOverflow: html.style.overflow,
      htmlOverscrollBehavior: html.style.overscrollBehavior,
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyLeft: body.style.left,
      bodyRight: body.style.right,
      bodyWidth: body.style.width,
      bodyOverflow: body.style.overflow,
      bodyOverscrollBehavior: body.style.overscrollBehavior,
      bodyPaddingRight: body.style.paddingRight
    };

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    if (scrollbarWidth > 0) {
      body.style.paddingRight = `${computedPaddingRight + scrollbarWidth}px`;
    }
    attachVisualViewportSync();
  }

  lockCount += 1;

  return () => {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount > 0 || !savedState) return;

    const html = document.documentElement;
    const body = document.body;
    const restore = savedState;
    savedState = null;

    detachVisualViewportSync();

    html.style.overflow = restore.htmlOverflow;
    html.style.overscrollBehavior = restore.htmlOverscrollBehavior;
    body.style.position = restore.bodyPosition;
    body.style.top = restore.bodyTop;
    body.style.left = restore.bodyLeft;
    body.style.right = restore.bodyRight;
    body.style.width = restore.bodyWidth;
    body.style.overflow = restore.bodyOverflow;
    body.style.overscrollBehavior = restore.bodyOverscrollBehavior;
    body.style.paddingRight = restore.bodyPaddingRight;

    const prevScrollBehavior = html.style.scrollBehavior;
    html.style.scrollBehavior = "auto";
    window.scrollTo(restore.scrollX, restore.scrollY);
    html.style.scrollBehavior = prevScrollBehavior;
  };
}

/**
 * React hook that locks background page scrolling while `locked` is true.
 */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    return acquireBodyScrollLock();
  }, [locked]);
}

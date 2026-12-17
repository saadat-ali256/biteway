"use client";

import { useEffect, useRef, useState } from "react";

export function AnimatedCounter({
  value,
  format = "integer"
}: {
  value: number | null | undefined;
  format?: "integer" | "currency";
}) {
  const safeTarget = typeof value === "number" && Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = useState<number>(safeTarget);
  const prevTargetRef = useRef<number>(safeTarget);

  useEffect(() => {
    const start = prevTargetRef.current;
    prevTargetRef.current = safeTarget;
    if (start === safeTarget) {
      setDisplayValue(safeTarget);
      return;
    }
    if (
      typeof window === "undefined" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setDisplayValue(safeTarget);
      return;
    }

    let rafId = 0;
    const duration = 420;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(Math.round(start + (safeTarget - start) * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [safeTarget]);

  if (format === "currency") {
    return (
      <>
        {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
          displayValue / 100
        )}
      </>
    );
  }

  return <>{displayValue.toLocaleString()}</>;
}

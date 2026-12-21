"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

export function ScrollReveal({
  children,
  className = "",
  delayMs = 0
}: {
  children: ReactNode;
  className?: string;
  delayMs?: 0 | 60;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const delayClass = delayMs ? " bw-reveal--delay-60" : "";

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.top <= window.innerHeight + 80) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting || entry.boundingClientRect.top <= window.innerHeight + 80)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.01, rootMargin: "120px 0px 120px 0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`bw-reveal${visible ? " is-visible" : ""}${delayClass}${className ? ` ${className}` : ""}`}
    >
      {children}
    </div>
  );
}

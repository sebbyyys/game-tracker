import { createElement, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/**
 * Fades its block up once, the first time it scrolls into view (IntersectionObserver, no library).
 * Sets `data-in` and never removes it, so scrolling back does not replay it. Without IntersectionObserver the block is simply shown.
 * Motion is opacity and translate only, with the foundation's duration and distance tokens (which collapse under reduced motion).
 */
export function Reveal({ as = "div", className = "", style, children, ...rest }: { as?: "div" | "section" | "ol"; className?: string; style?: CSSProperties; children: ReactNode; "aria-label"?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (shown || !el) return;
    // Already on screen at mount: reveal at once.
    const r = el.getBoundingClientRect();
    if (r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth) {
      setShown(true);
      return;
    }
    let timer: number | undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          clearTimeout(timer);
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -12% 0px", threshold: 0.05 },
    );
    io.observe(el);
    // Fallback: if the block never scrolls into view (e.g. a full-page screenshot), show it anyway.
    timer = window.setTimeout(() => {
      io.disconnect();
      setShown(true);
    }, 1200);
    return () => {
      clearTimeout(timer);
      io.disconnect();
    };
  }, [shown]);
  return createElement(as, { ref, className: `wr-rv ${className}`, style, "data-in": shown ? "" : undefined, ...rest }, children);
}

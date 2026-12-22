import { useEffect, useRef, useState } from "react";

// One observer for every spine and cartridge: a cover is only read for its colour once it comes near the screen.
const seeing = new WeakMap<Element, () => void>();
let observer: IntersectionObserver | undefined;

export function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          seeing.get(e.target)?.();
          observer?.unobserve(e.target);
        }
      },
      { rootMargin: "300px" },
    );
    seeing.set(el, () => setSeen(true));
    observer.observe(el);
    return () => observer?.unobserve(el);
  }, []);
  return [ref, seen] as const;
}

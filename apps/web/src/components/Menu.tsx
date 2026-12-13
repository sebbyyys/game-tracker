import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Small popover menu anchored to a trigger (priority picker, column filters, bulk actions).
 * Closes on outside click, Esc, scroll; arrow keys move between `.opt` buttons.
 */
export function Menu({
  anchor,
  open,
  onClose,
  children,
  label,
  align = "start",
}: {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  label: string;
  align?: "start" | "end";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const w = ref.current?.offsetWidth ?? 220;
    const h = ref.current?.offsetHeight ?? 200;
    let left = align === "end" ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = r.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
    setPos({ top, left });
  }, [open, anchor, align]);

  useEffect(() => {
    if (!open) return;
    const first = ref.current?.querySelector<HTMLElement>(".opt, input, button");
    first?.focus();
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        anchor?.focus();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const opts = [...(ref.current?.querySelectorAll<HTMLElement>(".opt") ?? [])];
        const i = opts.indexOf(document.activeElement as HTMLElement);
        const next = opts[(i + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length];
        if (next) {
          e.preventDefault();
          next.focus();
        }
      }
    };
    const onScroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, anchor, onClose]);

  if (!open) return null;
  return createPortal(
    <div ref={ref} className="menu" role="menu" aria-label={label} style={pos ?? { top: -9999, left: -9999 }}>
      {children}
    </div>,
    document.body,
  );
}

/** A menu option button. */
export function MenuOpt({ onSelect, children, checked }: { onSelect: () => void; children: ReactNode; checked?: boolean }) {
  return (
    <button type="button" className="opt" role={checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={checked} onClick={onSelect}>
      {children}
    </button>
  );
}

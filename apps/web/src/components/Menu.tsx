import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Small popover menu anchored to a trigger (priority picker, column filters, bulk actions).
 * Closes on outside click, Esc, scroll; arrow keys move between `.opt` buttons.
 * It is a top-layer [popover], so it also works inside a modal dialog. It fades and scales in from the anchor
 * (transform-origin follows the side it opens on) and leaves in 100ms; mount one on demand, not one per row.
 */
export function Menu({
  anchor,
  open,
  onClose,
  children,
  label,
  align = "start",
  role = "menu",
}: {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  label: string;
  align?: "start" | "end";
  /** "dialog" for a panel of controls rather than a list of choices. */
  role?: "menu" | "dialog";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; ox: number; oy: string } | null>(null);
  // Keep rendering for the exit transition after `open` goes false.
  const [present, setPresent] = useState(open);
  if (open && !present) setPresent(true);
  useEffect(() => {
    if (open) return;
    const t = setTimeout(() => setPresent(false), 110);
    return () => clearTimeout(t);
  }, [open]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && present && !el.matches(":popover-open")) {
      try {
        el.showPopover();
      } catch {
        /* popover unsupported: .menu is position: fixed anyway */
      }
    }
  });

  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const w = ref.current?.offsetWidth ?? 220;
    const h = ref.current?.offsetHeight ?? 200;
    let left = align === "end" ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = r.bottom + 4;
    let above = false;
    if (top + h > window.innerHeight - 8) {
      top = Math.max(8, r.top - h - 4);
      above = true;
    }
    // Grow from the anchor: x origin is the anchor's centre relative to the menu, y origin the edge that faces it.
    setPos({ top, left, ox: Math.max(0, Math.min(w, r.left + r.width / 2 - left)), oy: above ? "100%" : "0" });
  }, [open, anchor, align, present]);

  useEffect(() => {
    if (!open) return;
    const first = ref.current?.querySelector<HTMLElement>(".opt, input, button");
    first?.focus({ preventScroll: true });
    // A Select inside the menu puts its list outside it; presses and keys there are the Select's own.
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node) && !(e.target as Element).closest?.(".cbx-list")) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      const box = (e.target as Element).closest?.('[role="combobox"]');
      if (box && (e.key !== "Escape" || box.getAttribute("aria-expanded") === "true")) return;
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
    // Opening can scroll the page itself (focus, popover, a tap near the bottom on a phone), and so can a choice made
    // in the menu (a shorter list moves the page up); only a scroll that comes after that settles closes the menu.
    let quietUntil = performance.now() + 400;
    const onChoice = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) quietUntil = performance.now() + 800;
    };
    const onScroll = (e: Event) => {
      if (performance.now() < quietUntil) return;
      if (!ref.current?.contains(e.target as Node) && !(e.target as Element).closest?.(".cbx-list")) onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    document.addEventListener("click", onChoice, true);
    return () => {
      document.removeEventListener("click", onChoice, true);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, anchor, onClose]);

  if (!present) return null;
  return createPortal(
    <div
      ref={ref}
      className="menu"
      popover="manual"
      role={role}
      aria-label={label}
      data-state={open ? undefined : "closing"}
      style={pos ? ({ top: pos.top, left: pos.left, "--ox": `${pos.ox}px`, "--oy": pos.oy } as CSSProperties) : { top: -9999, left: -9999 }}
    >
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

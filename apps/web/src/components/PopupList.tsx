import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/**
 * The floating list under a Select or Combobox. It is a top-layer [popover] (so the drawer and dialogs do not clip it), renders into the
 * nearest <dialog> (a body portal is inert under a modal dialog), flips upward when there is no room below, follows the anchor on
 * scroll and resize, and closes on a press outside the anchor and the list. Rows reuse .menu / .opt.
 * `fit="match"` makes the list exactly as wide as the anchor; `fit="min"` lets long labels widen it (never narrower than the anchor).
 */
export function PopupList({
  anchor,
  listRef,
  id,
  label,
  className = "",
  fit = "match",
  onClose,
  layoutKey,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  listRef: RefObject<HTMLDivElement | null>;
  id: string;
  label: string;
  className?: string;
  fit?: "match" | "min";
  onClose: () => void;
  /** Change this when the rows change, so the list is measured and placed again. */
  layoutKey?: unknown;
  children: ReactNode;
}) {
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxH: number } | null>(null);
  const own = useRef<HTMLDivElement>(null);
  const list = listRef ?? own;

  const place = useCallback(() => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const want = Math.min(260, (list.current?.scrollHeight ?? 260) + 2);
    const up = below < Math.min(want, 160) && above > below;
    const maxH = Math.max(120, Math.min(260, up ? above : below));
    const h = Math.min(want, maxH);
    const w = fit === "min" ? Math.max(r.width, list.current?.offsetWidth ?? r.width) : r.width;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    setPos({ top: up ? r.top - h - 4 : r.bottom + 4, left, width: r.width, maxH });
  }, [anchor, list, fit]);

  useLayoutEffect(() => {
    const el = list.current;
    if (el && !el.matches(":popover-open")) {
      try {
        el.showPopover();
      } catch {
        /* popover unsupported: .menu is position: fixed anyway */
      }
    }
    place();
  }, [layoutKey, place, list]);

  useEffect(() => {
    const onDown = (e: globalThis.MouseEvent) => {
      const t = e.target as Node;
      if (!anchor.current?.contains(t) && !list.current?.contains(t)) onClose();
    };
    const onMove = (e: Event) => {
      if (e.type === "scroll" && list.current?.contains(e.target as Node)) return;
      place();
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [anchor, list, onClose, place]);

  const style: CSSProperties = pos
    ? { top: pos.top, left: pos.left, maxHeight: pos.maxH, ...(fit === "min" ? { minWidth: pos.width } : { width: pos.width }) }
    : { top: -9999, left: -9999 };

  return createPortal(
    <div
      ref={list}
      id={id}
      className={`menu cbx-list ${className}`.trim()}
      popover="manual"
      role="listbox"
      aria-label={label}
      onMouseDown={(e: MouseEvent) => e.preventDefault()}
      // A click on a row must not reach handlers of the page area the anchor sits in (React events bubble through portals).
      onClick={(e: MouseEvent) => e.stopPropagation()}
      style={style}
    >
      {children}
    </div>,
    // A modal <dialog> makes everything outside it inert (even top-layer popovers), so render inside the nearest dialog.
    (anchor.current?.closest("dialog") as HTMLElement | null) ?? document.body,
  );
}

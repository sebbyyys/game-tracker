import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

export type ReorderBy = "key" | "drag";

/**
 * Reordering by a grip: drag it, or press the arrow keys, Home and End on it. `wrap` holds the items (its direct children
 * matching `items`), `ids` is what is shown, in order, and `onMove` asks for `id` to be put at position `to`. The grip that
 * was used carries data-grip="<id>": moving an element drops focus, so it is put back there.
 */
export function useDragReorder<W extends HTMLElement>({ items, ids, onMove, rootClass }: { items: string; ids: readonly number[]; onMove?: (id: number, to: number, by: ReorderBy) => void; /** Put on <html> while dragging (cursor). */ rootClass: string }) {
  const wrap = useRef<W>(null);
  const focusAfter = useRef<number | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const [drag, setDrag] = useState<{ id: number; over: number } | null>(null);
  const order = ids.join(",");

  useLayoutEffect(() => {
    const id = focusAfter.current;
    if (id == null) return;
    focusAfter.current = null;
    wrap.current?.querySelector<HTMLElement>(`[data-grip="${id}"]`)?.focus();
  }, [order]);

  const indexAt = useCallback(
    (x: number, y: number, fallback: number) => {
      const els = [...(wrap.current?.querySelectorAll<HTMLElement>(`:scope > ${items}`) ?? [])];
      // The empty rest of a wrapped grid's last row means the end.
      const last = els.at(-1)?.getBoundingClientRect();
      if (last && x > last.right && y >= last.top) return els.length - 1;
      let best = fallback;
      let bestD = Infinity;
      els.forEach((el, i) => {
        const r = el.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
          best = i;
          bestD = -1;
        } else if (bestD >= 0) {
          const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
          if (d < bestD) (bestD = d, (best = i));
        }
      });
      return best;
    },
    [items],
  );

  const startDrag = (e: ReactPointerEvent<HTMLElement>, id: number) => {
    const from = ids.indexOf(id);
    if (!onMove || from < 0 || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    pointer.current = { x: e.clientX, y: e.clientY };
    let over = from;
    setDrag({ id, over });
    let raf = 0;
    const tick = () => {
      const y = pointer.current.y;
      const edge = 70;
      if (y < edge) window.scrollBy(0, -Math.ceil((edge - y) / 5));
      else if (y > window.innerHeight - edge) window.scrollBy(0, Math.ceil((y - (window.innerHeight - edge)) / 5));
      const next = indexAt(pointer.current.x, pointer.current.y, over);
      if (next !== over) {
        over = next;
        setDrag({ id, over });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const move = (ev: PointerEvent) => {
      pointer.current = { x: ev.clientX, y: ev.clientY };
    };
    const end = (commit: boolean) => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      document.documentElement.classList.remove(rootClass);
      setDrag(null);
      if (commit && over !== from) {
        focusAfter.current = id;
        onMove(id, over, "drag");
      }
    };
    // Where it was let go counts, even if no frame has been drawn since the last move.
    const up = (ev: PointerEvent) => {
      over = indexAt(ev.clientX, ev.clientY, over);
      end(true);
    };
    const cancel = () => end(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") end(false);
    };
    document.documentElement.classList.add(rootClass);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
  };

  const gripKey = (e: ReactKeyboardEvent<HTMLElement>, id: number) => {
    const i = ids.indexOf(id);
    if (!onMove || i < 0) return;
    const to = e.key === "ArrowUp" || e.key === "ArrowLeft" ? i - 1 : e.key === "ArrowDown" || e.key === "ArrowRight" ? i + 1 : e.key === "Home" ? 0 : e.key === "End" ? ids.length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    if (to < 0 || to >= ids.length || to === i) return;
    focusAfter.current = id;
    onMove(id, to, "key");
  };

  /** The class that draws the line where the dragged item will land. */
  const dropClass = (id: number) => {
    const i = ids.indexOf(id);
    if (!drag || drag.over !== i || drag.id === id) return "";
    return drag.over > ids.indexOf(drag.id) ? " drop-after" : " drop-before";
  };

  return { wrap, drag, startDrag, gripKey, dropClass };
}

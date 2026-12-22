import type { LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { ACTION_W, dragAxis, nearEdge, speedOf, swipeOffset, swipeRest, type Sample, type SwipeSide } from "../../lib/gestures.ts";
import { Icon } from "../ui.tsx";
import "../../styles/swipe.css";

export interface SwipeAction {
  /** The short words on the uncovered button. */
  label: string;
  /** Its full accessible name, with the game. */
  name: string;
  icon: LucideIcon;
  run: () => void;
}
/** "start" shows when the row is swiped right, "end" when it is swiped left. */
export type SwipeActions = Partial<Record<SwipeSide, SwipeAction>>;

/**
 * Swipe a phone list row sideways to uncover an action. Put `ref`, `handlers` and the class `cr-swipe` on the row and render
 * `buttons` inside it. Only a clearly sideways drag that starts away from the screen edges counts, so scrolling and the Back
 * gesture are left alone. The same actions are always in the row's menu or the game panel too.
 */
export function useSwipe<E extends HTMLElement>(actions: SwipeActions | null) {
  const ref = useRef<E>(null);
  const [side, setSide] = useState<SwipeSide | null>(null);
  const [open, setOpen] = useState(false);
  const drag = useRef<{ x: number; y: number; base: number; axis: "x" | "y" | null; samples: Sample[] } | null>(null);
  const offset = useRef(0);
  const dragged = useRef(false);

  const place = useCallback((px: number, moving: boolean) => {
    offset.current = px;
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--sx", `${px}px`);
    el.dataset.swipe = moving ? "drag" : px ? "open" : "shut";
    if (px) setSide(px > 0 ? "start" : "end");
  }, []);
  const shut = useCallback(() => {
    place(0, false);
    setOpen(false);
  }, [place]);

  // An open row shuts on a touch anywhere else, or when the page scrolls.
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) shut();
    };
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", shut, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", shut, true);
    };
  }, [open, shut]);
  const enabled = !!actions;
  useEffect(() => {
    if (!enabled && offset.current) shut();
  }, [enabled, shut]);

  const finish = (e: PointerEvent, cancelled: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (d?.axis !== "x") return;
    dragged.current = true;
    const rest = cancelled ? null : swipeRest(offset.current, speedOf(d.samples, e.timeStamp));
    place(rest === "start" ? ACTION_W : rest === "end" ? -ACTION_W : 0, false);
    setOpen(!!rest);
  };

  const handlers = actions
    ? {
        onPointerDown: (e: PointerEvent) => {
          dragged.current = false;
          if (e.pointerType === "mouse" || !e.isPrimary || nearEdge(e.clientX, window.innerWidth)) return;
          if ((e.target as Element).closest(".cr-act, input, label, select")) return;
          drag.current = { x: e.clientX, y: e.clientY, base: offset.current, axis: null, samples: [] };
        },
        onPointerMove: (e: PointerEvent) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          if (!d.axis) {
            d.axis = dragAxis(dx, e.clientY - d.y);
            if (d.axis !== "x") return;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          if (d.axis !== "x") return;
          d.samples.push([e.timeStamp, e.clientX]);
          place(swipeOffset(d.base + dx, { start: !!actions.start, end: !!actions.end }), true);
        },
        onPointerUp: (e: PointerEvent) => finish(e, false),
        onPointerCancel: (e: PointerEvent) => finish(e, true),
        // The click that ends a drag, or a tap on an open row, must not open the game.
        onClickCapture: (e: MouseEvent) => {
          if ((e.target as Element).closest(".cr-act") || !(dragged.current || offset.current)) return;
          e.preventDefault();
          e.stopPropagation();
          if (!dragged.current) shut();
          dragged.current = false;
        },
      }
    : {};

  const action = side ? actions?.[side] : undefined;
  const buttons = action ? (
    <button
      type="button"
      className={`cr-act ${side}`}
      aria-label={action.name}
      onClick={(e) => {
        e.stopPropagation();
        shut();
        action.run();
      }}
    >
      <Icon icon={action.icon} />
      {action.label}
    </button>
  ) : null;

  return { ref, handlers, buttons };
}

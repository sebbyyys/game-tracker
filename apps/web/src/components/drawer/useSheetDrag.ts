import { useEffect, useRef, useState, type RefObject } from "react";
import { HALF, nearEdge, settleSheet, speedOf, type Detent, type Sample } from "../../lib/gestures.ts";

/** How far down the handle has to be dragged to close a sheet that has one height only. */
const CLOSE_PX = 96;

/**
 * Phone bottom sheet: pull it down to close it. With `detents` it also rests at half height, and the whole header (handle,
 * cover, title) can be dragged, not only the handle. Touch events rather than pointer events, because a drag that starts on the
 * header has to stop the browser from scrolling the content; a mouse on a narrow window drags the same places.
 */
export function useSheetDrag(ref: RefObject<HTMLElement | null>, { phone, detents, onClose }: { phone: boolean; detents: boolean; onClose: () => void }) {
  const [detent, setDetent] = useState<Detent>("full");
  const latest = useRef({ detent, onClose });
  latest.current = { detent, onClose };

  useEffect(() => {
    const el = ref.current;
    if (!el || !phone) return;
    let drag: { x: number; y: number; grab: boolean; claimed: boolean; full: number; half: number; start: number; visible: number; samples: Sample[] } | null = null;

    const begin = (target: EventTarget | null, x: number, y: number) => {
      drag = null;
      const t = target as Element | null;
      if (!t?.closest || nearEdge(x, window.innerWidth)) return;
      const grab = !!t.closest(".dw-grab");
      if (!grab && !(detents && t.closest(".dw-hero, .dw-roof") && !t.closest("button, a, input, select, textarea"))) return;
      drag = { x, y, grab, claimed: false, full: 0, half: 0, start: 0, visible: 0, samples: [] };
    };

    /** Takes the gesture for the sheet: measures both heights and stops the CSS transition while the finger moves it. */
    const claim = (d: NonNullable<typeof drag>) => {
      el.style.transition = "none";
      const now = latest.current.detent;
      d.start = el.offsetHeight;
      el.dataset.detent = "full";
      d.full = el.offsetHeight;
      el.dataset.detent = now;
      d.half = Math.round(window.innerHeight * HALF);
      d.visible = d.start;
      d.claimed = true;
    };

    const move = (x: number, y: number, e: Event) => {
      const d = drag;
      if (!d) return;
      const [dx, dy] = [x - d.x, y - d.y];
      if (!d.claimed) {
        if (!dx && !dy) return;
        // Decided on the first movement, before the browser starts scrolling. At full height the header only takes a pull
        // downwards from the top of the content; everything else scrolls it.
        const scrolled = (el.querySelector(".dw-scroll")?.scrollTop ?? 0) > 0;
        const resting = latest.current.detent;
        if (Math.abs(dx) > Math.abs(dy) || (!d.grab && resting === "full" && (dy < 0 || scrolled))) return void (drag = null);
        claim(d);
      }
      if (e.cancelable) e.preventDefault();
      d.samples.push([e.timeStamp, y]);
      d.visible = Math.min(d.full, d.start - dy);
      // Down to half the sheet gets shorter; below that it slides away as it is.
      const floor = detents ? d.half : d.start;
      el.style.height = detents ? `${Math.max(d.visible, floor)}px` : "";
      el.style.translate = `0 ${Math.max(0, floor - d.visible)}px`;
    };

    const end = (e: Event) => {
      const d = drag;
      drag = null;
      if (!d?.claimed) return;
      const from = latest.current.detent;
      const to = detents
        ? settleSheet(from, d.visible, e.type.endsWith("cancel") ? 0 : speedOf(d.samples, e.timeStamp), d.full, d.half)
        : d.start - d.visible > CLOSE_PX
          ? "close"
          : "full";
      if (to === "close") return latest.current.onClose(); // the exit plays from where the finger left it
      el.dataset.detent = to;
      el.style.transition = "";
      el.style.height = "";
      el.style.translate = "";
      setDetent(to);
    };

    const touchStart = (e: TouchEvent) => (e.touches.length === 1 ? begin(e.target, e.touches[0]!.clientX, e.touches[0]!.clientY) : undefined);
    const touchMove = (e: TouchEvent) => move(e.touches[0]!.clientX, e.touches[0]!.clientY, e);
    const mouseMove = (e: PointerEvent) => move(e.clientX, e.clientY, e);
    const mouseUp = (e: PointerEvent) => {
      window.removeEventListener("pointermove", mouseMove);
      window.removeEventListener("pointerup", mouseUp);
      end(e);
    };
    const mouseDown = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      begin(e.target, e.clientX, e.clientY);
      if (!drag) return;
      e.preventDefault(); // no text selection while dragging
      window.addEventListener("pointermove", mouseMove);
      window.addEventListener("pointerup", mouseUp);
    };
    el.addEventListener("touchstart", touchStart, { passive: true });
    el.addEventListener("touchmove", touchMove, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    el.addEventListener("pointerdown", mouseDown);
    return () => {
      el.removeEventListener("touchstart", touchStart);
      el.removeEventListener("touchmove", touchMove);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
      el.removeEventListener("pointerdown", mouseDown);
      window.removeEventListener("pointermove", mouseMove);
      window.removeEventListener("pointerup", mouseUp);
    };
  }, [ref, phone, detents]);

  /** The half height is too short to type in, so a field that takes focus gets the whole height. */
  const onFocus = (e: { target: Element }) => {
    if (detents && e.target.matches("input:not([type=checkbox]):not([type=radio]), textarea, select")) setDetent("full");
  };

  return { detent: detents && phone ? detent : undefined, onFocus };
}

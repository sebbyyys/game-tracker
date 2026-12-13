import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./charts.css";

interface TipState {
  content: ReactNode;
  x: number;
  y: number;
}

/** Handlers to spread on any hover/focus target (HTML or SVG element). */
export interface TipHandlers {
  onMouseEnter: (e: MouseEvent<Element>) => void;
  onMouseMove: (e: MouseEvent<Element>) => void;
  onMouseLeave: () => void;
  onFocus: (e: FocusEvent<Element>) => void;
  onBlur: () => void;
}

/**
 * Hover and focus tooltip. `const { tip, bind } = useTooltip()`; render `{tip}` once and
 * spread `{...bind(<>content</>)}` on each target (which should also be focusable).
 * Esc dismisses it.
 */
export function useTooltip() {
  const [state, setState] = useState<TipState | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const bind = useCallback(
    (content: ReactNode): TipHandlers => ({
      onMouseEnter: (e) => setState({ content, x: e.clientX, y: e.clientY }),
      onMouseMove: (e) => setState({ content, x: e.clientX, y: e.clientY }),
      onMouseLeave: () => setState(null),
      onFocus: (e) => {
        const r = (e.target as Element).getBoundingClientRect();
        setState({ content, x: r.left + r.width / 2, y: r.top });
      },
      onBlur: () => setState(null),
    }),
    [],
  );

  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setState(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [state]);

  useLayoutEffect(() => {
    if (!state || !ref.current) return setPos(null);
    const { offsetWidth: w, offsetHeight: h } = ref.current;
    let top = state.y - h - 12;
    if (top < 6) top = state.y + 18;
    const left = Math.max(6, Math.min(state.x - w / 2, window.innerWidth - w - 6));
    setPos({ left, top });
  }, [state]);

  const tip = state
    ? createPortal(
        <div ref={ref} className="ctip" role="tooltip" style={pos ?? { left: -9999, top: -9999 }}>
          {state.content}
        </div>,
        document.body,
      )
    : null;

  return { tip, bind };
}

import { useCallback, useState, type KeyboardEvent } from "react";

/**
 * Keyboard navigation for data tables: ↑/↓ or j/k move, Space/x toggles selection,
 * Enter opens the row, Escape clears. Returns the active index and a keydown handler for the table container.
 */
export function useRowKeys(opts: { count: number; onOpen?: (i: number) => void; onToggle?: (i: number) => void; onEscape?: () => void }) {
  const [active, setActive] = useState(-1);
  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, select, textarea, [contenteditable=true], button")) return;
      const move = (d: number) => {
        e.preventDefault();
        setActive((i) => Math.max(0, Math.min(opts.count - 1, (i < 0 ? -1 : i) + d)));
      };
      switch (e.key) {
        case "ArrowDown":
        case "j":
          return move(1);
        case "ArrowUp":
        case "k":
          return move(-1);
        case "Home":
          e.preventDefault();
          return setActive(0);
        case "End":
          e.preventDefault();
          return setActive(opts.count - 1);
        case " ":
        case "x":
          if (active >= 0) {
            e.preventDefault();
            opts.onToggle?.(active);
          }
          return;
        case "Enter":
          if (active >= 0) opts.onOpen?.(active);
          return;
        case "Escape":
          setActive(-1);
          opts.onEscape?.();
          return;
      }
    },
    [active, opts],
  );
  return { active, setActive, onKeyDown };
}

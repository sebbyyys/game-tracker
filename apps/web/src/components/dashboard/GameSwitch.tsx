import { useEffect, useRef, useState, type ReactNode } from "react";
import { readHint } from "../playing/order.ts";
import type { PlayingItem } from "../playing/parts.tsx";
import { useGameSwitch } from "./useGameSwitch.ts";
import "../../styles/leftoff.css";

/** What a look needs to draw its own switcher buttons; the number keys stay here. */
export interface SwitchView {
  hero: PlayingItem | undefined;
  choices: PlayingItem[];
  choose: (gameId: number) => void;
}

/**
 * "Which game": up to five games on the go. Click one, or press its number, to make it the dashboard's game.
 * Shown by looks with `switcher` (lib/looks.ts). The number keys live here, so they only work while it is on screen,
 * and they follow the GlobalShortcuts rules (not while typing, in a dialog, or with Ctrl/Alt/⌘ held).
 */
export function GameSwitch({ today, draw }: { today: string; draw?: (view: SwitchView) => ReactNode }) {
  const { loading, hero, choices, choose } = useGameSwitch(today);
  const [said, setSaid] = useState("");
  const live = useRef(choices);
  live.current = choices.length > 1 ? choices : [];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], dialog[open]") || document.querySelector("dialog[open]")) return;
      const pick = live.current[Number(e.key) - 1];
      if (!pick) return;
      e.preventDefault();
      choose(pick.row.gameId);
      setSaid(`Showing ${pick.row.title}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [choose]);

  if (loading) return readHint().playing > 1 ? <div className="gsw gsw-wait" aria-hidden="true" /> : null;
  if (choices.length < 2) return null;
  if (draw) return <>{draw({ hero, choices, choose })}<span className="vh" role="status">{said}</span></>;
  return (
    <div className="gsw" role="group" aria-label="Choose the game on the dashboard">
      {choices.map((c, n) => (
        <button key={c.row.gameId} type="button" className="gsw-b" data-game-id={c.row.gameId} title={c.row.title} aria-pressed={c.row.gameId === hero?.row.gameId} aria-keyshortcuts={String(n + 1)} onClick={() => choose(c.row.gameId)}>
          <kbd aria-hidden="true">{n + 1}</kbd>
          <span>{c.row.title}</span>
        </button>
      ))}
      <span className="vh" role="status">{said}</span>
    </div>
  );
}

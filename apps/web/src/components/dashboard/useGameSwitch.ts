import { useEffect, useMemo, useRef, useState } from "react";
import { setPinned, usePinned } from "../../lib/pin.ts";
import { usePlaying } from "../../lib/queries.ts";
import { pickHero, sortPlaying, withSteamPlayed } from "../playing/order.ts";
import { useShowProgress, type PlayingItem } from "../playing/parts.tsx";

export const SWITCH_MAX = 5;

/** Up to five games on the go, most recently played first (on hold last). The shown game is always one of them. */
export function switchChoices(rows: readonly PlayingItem[], hero: PlayingItem | undefined, today: string, progress: boolean): PlayingItem[] {
  const recent = sortPlaying(rows.map((i) => withSteamPlayed(i, today)), "recent", progress);
  // The order never follows the pin, so a game keeps its number when you switch to it.
  const top = [...recent.filter((i) => !i.row.onHold), ...recent.filter((i) => i.row.onHold)].slice(0, SWITCH_MAX);
  if (hero && !top.some((i) => i.row.gameId === hero.row.gameId)) top[top.length - 1] = hero;
  return top;
}

/** The dashboard's current game (the pinned one, else the last played) and the others it can switch to. Choosing pins. */
export function useGameSwitch(today: string) {
  const q = usePlaying();
  const pinned = usePinned();
  const progress = useShowProgress();
  const day = q.data?.today || today;
  const { hero, choices } = useMemo(() => {
    const rows = (q.data?.rows ?? []) as PlayingItem[];
    const hero = pickHero(rows, pinned, day, progress);
    return { hero, choices: switchChoices(rows, hero, day, progress) };
  }, [q.data, pinned, day, progress]);
  return { loading: !q.data, day, hero, choices, choose: setPinned };
}

/**
 * Keys 1 to 5 pick the game while the switcher that calls this is on screen. They follow the GlobalShortcuts rules (not
 * while typing, in a dialog, or with Ctrl/Alt/⌘ held). Returns the words to announce after a switch.
 */
export function useSwitchKeys(choices: readonly PlayingItem[], choose: (gameId: number) => void): string {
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
  return said;
}

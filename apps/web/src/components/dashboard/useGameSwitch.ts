import { useMemo } from "react";
import { setPinned, usePinned } from "../../lib/pin.ts";
import { usePlaying } from "../../lib/queries.ts";
import { pickHero, sortPlaying, withSteamPlayed } from "../playing/order.ts";
import type { PlayingItem } from "../playing/parts.tsx";

export const SWITCH_MAX = 5;

/** Up to five games on the go, most recently played first (on hold last). The shown game is always one of them. */
export function switchChoices(rows: readonly PlayingItem[], hero: PlayingItem | undefined, today: string): PlayingItem[] {
  const recent = sortPlaying(rows.map((i) => withSteamPlayed(i, today)), "recent");
  // The order never follows the pin, so a game keeps its number when you switch to it.
  const top = [...recent.filter((i) => !i.row.onHold), ...recent.filter((i) => i.row.onHold)].slice(0, SWITCH_MAX);
  if (hero && !top.some((i) => i.row.gameId === hero.row.gameId)) top[top.length - 1] = hero;
  return top;
}

/** The dashboard's current game (the pinned one, else the last played) and the others it can switch to. Choosing pins. */
export function useGameSwitch(today: string) {
  const q = usePlaying();
  const pinned = usePinned();
  const day = q.data?.today || today;
  const { hero, choices } = useMemo(() => {
    const rows = (q.data?.rows ?? []) as PlayingItem[];
    const hero = pickHero(rows, pinned, day);
    return { hero, choices: switchChoices(rows, hero, day) };
  }, [q.data, pinned, day]);
  return { loading: !q.data, day, hero, choices, choose: setPinned };
}

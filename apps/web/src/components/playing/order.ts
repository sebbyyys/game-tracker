import { useState } from "react";
import { daysBetween } from "@gt/core";
import type { PlayingItem } from "./parts.tsx";

/** One sort order for every Now playing list (the dashboard band and the page), kept for the session. */
export type PlaySort = "recent" | "left" | "progress" | "title";
export const SORTS: { value: PlaySort; label: string }[] = [
  { value: "recent", label: "Recently played" },
  { value: "left", label: "Least time left" },
  { value: "progress", label: "Most progress" },
  { value: "title", label: "Title" },
];

/** Orders that rank games against their length: offered only with "Progress towards game length" on. */
const NEEDS_PROGRESS: readonly PlaySort[] = ["left", "progress"];
export const sortOptions = (progress: boolean) => SORTS.filter((s) => progress || !NEEDS_PROGRESS.includes(s.value));
/** A saved "time left" order reads as "recently played" while progress is off; what is saved is left alone. */
export const usableSort = (sort: PlaySort, progress: boolean): PlaySort => (!progress && NEEDS_PROGRESS.includes(sort) ? "recent" : sort);

const KEY = "gt-play-sort";
const read = (): PlaySort => {
  try {
    const v = sessionStorage.getItem(KEY);
    return SORTS.some((s) => s.value === v) ? (v as PlaySort) : "recent";
  } catch {
    return "recent";
  }
};

export function usePlaySort(progress: boolean): [PlaySort, (s: PlaySort) => void] {
  const [sort, set] = useState<PlaySort>(read);
  return [
    usableSort(sort, progress),
    (s) => {
      set(s);
      try {
        sessionStorage.setItem(KEY, s);
      } catch {
        /* private mode */
      }
    },
  ];
}

const left = (a: PlayingItem) => a.row.hoursLeftMin ?? Number.POSITIVE_INFINITY;

/** `progress` (the setting): with it off, games last played on the same day fall back to title, not to what is closest to done. */
export function sortPlaying(rows: PlayingItem[], sort: PlaySort, progress: boolean): PlayingItem[] {
  const out = [...rows];
  const byTitle = (a: PlayingItem, b: PlayingItem) => a.row.title.localeCompare(b.row.title);
  out.sort((a, b) => {
    switch (sort) {
      case "title":
        return byTitle(a, b);
      case "progress":
        return (b.row.progress ?? -1) - (a.row.progress ?? -1) || left(a) - left(b) || byTitle(a, b);
      case "left":
        return left(a) - left(b) || byTitle(a, b);
      default: {
        // Most recently played first; never played last. A tie goes to the closest to done (progress on), else by title.
        const la = a.row.lastPlayedOn ?? "", lb = b.row.lastPlayedOn ?? "";
        return la === lb ? (progress ? left(a) - left(b) : 0) || byTitle(a, b) : la < lb ? 1 : -1;
      }
    }
  });
  return out;
}

/** Last seen list sizes, so a cold load can reserve the right height before the data arrives. */
const HINT = "gt-home-hint";
export interface HomeHint {
  playing: number;
  sessions: number;
}
export function readHint(): HomeHint {
  try {
    const h = JSON.parse(localStorage.getItem(HINT) ?? "{}") as Partial<HomeHint>;
    return { playing: Number.isInteger(h.playing) ? h.playing! : 3, sessions: Number.isInteger(h.sessions) ? h.sessions! : 0 };
  } catch {
    return { playing: 3, sessions: 0 };
  }
}
export function writeHint(patch: Partial<HomeHint>) {
  try {
    localStorage.setItem(HINT, JSON.stringify({ ...readHint(), ...patch }));
  } catch {
    /* ignore */
  }
}

/** The game's "keep going" pick: the most recently played one that isn't on hold, else the first active one. */
export function continuePick<T extends { row: { lastPlayedOn: string | null } }>(active: readonly T[]): T | undefined {
  return active.reduce<T | undefined>((best, i) => (!best || (i.row.lastPlayedOn ?? "") > (best.row.lastPlayedOn ?? "") ? i : best), undefined);
}

/** The game the top section starts on: the pinned one if it is among the items, else the most recently played. */
export function defaultPick<T extends { row: { lastPlayedOn: string | null; gameId: number } }>(active: readonly T[], pinnedId: number | null): T | undefined {
  return (pinnedId != null ? active.find((i) => i.row.gameId === pinnedId) : undefined) ?? continuePick(active);
}

/**
 * The game at the top of the List layout: the one brought up there, else the pinned one, else the most recently played
 * that isn't on hold, else whatever is first. Undefined only when the list is empty.
 */
export function pickTop<T extends { row: { gameId: number; lastPlayedOn: string | null; onHold: boolean } }>(items: readonly T[], brought: number | null, pinned: number | null): T | undefined {
  return (
    items.find((i) => i.row.gameId === brought) ??
    items.find((i) => i.row.gameId === pinned) ??
    continuePick(items.filter((i) => !i.row.onHold)) ??
    items[0]
  );
}

/**
 * The item with "last played" taken from the most recent of its logged sessions and Steam's last-played date
 * (when the game is Steam-linked), so a game played on Steam never reads as "never played".
 */
export function withSteamPlayed<T extends { game: { steamLastPlayedOn: string | null }; row: { lastPlayedOn: string | null; daysSincePlayed: number | null } }>(item: T, today: string): T {
  const steam = item.game.steamLastPlayedOn;
  if (!steam || !today || steam > today || (item.row.lastPlayedOn && item.row.lastPlayedOn >= steam)) return item;
  return { ...item, row: { ...item.row, lastPlayedOn: steam, daysSincePlayed: daysBetween(steam, today) } };
}

/** The most recently played game that isn't on hold, for the heading sentences; null when none has been played. */
export function lastPlayedGame(items: readonly PlayingItem[], today: string): { id: number; title: string } | null {
  const best = continuePick(items.map((i) => withSteamPlayed(i, today)).filter((i) => !i.row.onHold && i.row.lastPlayedOn));
  return best ? { id: best.row.gameId, title: best.row.title } : null;
}

/** The game the hero shows: the pinned one when it is still on the go, else the most recently played. */
export function pickHero(items: readonly PlayingItem[], pinned: number | null, today: string, progress: boolean): PlayingItem | undefined {
  const all = items.map((i) => withSteamPlayed(i, today));
  const pin = pinned != null ? all.find((i) => i.row.gameId === pinned) : undefined;
  return pin ?? sortPlaying(all.filter((i) => !i.row.onHold).length ? all.filter((i) => !i.row.onHold) : all, "recent", progress)[0];
}

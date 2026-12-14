import { useState } from "react";
import type { PlayingItem } from "./PlayRow.tsx";

/** One sort order for every Now playing list (the dashboard band and the page), kept for the session. */
export type PlaySort = "recent" | "left" | "progress" | "title";
export const SORTS: { value: PlaySort; label: string }[] = [
  { value: "recent", label: "Recently played" },
  { value: "left", label: "Least time left" },
  { value: "progress", label: "Most progress" },
  { value: "title", label: "Title" },
];

const KEY = "gt-play-sort";
const read = (): PlaySort => {
  try {
    const v = sessionStorage.getItem(KEY);
    return SORTS.some((s) => s.value === v) ? (v as PlaySort) : "recent";
  } catch {
    return "recent";
  }
};

export function usePlaySort(): [PlaySort, (s: PlaySort) => void] {
  const [sort, set] = useState<PlaySort>(read);
  return [
    sort,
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

export function sortPlaying(rows: PlayingItem[], sort: PlaySort): PlayingItem[] {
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
        // Most recently played first; never played last, closest to done first.
        const la = a.row.lastPlayedOn ?? "", lb = b.row.lastPlayedOn ?? "";
        return la === lb ? left(a) - left(b) || byTitle(a, b) : la < lb ? 1 : -1;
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

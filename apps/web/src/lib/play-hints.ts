/**
 * "You played X. Add it to Now playing?": play time seen for a game that isn't in Now playing. What the hints are, what
 * this device has closed, and whether the page already shows them (so the floating card stays away).
 */
import { daysBetween, formatDuration, SOURCE_LABEL, type PlaySource } from "@gt/core";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { shortDate } from "./dates.ts";
import { useSettings } from "./queries.ts";
import { useSuggestions, type Suggestion } from "./suggestions.ts";

export interface PlayHint {
  /** What "closed on this device" is remembered by. */
  key: string;
  title: string;
  minutes: number;
  days: { date: string; minutes: number }[];
  /** "Steam", or the tracker that saw it. */
  source: string;
  suggestion: Suggestion;
}

/** Every open hint, newest first. None while Steam play time is switched off. */
export function usePlayHints(): PlayHint[] {
  const mode = useSettings().data?.steam?.playtimeSync;
  const { data } = useSuggestions();
  return useMemo(() => {
    if (!mode || mode === "off") return [];
    return (data ?? [])
      .filter((s) => s.kind === "start_playing")
      .map((s) => ({
        key: `s${s.id}`,
        title: s.title,
        minutes: s.payload.playedMin ?? 0,
        days: s.payload.days ?? [],
        source: s.payload.label ?? SOURCE_LABEL[(s.payload.source ?? "steam") as PlaySource] ?? "a tracker",
        suggestion: s,
      }));
  }, [mode, data]);
}

/** "today", "since yesterday", "since Thursday" (within a week), else "since 11 Dec". */
export function sinceText(first: string, today: string): string {
  const ago = daysBetween(first, today);
  if (ago <= 0) return "today";
  if (ago === 1) return "since yesterday";
  if (ago < 7) return `since ${new Date(`${first}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })}`;
  return `since ${shortDate(first, today)}`;
}

/** "You played 3h 00m of Celeste on Steam since Thursday." `named` false leaves the game out (its own page). */
export const hintText = (h: PlayHint, today: string, named = true) =>
  `You played ${formatDuration(h.minutes)}${named ? ` of ${h.title}` : ""} on ${h.source}${h.days[0] ? ` ${sinceText(h.days[0].date, today)}` : ""}.`;

// ---------------------------------------------------------------------------------------------------------------
// Closed on this device, and hints the page shows itself

const CLOSED_KEY = "gt.playhint.closed";
/** A closed hint comes back once this many more minutes were played. */
export const REOPEN_MIN = 30;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  window.addEventListener("storage", l);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", l);
  };
};

const stored = () => {
  try {
    return localStorage.getItem(CLOSED_KEY) ?? "";
  } catch {
    return "";
  }
};

/** Minutes each hint had when it was closed here. Anything unreadable counts as nothing closed. */
export function parseClosed(raw: string): Record<string, number> {
  try {
    const v = JSON.parse(raw || "{}") as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === "number"));
  } catch {
    return {};
  }
}

export const isClosed = (closed: Record<string, number>, h: { key: string; minutes: number }) =>
  closed[h.key] !== undefined && h.minutes < closed[h.key]! + REOPEN_MIN;

/** Close these hints here. Only the hints still open are remembered, so the note stays small. */
export function closeHints(closing: PlayHint[], open: PlayHint[]) {
  const before = parseClosed(stored());
  const next = Object.fromEntries(open.filter((h) => before[h.key] !== undefined).map((h) => [h.key, before[h.key]!]));
  for (const h of closing) next[h.key] = h.minutes;
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
  } catch {
    /* private mode: it shows again after a reload */
  }
  emit();
}

export function useClosedHints() {
  const raw = useSyncExternalStore(subscribe, stored);
  return useMemo(() => parseClosed(raw), [raw]);
}

let onPage = 0;

/** A part of the page that lists the hints says so, and the floating card stays away while it is there. */
export function useShownOnPage(shown: boolean) {
  useEffect(() => {
    if (!shown) return;
    onPage++;
    emit();
    return () => {
      onPage--;
      emit();
    };
  }, [shown]);
}

export const useHintsOnPage = () => useSyncExternalStore(subscribe, () => onPage > 0);

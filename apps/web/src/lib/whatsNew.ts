/**
 * The "What's new" list (whats-new.md): reading it, searching it, and whether this device has seen the latest entry.
 * No React components and not the list itself, so it is small enough for the main bundle.
 */
import { useSyncExternalStore } from "react";

/** The round of the newest entry in whats-new.md. A round that adds an entry bumps this; whatsNew.test.ts checks they agree. */
export const LATEST_ROUND = 67;

/** The round, or rounds, an update came from. One round has `from` equal to `to`. */
export interface Rounds {
  from: number;
  to: number;
}
export interface Update {
  title: string;
  rounds: Rounds | null;
  changes: string[];
}
export interface Day {
  date: string;
  updates: Update[];
}

/** "(round 62)", "(rounds 36 to 38)" or "(rounds 14 and 15)" at the end of a heading. */
const ROUNDS = /\s*\(rounds? (\d+)(?: (?:to|and) (\d+))?\)$/;

/** `## date` starts a day, `###` an update, `- ` a change. Anything else (the title and the intro) is left out. */
export function parseWhatsNew(md: string): Day[] {
  const days: Day[] = [];
  let day: Day | undefined;
  let update: Update | undefined;
  for (const raw of md.split("\n")) {
    const line = raw.trimEnd();
    if (line.startsWith("## ")) {
      day = { date: line.slice(3).trim(), updates: [] };
      update = undefined;
      days.push(day);
    } else if (line.startsWith("### ") && day) {
      const heading = line.slice(4).trim();
      const m = ROUNDS.exec(heading);
      update = { title: m ? heading.slice(0, m.index) : heading, rounds: m ? { from: Number(m[1]), to: Number(m[2] ?? m[1]) } : null, changes: [] };
      day.updates.push(update);
    } else if (line.startsWith("- ") && update) {
      update.changes.push(line.slice(2).trim());
    }
  }
  return days;
}

export function roundsLabel({ from, to }: Rounds): string {
  if (from === to) return `Round ${from}`;
  return `Rounds ${from} ${to - from === 1 ? "and" : "to"} ${to}`;
}

export interface Part {
  kind: "text" | "bold" | "code";
  text: string;
}

/** A change split at its **bold** and `code`, to be drawn as elements. A mark without a partner stays as written. */
export function splitInline(text: string): Part[] {
  return text
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .filter(Boolean)
    .map((s): Part => {
      if (s.length > 4 && s.startsWith("**") && s.endsWith("**")) return { kind: "bold", text: s.slice(2, -2) };
      if (s.length > 2 && s.startsWith("`") && s.endsWith("`")) return { kind: "code", text: s.slice(1, -1) };
      return { kind: "text", text: s };
    });
}

/** Lower case, the marks taken out, and a phone's curly apostrophe the same as a straight one. */
const plain = (s: string) =>
  splitInline(s)
    .map((p) => p.text)
    .join("")
    .toLowerCase()
    .replace(/’/g, "'");

/** The changes that hold the text. An update whose title or round holds it keeps all of its changes. */
export function filterWhatsNew(days: Day[], query: string): Day[] {
  const needle = plain(query.trim());
  if (!needle) return days;
  const has = (s: string) => plain(s).includes(needle);
  return days
    .map((d) => ({
      ...d,
      updates: d.updates
        .map((u) => (has(u.title) || (u.rounds && has(roundsLabel(u.rounds))) ? u : { ...u, changes: u.changes.filter(has) }))
        .filter((u) => u.changes.length),
    }))
    .filter((d) => d.updates.length);
}

// --- unread ---------------------------------------------------------------------------------------------------

/** The last round seen on this device. */
export const SEEN_KEY = "gt.whatsnew.seen";

/** Null when nothing usable is stored, or storage can't be read. */
function seenRound(): number | null {
  try {
    const v = localStorage.getItem(SEEN_KEY);
    const n = Number(v);
    return v && Number.isInteger(n) ? n : null;
  } catch {
    return null;
  }
}

function store() {
  try {
    localStorage.setItem(SEEN_KEY, String(LATEST_ROUND));
  } catch {
    /* private mode or full: nothing to remember it in */
  }
}

/** A new device (nothing stored) has nothing unread. */
export function whatsNewUnread(): boolean {
  const seen = seenRound();
  return seen != null && seen < LATEST_ROUND;
}

const listeners = new Set<() => void>();

/** React subscribes after rendering, so this is where a new device notes the current round: only later ones will show. */
export function subscribeWhatsNew(listener: () => void): () => void {
  if (seenRound() == null) store();
  listeners.add(listener);
  // Another tab opened the page.
  const onStorage = (e: StorageEvent) => {
    if (e.key === SEEN_KEY || e.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function markWhatsNewSeen() {
  store();
  for (const l of listeners) l();
}

export const useWhatsNewUnread = (): boolean => useSyncExternalStore(subscribeWhatsNew, whatsNewUnread, () => false);

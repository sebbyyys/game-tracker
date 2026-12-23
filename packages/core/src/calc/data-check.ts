/**
 * "Check my data": things in the tracker that look missing or wrong. Pure: it only reads and reports.
 * A doubtful case is left out. An unreleased game has no length or year yet, an ongoing game never finishes (nor does one
 * Steam suggests is ongoing and you haven't answered), and a wishlist game needs no platform until you own it.
 * There is no check for play time outside a run: every session belongs to one.
 */
import type { ArtPrefs } from "../art.ts";
import { yearOf } from "../dates.ts";
import type { ArtKind, Completion, Game, GameStatus, Playthrough, TrackerData } from "../types.ts";
import { isOngoing, isWishlist } from "./backlog.ts";
import { buildRuns, type Run } from "./runs.ts";

/** A run's hours are suspicious above this many times its 100% length. */
export const HOURS_OVER_FULL = 3;

export const DATA_CHECKS = ["length", "duplicate", "order", "future", "hours", "nohours", "platform", "year"] as const;
export type DataCheckId = (typeof DATA_CHECKS)[number];

export interface DataCheckGame {
  id: number;
  title: string;
  status: GameStatus;
  artVersion: number;
  artKinds: ArtKind[];
  artPrefs?: ArtPrefs | null;
}

export type DataDateKind = "added" | "started" | "finished" | "ended" | "lastPlayed" | "session" | "unlocked";

export type DataIssue =
  | { kind: "order"; run: string; startedOn: string; endedOn: string }
  | { kind: "future"; what: DataDateKind; date: string }
  | { kind: "hours"; run: string; runMin: number; fullMin: number }
  | { kind: "nohours"; run: string; endedOn: string | null };

/** Where in the game's drawer the value can be put right. */
export type DataCheckSection = "game" | "play" | "completion" | "runs" | "achievements";

export interface DataFinding {
  check: DataCheckId;
  /** What "This is fine" stores: the check, the game(s) and a fingerprint of the values behind the finding. */
  key: string;
  game: DataCheckGame;
  /** The second game of a possible duplicate, and how alike the titles are. */
  other?: DataCheckGame;
  match?: "same" | "similar";
  /** What exactly is wrong. Empty for a missing value and for duplicates. */
  issues: DataIssue[];
  section: DataCheckSection;
}

export interface DataCheckResult {
  /** Games looked at. */
  checked: number;
  findings: DataFinding[];
  /** Findings you marked as fine that are still there. */
  hidden: DataFinding[];
}

export interface DataCheckInput {
  data: TrackerData;
  sessions: readonly { playthroughId: number; playedOn: string }[];
  /** Pairs from the duplicate finder. */
  duplicates: readonly { match: "same" | "similar"; a: number; b: number }[];
  today: string;
  /** Keys marked as fine. */
  hidden?: readonly string[];
}

/** FNV-1a of the values, so a finding marked as fine comes back when one of them changes. */
function fingerprint(values: unknown): string {
  let h = 0x811c9dc5;
  for (const ch of JSON.stringify(values)) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  return h.toString(36);
}

const slim = (g: Game): DataCheckGame => ({ id: g.id, title: g.title, status: g.status, artVersion: g.artVersion, artKinds: g.artKinds, artPrefs: g.artPrefs ?? null });

/** Not out yet: a later release day or year, or only Steam's vague release text ("Coming soon"). */
const unreleased = (g: Game, today: string) =>
  (g.releaseDate !== null && g.releaseDate > today) || g.releaseNote !== null || (g.releaseYear !== null && g.releaseYear > yearOf(today));

/** You marked it ongoing, or Steam suggests it and you haven't said no. */
const mayNeverEnd = (g: Game) => isOngoing(g) || (g.ongoingHint !== null && !g.ongoingReviewed);

function byKey<T>(items: readonly T[], key: (t: T) => number): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const t of items) {
    const list = out.get(key(t));
    if (list) list.push(t);
    else out.set(key(t), [t]);
  }
  return out;
}

/** The newest completion, the one the editor's Completion section edits. */
const newest = (list: readonly Completion[]): Completion | null =>
  list.reduce<Completion | null>((best, c) => (!best || c.completedOn > best.completedOn || (c.completedOn === best.completedOn && c.id > best.id) ? c : best), null);

type Found = { issue: DataIssue; section: DataCheckSection; values: unknown };

export function checkData({ data, sessions, duplicates, today, hidden = [] }: DataCheckInput): DataCheckResult {
  const out: DataFinding[] = [];
  const pts = byKey(data.playthroughs, (p) => p.gameId);
  const comps = byKey(data.completions, (c) => c.gameId);
  const achs = byKey(data.achievements, (a) => a.gameId);
  const played = byKey(sessions, (s) => s.playthroughId);
  const games = new Map(data.games.map((g) => [g.id, g]));

  const add = (check: DataCheckId, g: Game, values: unknown, section: DataCheckSection, issues: DataIssue[] = []) =>
    out.push({ check, key: `${check}:${g.id}:${fingerprint(values)}`, game: slim(g), issues, section });
  /** One finding per game and check, however many values are off; it opens where the first one is fixed. */
  const addAll = (check: DataCheckId, g: Game, found: Found[]) => {
    if (found.length) add(check, g, found.map((f) => f.values), found[0]!.section, found.map((f) => f.issue));
  };

  for (const g of data.games) {
    if (g.status === "backlog" && g.owned && !(g.hltbMainMin ?? 0) && !mayNeverEnd(g) && !unreleased(g, today)) add("length", g, [], "game");
    if (!g.platform?.trim() && !isWishlist(g)) add("platform", g, [], "game");
    if (g.releaseYear === null && !unreleased(g, today)) add("year", g, [], "game");

    const myPts = pts.get(g.id) ?? [];
    const myComps = comps.get(g.id) ?? [];
    const ptOf = new Map<number, Playthrough>(myPts.map((p) => [p.id, p]));
    const latest = newest(myComps);
    const runs: Run[] = myPts.length || myComps.length ? buildRuns(g, myPts, myComps) : [];
    const newestOfPt = new Map(myPts.map((p) => [p.id, newest(myComps.filter((c) => c.playthroughId === p.id))]));
    const runLabel = (c: Completion) => (runs.find((r) => r.completionId === c.id) ?? runs.find((r) => r.playthroughId !== null && r.playthroughId === c.playthroughId))?.label ?? "Run";
    const completionSection = (c: Completion): DataCheckSection => (c.id === latest?.id ? "completion" : "runs");
    const playSection = (p: Playthrough): DataCheckSection => (p.active && g.status === "playing" ? "play" : "runs");

    // A finish date before the start date.
    if (!isOngoing(g)) {
      const found: Found[] = [];
      const check = (run: string, startedOn: string | null, endedOn: string | null, section: DataCheckSection) => {
        if (startedOn && endedOn && endedOn < startedOn) found.push({ issue: { kind: "order", run, startedOn, endedOn }, section, values: [run, startedOn, endedOn] });
      };
      for (const c of myComps) {
        const pt = c.playthroughId === null ? undefined : ptOf.get(c.playthroughId);
        // Like the run list: a finished run without its own start date uses the playthrough's.
        const start = c.startedOn ?? (pt && !pt.active && newestOfPt.get(pt.id)?.id === c.id ? pt.startedOn : null);
        check(runLabel(c), start, c.completedOn, completionSection(c));
      }
      for (const p of myPts) {
        if (p.active || newestOfPt.get(p.id)) continue;
        check(runs.find((r) => r.playthroughId === p.id)?.label ?? "Run", p.startedOn, p.endedOn, "runs");
      }
      addAll("order", g, found);
    }

    // Dates in the future (release dates are meant to be).
    {
      const found: Found[] = [];
      const check = (what: DataDateKind, date: string | null, section: DataCheckSection) => {
        if (date && date > today) found.push({ issue: { kind: "future", what, date }, section, values: [what, date] });
      };
      check("added", g.addedOn, "game");
      for (const c of myComps) {
        check("started", c.startedOn, completionSection(c));
        check("finished", c.completedOn, completionSection(c));
      }
      for (const p of myPts) {
        const done = p.active ? null : newestOfPt.get(p.id);
        if (!done?.startedOn) check("started", p.startedOn, playSection(p));
        if (!done) check("ended", p.endedOn, "runs");
        const mine = played.get(p.id) ?? [];
        for (const s of mine) check("session", s.playedOn, playSection(p));
        // "Last played" follows the sessions, so a future session already says it.
        if (!mine.some((s) => s.playedOn > today)) check("lastPlayed", p.lastPlayedOn, playSection(p));
      }
      for (const a of achs.get(g.id) ?? []) check("unlocked", a.unlockedOn, "achievements");
      addAll("future", g, found);
    }

    // Hours far above the 100% length, and finished runs with no hours.
    if (!isOngoing(g)) {
      const over: Found[] = [];
      const none: Found[] = [];
      for (const r of runs) {
        const pt = r.playthroughId === null ? undefined : ptOf.get(r.playthroughId);
        const section: DataCheckSection = r.status === "playing" && g.status === "playing" ? "play" : r.completionId !== null && r.completionId === latest?.id ? "completion" : "runs";
        const full = pt?.hltb100Min ?? g.hltb100Min;
        if (!mayNeverEnd(g) && full && r.runMin !== null && r.runMin > HOURS_OVER_FULL * full) {
          // A run still being played grows every session: it only comes back after another whole length.
          const amount = r.status === "playing" ? Math.floor(r.runMin / full) : r.runMin;
          over.push({ issue: { kind: "hours", run: r.label, runMin: r.runMin, fullMin: full }, section, values: [r.key, amount, full] });
        }
        if ((r.status === "completed" || r.status === "mastered") && !r.runMin) none.push({ issue: { kind: "nohours", run: r.label, endedOn: r.endedOn }, section, values: [r.key] });
      }
      addAll("hours", g, over);
      addAll("nohours", g, none);
    }
  }

  for (const d of duplicates) {
    const a = games.get(d.a);
    const b = games.get(d.b);
    if (!a || !b) continue;
    out.push({
      check: "duplicate",
      key: `duplicate:${a.id}-${b.id}:${fingerprint([d.match, a.title, b.title])}`,
      game: slim(a),
      other: slim(b),
      match: d.match,
      issues: [],
      section: "game",
    });
  }

  out.sort((a, b) => DATA_CHECKS.indexOf(a.check) - DATA_CHECKS.indexOf(b.check) || a.game.title.localeCompare(b.game.title) || a.game.id - b.game.id);
  const fine = new Set(hidden);
  return { checked: data.games.length, findings: out.filter((f) => !fine.has(f.key)), hidden: out.filter((f) => fine.has(f.key)) };
}

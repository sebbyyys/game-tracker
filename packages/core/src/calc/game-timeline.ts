import type { Achievement, Completion, Game, Playthrough } from "../types.ts";
import type { TimelineEvent, TimelineNote, TimelineSession } from "./run-timeline.ts";
import { buildRuns, type Run } from "./runs.ts";

/** One thing that happened to a game on a day. `run` names the run, and is set only when the game has two or more. */
export type GameTimelineItem =
  | { kind: "completed"; run: string | null; score: number | null; mastered: boolean }
  | { kind: "story"; run: string | null; minutes: number | null }
  | { kind: "dropped" | "stopped"; run: string | null }
  | { kind: "shelved"; run: string | null; label: string }
  | { kind: "achievement"; names: string[] }
  | { kind: "note" | "area"; run: string | null; text: string }
  | { kind: "played"; minutes: number }
  | { kind: "resumed" | "started"; run: string | null }
  | { kind: "price"; priceMinor: number; fromMinor: number | null; store: string }
  | { kind: "released" | "added" };

export interface GameTimelineDay {
  date: string;
  items: GameTimelineItem[];
}

export interface GameTimeline {
  /** Newest first; only days with something on them. */
  days: GameTimelineDay[];
  /** Things that happened on an unknown day: they are counted, never given a made-up date. */
  undated: { achievements: number; endings: number };
}

export interface GameTimelinePrices {
  store: string;
  kind: "retail" | "keyshop";
  /** Oldest first; `at` is an ISO timestamp. */
  points: readonly { at: string; priceMinor: number }[];
}

export type GameTimelineFilter = "play" | "achievements" | "notes" | "prices";

/** The order within one day, what feels newest first. */
const RANK: Record<GameTimelineItem["kind"], number> = {
  completed: 0,
  story: 1,
  dropped: 2,
  stopped: 2,
  shelved: 2,
  achievement: 3,
  note: 4,
  area: 4,
  played: 5,
  resumed: 6,
  started: 7,
  price: 8,
  released: 9,
  added: 10,
};

/**
 * The lowest store price whenever it changed: each store's price holds until that store's next point (as in the price
 * graph), key shops are left out, and one day gives at most one entry.
 */
function priceChanges(series: readonly GameTimelinePrices[]): { date: string; item: GameTimelineItem }[] {
  const points = series
    .filter((s) => s.kind !== "keyshop")
    .flatMap((s) => s.points.map((p) => ({ store: s.store, at: p.at, priceMinor: p.priceMinor })))
    .sort((a, b) => a.at.localeCompare(b.at));
  const held = new Map<string, number>();
  const out: { date: string; item: GameTimelineItem }[] = [];
  let last: number | null = null;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    held.set(p.store, p.priceMinor);
    const date = p.at.slice(0, 10);
    if (points[i + 1]?.at.slice(0, 10) === date) continue;
    const [store, priceMinor] = [...held].reduce((best, next) => (next[1] < best[1] ? next : best));
    if (priceMinor !== last) out.push({ date, item: { kind: "price", priceMinor, fromMinor: last, store } });
    last = priceMinor;
  }
  return out;
}

/**
 * Everything dated that is known about one game, newest day first. Runs come from {@link buildRuns}; every completion is
 * listed once, and a recorded shelve that is also a run's end is listed once. Minutes are added up per day, and a day's
 * achievements are one entry.
 */
export function buildGameTimeline(input: {
  game: Pick<Game, "status" | "steamPlaytimeMin" | "addedOn" | "releaseDate">;
  playthroughs: readonly (Playthrough & { sessions: readonly TimelineSession[]; journal: readonly TimelineNote[] })[];
  completions: readonly Completion[];
  achievements: readonly Pick<Achievement, "name" | "status" | "unlockedOn">[];
  /** Recorded shelves and resumes, oldest first. */
  events?: readonly (TimelineEvent & { playthroughId: number })[];
  prices?: readonly GameTimelinePrices[];
  today: string;
}): GameTimeline {
  const { game, playthroughs, completions, today } = input;
  const events = input.events ?? [];
  const byDay = new Map<string, GameTimelineItem[]>();
  const add = (date: string, item: GameTimelineItem) => {
    const items = byDay.get(date);
    if (items) items.push(item);
    else byDay.set(date, [item]);
  };
  const undated = { achievements: 0, endings: 0 };

  const runs = buildRuns(game, playthroughs, completions);
  const runOfPt = new Map(runs.flatMap((r) => (r.playthroughId === null ? [] : [[r.playthroughId, r] as const])));
  const label = (r: Run | undefined) => (runs.length >= 2 && r ? r.label : null);

  if (game.addedOn) add(game.addedOn, { kind: "added" });
  if (game.releaseDate && game.releaseDate <= today) add(game.releaseDate, { kind: "released" });

  // A run that was carried on after finishing keeps its earlier completion, which is not on the run itself.
  const onRuns = new Set(runs.map((r) => r.completionId));
  for (const run of runs) {
    const earlier = completions.filter((c) => !onRuns.has(c.id) && c.playthroughId !== null && c.playthroughId === run.playthroughId);
    const started = [run.startedOn, ...earlier.map((c) => c.startedOn)].filter((d): d is string => !!d).sort()[0];
    if (started) add(started, { kind: "started", run: label(run) });
  }

  const finished = new Set<string>();
  for (const c of [...completions].sort((a, b) => b.id - a.id)) {
    if (!c.completedOn) {
      undated.endings++;
      continue;
    }
    const run = runs.find((r) => r.completionId === c.id) ?? (c.playthroughId === null ? undefined : runOfPt.get(c.playthroughId));
    const key = `${run?.key ?? c.id}|${c.completedOn}`;
    if (finished.has(key)) continue;
    finished.add(key);
    add(c.completedOn, { kind: "completed", run: label(run), score: c.score, mastered: !!c.hundredPercent });
  }

  // A run and its completion usually both know the story day: it is one thing, told once.
  const stories = new Set<string>();
  for (const x of [...completions, ...playthroughs]) {
    if (!x.storyOn) continue;
    const ptId = "completedOn" in x ? x.playthroughId : x.id;
    const run = ("completedOn" in x ? runs.find((r) => r.completionId === x.id) : undefined) ?? (ptId === null ? undefined : runOfPt.get(ptId));
    const key = `${run?.key ?? `c${x.id}`}|${x.storyOn}`;
    if (stories.has(key)) continue;
    stories.add(key);
    add(x.storyOn, { kind: "story", run: label(run), minutes: x.storyMin ?? null });
  }

  const told = new Set<(typeof events)[number]>();
  for (const run of runs) {
    if (run.status !== "dropped" && run.status !== "shelved" && run.status !== "stopped") continue;
    const last = events.filter((e) => e.playthroughId === run.playthroughId).at(-1);
    const recorded = last?.kind === "shelve" ? last : undefined;
    if (recorded) told.add(recorded);
    // Moving back to the backlog keeps no end date, so the recorded day is the true one. Otherwise the run's own date wins.
    const date = run.status === "stopped" ? (recorded?.date ?? run.endedOn) : (run.endedOn ?? recorded?.date);
    if (!date) undated.endings++;
    else if (run.status === "dropped") add(date, { kind: "dropped", run: label(run) });
    else if (run.status === "shelved") add(date, { kind: "shelved", run: label(run), label: "Shelved" });
    else if (recorded) add(date, { kind: "shelved", run: label(run), label: recorded.label ?? "Back to backlog" });
    else add(date, { kind: "stopped", run: label(run) });
  }
  const seen = new Set<string>();
  for (const e of events) {
    const run = runOfPt.get(e.playthroughId);
    const key = `${e.playthroughId}|${e.kind}|${e.date}`;
    if (!run || told.has(e) || seen.has(key)) continue;
    seen.add(key);
    if (e.kind === "shelve") add(e.date, { kind: "shelved", run: label(run), label: e.label ?? "Shelved" });
    else add(e.date, { kind: "resumed", run: label(run) });
  }

  const minutes = new Map<string, number>();
  for (const pt of playthroughs) {
    for (const s of pt.sessions) if (s.minutes > 0 && s.playedOn <= today) minutes.set(s.playedOn, (minutes.get(s.playedOn) ?? 0) + s.minutes);
    // Newest note first within a day (the journal is oldest first).
    for (const n of [...pt.journal].reverse()) add(n.notedOn, { kind: n.kind, run: label(runOfPt.get(pt.id)), text: n.text });
  }
  for (const [date, m] of minutes) add(date, { kind: "played", minutes: m });

  const unlocked = new Map<string, string[]>();
  for (const a of input.achievements) {
    if (a.status !== "Unlocked") continue;
    if (!a.unlockedOn) undated.achievements++;
    else unlocked.set(a.unlockedOn, [...(unlocked.get(a.unlockedOn) ?? []), a.name]);
  }
  for (const [date, names] of unlocked) add(date, { kind: "achievement", names });

  for (const p of priceChanges(input.prices ?? [])) add(p.date, p.item);

  const days = [...byDay]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, items]) => ({ date, items: items.sort((a, b) => RANK[a.kind] - RANK[b.kind]) }));
  return { days, undated };
}

/** The filter chip an entry belongs to. Added and released are only under "All". */
export function gameTimelineFilter(item: GameTimelineItem): GameTimelineFilter | null {
  if (item.kind === "achievement") return "achievements";
  if (item.kind === "note" || item.kind === "area") return "notes";
  if (item.kind === "price") return "prices";
  return item.kind === "added" || item.kind === "released" ? null : "play";
}

/** How many things each filter holds; every achievement counts, though a day's are one entry. */
export function gameTimelineCounts(days: readonly GameTimelineDay[]): Record<GameTimelineFilter | "all", number> {
  const counts = { all: 0, play: 0, achievements: 0, notes: 0, prices: 0 };
  for (const day of days)
    for (const item of day.items) {
      const n = item.kind === "achievement" ? item.names.length : 1;
      counts.all += n;
      const filter = gameTimelineFilter(item);
      if (filter) counts[filter] += n;
    }
  return counts;
}

/** The days that hold something under this filter, with only those entries. */
export function filterGameTimeline(days: readonly GameTimelineDay[], filter: GameTimelineFilter | "all"): GameTimelineDay[] {
  if (filter === "all") return [...days];
  return days.flatMap((day) => {
    const items = day.items.filter((i) => gameTimelineFilter(i) === filter);
    return items.length ? [{ date: day.date, items }] : [];
  });
}

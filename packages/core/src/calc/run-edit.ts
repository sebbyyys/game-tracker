/**
 * Splitting a run in two at a day, and merging a run with the one before it. Pure: the server writes what a plan says
 * and the dialogs preview it. A plan never drops a session, note, review or completion, and never adds time.
 */
import { isIsoDate } from "../dates.ts";
import { mergeNames } from "../names.ts";
import type { Completion, Game, Playthrough, RunNote } from "../types.ts";
import type { PlaySource } from "./calendar.ts";
import { buildRuns, isFirstRun, runTime, type Run } from "./runs.ts";

export interface EditSession {
  id: number;
  playthroughId: number;
  playedOn: string;
  minutes: number;
  note: string | null;
  source: PlaySource;
}

export interface RunEditData {
  game: Pick<Game, "steamPlaytimeMin" | "status">;
  /** Every playthrough and completion of the game. */
  playthroughs: readonly Playthrough[];
  completions: readonly Completion[];
  /** The sessions and notes of the runs involved (more is fine). */
  sessions: readonly EditSession[];
  notes: readonly Pick<RunNote, "id" | "playthroughId" | "notedOn">[];
  today: string;
}

export type RunValues = Omit<Playthrough, "id" | "gameId">;

export const SPLIT_ENDS = ["stopped", "shelved", "dropped", "completed"] as const;
export type SplitEnd = (typeof SPLIT_ENDS)[number];

export interface SplitChoice {
  /** The second run starts on this day. */
  date: string;
  /** Name of the second run; the first keeps the run's name. */
  name?: string | null;
  /** How the first part ended. Not asked when a completion stays with it. */
  earlier: { ended: SplitEnd; completedOn?: string | null };
}

export interface CompletionChange {
  id: number;
  startedOn: string | null;
  playedMin: number | null;
  notes: string | null;
  storyOn: string | null;
  storyMin: number | null;
}

export interface RunPreview {
  run: Run;
  sessions: number;
  notes: number;
}

export interface Refused {
  ok: false;
  reason: string;
}

export interface SplitPlan {
  ok: true;
  /** The run as it was, before the split. */
  run: Run;
  /** New values of the existing playthrough: the first part, so it stays the older one. */
  earlier: RunValues;
  /** The new playthrough: the second part, which is what the run is now. */
  later: RunValues;
  /** Sessions and notes that move to the second part. */
  sessionIds: number[];
  noteIds: number[];
  /** Completions that move to the second part, as they will read. */
  moved: CompletionChange[];
  /** Completions that stay with the first part but change. */
  kept: CompletionChange[];
  /** Made when the first part ended as completed. */
  newCompletion: Omit<Completion, "id" | "playthroughId"> | null;
  preview: [RunPreview, RunPreview];
  totalBefore: number;
  totalAfter: number;
  /** Time of the run that no session accounts for; it stays with the first part. */
  untrackedMin: number;
}

export interface MergePlan {
  ok: true;
  /** The two runs as they were. */
  earlierRun: Run;
  laterRun: Run;
  /** The playthrough that stays (the lower id) and the one that is deleted. */
  keepId: number;
  dropId: number;
  values: RunValues;
  sessionIds: number[];
  noteIds: number[];
  /** Same day and source in both runs: one row keeps the minutes of both, the other is deleted. */
  combined: { keepId: number; dropId: number; minutes: number; note: string | null }[];
  /** Completions of the later run, as they will read; all of them belong to `keepId` afterwards. */
  completions: CompletionChange[];
  preview: RunPreview;
  totalBefore: number;
  totalAfter: number;
}

const no = (reason: string): Refused => ({ ok: false, reason });
const sum = (rows: readonly { minutes: number }[]) => rows.reduce((n, r) => n + r.minutes, 0);
const totalOf = (runs: readonly Run[]) => runs.reduce((n, r) => n + (r.runMin ?? 0), 0);
const joinText = (a: string | null, b: string | null) => [a, b].filter((t) => t?.trim()).join("\n\n") || null;
const runValues = ({ id: _id, gameId: _gameId, ...rest }: Playthrough): RunValues => rest;
type Story = { storyOn: string | null; storyMin: number | null };
const storyOf = (x: { storyOn?: string | null; storyMin?: number | null }): Story => ({ storyOn: x.storyOn ?? null, storyMin: x.storyMin ?? null });
const hasStory = (s: Story) => s.storyOn !== null || s.storyMin !== null;
const NO_STORY: Story = { storyOn: null, storyMin: null };
/** The story time on a run's own clock after `by` minutes go in front of it (negative: are taken off). */
const shifted = (s: Story, by: number): Story => ({ storyOn: s.storyOn, storyMin: s.storyMin === null ? null : Math.max(0, s.storyMin + by) });
const change = (c: Completion, patch: Partial<CompletionChange> = {}): CompletionChange => ({ id: c.id, startedOn: c.startedOn, playedMin: c.playedMin, notes: c.notes, ...storyOf(c), ...patch });
const differs = (c: Completion, to: CompletionChange) => {
  const was = change(c);
  return (Object.keys(was) as (keyof CompletionChange)[]).some((k) => was[k] !== to[k]);
};

/** A playthrough's clock as the app shows it: Steam's total counts only while the run is open or its hours follow it. */
function clock(pt: Playthrough, d: RunEditData) {
  const first = isFirstRun(pt, d.playthroughs, d.completions);
  const own = d.completions.filter((c) => c.playthroughId === pt.id).sort((a, b) => b.completedOn.localeCompare(a.completedOn) || b.id - a.id);
  const done = own[0] ?? null;
  const lifted = runTime(pt, d.game.steamPlaytimeMin, first);
  const logged = Math.max(0, pt.playedMin - pt.clockStartMin);
  const shown = lifted.source === "steam" && (pt.active || (done !== null && (done.playedMin === null || done.playedMin === lifted.runMin)));
  return {
    end: shown ? lifted.totalMin : pt.playedMin,
    /** Steam's total may lift this run. */
    liftable: first || pt.clockStartMin > 0,
    own,
    /** The hours on a completion are the ones the app filled in (as the Steam sync recognises them). */
    filled: (c: Completion) => c.playedMin !== null && (c.playedMin === lifted.runMin || c.playedMin === logged),
  };
}

/** The first and last day a split can be asked for: the run's session days, not after today. */
export function splitRange(sessions: readonly Pick<EditSession, "playedOn">[], today: string): { min: string; max: string } | null {
  const days = sessions.map((s) => s.playedOn).filter((d) => d <= today).sort();
  return days.length ? { min: days[0]!, max: days[days.length - 1]! } : null;
}

/** True when a completion stays with the first part of a split at `date`, so how it ended is already known. */
export function completedBefore(completions: readonly Completion[], playthroughId: number, date: string): boolean {
  return completions.some((c) => c.playthroughId === playthroughId && c.completedOn < date);
}

/** A placeholder id for rows that don't exist yet: higher than any real one, like the one they will get. */
const NEW = Number.MAX_SAFE_INTEGER;

export function planSplit(d: RunEditData, playthroughId: number, choice: SplitChoice): SplitPlan | Refused {
  const pt = d.playthroughs.find((p) => p.id === playthroughId);
  const before = buildRuns(d.game, d.playthroughs, d.completions);
  const run = before.find((r) => r.playthroughId === playthroughId);
  if (!pt || !run) return no("That run can't be split.");
  const own = d.sessions.filter((s) => s.playthroughId === pt.id);
  if (!own.length) return no("This run has no sessions, so there is no day to split it at.");
  const date = choice.date;
  if (!isIsoDate(date)) return no("Pick the day the second run starts.");
  if (date > d.today) return no("Pick today or an earlier day.");
  const moving = own.filter((s) => s.playedOn >= date);
  if (!moving.length) return no("There is no session on or after that day for the second run.");
  const c = clock(pt, d);
  const movedMin = sum(moving);
  const firstMin = c.end - movedMin - pt.clockStartMin;
  if (firstMin <= 0) return no("There is no time before that day, so there is nothing to split off.");

  const staying = own.filter((s) => s.playedOn < date).map((s) => s.playedOn).sort();
  const firstDay = staying[0] ?? null;
  const lastDay = staying[staying.length - 1] ?? null;
  let startedOn = pt.startedOn;
  if (startedOn !== null && (startedOn >= date || (lastDay !== null && startedOn > lastDay))) startedOn = firstDay;

  const stayDone = c.own.filter((x) => x.completedOn < date);
  const ended = stayDone.length ? null : choice.earlier.ended;
  let newCompletion: SplitPlan["newCompletion"] = null;
  if (ended === "completed") {
    const on = choice.earlier.completedOn || lastDay;
    if (!on || !isIsoDate(on)) return no("Pick the day the first run was completed.");
    if (on > date) return no("The first run has to be completed by the day the second one starts.");
    if (startedOn !== null && on < startedOn) return no("The completion date can't be before the start date.");
    newCompletion = { gameId: pt.gameId, startedOn, completedOn: on, playedMin: firstMin, score: null, hundredPercent: null, recommend: null, notes: null, hltbMainMin: null };
  }

  // The story goes to the part its day falls in. Without a day, to the part with the completion, else the second.
  let story = storyOf(pt);
  const behind = c.own.find((x) => x.completedOn >= date && x.storyOn && x.storyOn < date);
  if (!story.storyOn && behind) story = storyOf(behind);
  const doneStays = !c.own.some((x) => x.completedOn >= date) && (stayDone.length > 0 || newCompletion !== null);
  const storyStays = story.storyOn ? story.storyOn < date : doneStays;
  const firstStory = storyStays ? story : NO_STORY;
  const secondStory = storyStays ? NO_STORY : shifted(story, -firstMin);
  if (newCompletion) newCompletion = { ...newCompletion, ...firstStory };

  const earlier: RunValues = {
    ...runValues(pt),
    active: false,
    onHold: false,
    currentArea: null,
    notes: null,
    review: null,
    hltbMainMin: null,
    hltbExtraMin: null,
    hltb100Min: null,
    result: ended === "shelved" || ended === "dropped" ? ended : null,
    startedOn,
    endedOn: lastDay,
    lastPlayedOn: lastDay,
    playedMin: c.end - movedMin,
    ...firstStory,
  };
  // A run Steam's total can lift keeps the game's clock running into the second part. Any other counts from 0 in both:
  // a clock on the second part would let Steam's total add time to it that was never logged.
  const later: RunValues = {
    ...runValues(pt),
    name: choice.name?.trim() || null,
    startedOn: date,
    lastPlayedOn: moving.map((s) => s.playedOn).sort()[moving.length - 1]!,
    clockStartMin: c.liftable ? c.end - movedMin : 0,
    playedMin: c.liftable ? c.end : movedMin,
    ...secondStory,
  };

  const moved = c.own
    .filter((x) => x.completedOn >= date)
    .map((x) =>
      change(x, {
        startedOn: x.startedOn !== null && x.startedOn === pt.startedOn ? date : x.startedOn,
        playedMin: c.filled(x) ? movedMin : x.playedMin,
        ...(x.storyOn && x.storyOn < date ? NO_STORY : shifted(storyOf(x), -firstMin)),
      }),
    );
  // Empty hours read as the run's live time, which Steam's total could lift past the first part: write them down.
  const wouldLift = c.liftable && (d.game.steamPlaytimeMin ?? 0) > earlier.playedMin;
  const kept = stayDone.flatMap((x) => {
    const to = change(x, { playedMin: c.filled(x) || (x.playedMin === null && wouldLift) ? firstMin : x.playedMin });
    return differs(x, to) ? [to] : [];
  });

  const sessionIds = moving.map((s) => s.id);
  const ownNotes = d.notes.filter((n) => n.playthroughId === pt.id);
  const noteIds = ownNotes.filter((n) => n.notedOn >= date).map((n) => n.id);

  const playthroughs = [...d.playthroughs.map((p) => (p.id === pt.id ? { ...p, ...earlier } : p)), { ...later, id: NEW, gameId: pt.gameId }];
  const completions = d.completions.map((x) => {
    const gone = moved.find((m) => m.id === x.id);
    if (gone) return { ...x, ...gone, playthroughId: NEW };
    return { ...x, ...kept.find((k) => k.id === x.id) };
  });
  if (newCompletion) completions.push({ ...newCompletion, id: NEW, playthroughId: pt.id });
  const after = buildRuns(d.game, playthroughs, completions);
  const part = (id: number, sessions: number, notes: number): RunPreview => ({ run: after.find((r) => r.playthroughId === id)!, sessions, notes });

  return {
    ok: true,
    run,
    earlier,
    later,
    sessionIds,
    noteIds,
    moved,
    kept,
    newCompletion,
    preview: [part(pt.id, own.length - moving.length, ownNotes.length - noteIds.length), part(NEW, moving.length, noteIds.length)],
    totalBefore: totalOf(before),
    totalAfter: totalOf(after),
    untrackedMin: Math.max(0, c.end - pt.clockStartMin - sum(own)),
  };
}

/** The run a run can be merged into: its neighbour before it, unless that one is finished. */
export function mergeTarget(runs: readonly Run[], completions: readonly Completion[], playthroughId: number): { ok: true; earlier: Run; later: Run } | Refused {
  const i = runs.findIndex((r) => r.playthroughId === playthroughId);
  const earlier = runs[i - 1];
  if (i < 0 || !earlier) return no("There is no run before this one.");
  if (earlier.playthroughId === null || completions.some((c) => c.playthroughId === earlier.playthroughId)) return no(`${earlier.label} is finished, so it stays its own run.`);
  return { ok: true, earlier, later: runs[i]! };
}

export function planMerge(d: RunEditData, playthroughId: number): MergePlan | Refused {
  const before = buildRuns(d.game, d.playthroughs, d.completions);
  const target = mergeTarget(before, d.completions, playthroughId);
  if (!target.ok) return target;
  const a = d.playthroughs.find((p) => p.id === target.earlier.playthroughId)!;
  const b = d.playthroughs.find((p) => p.id === playthroughId)!;
  const [keep, drop] = a.id < b.id ? [a, b] : [b, a];
  // Where the run stands comes from the later one, unless the earlier is the one being played.
  const now = a.active ? a : b;
  const ca = clock(a, d);
  const cb = clock(b, d);
  const time = Math.max(0, ca.end - a.clockStartMin) + Math.max(0, cb.end - b.clockStartMin);
  const days = (values: (string | null)[]) => values.filter((v): v is string => v !== null).sort();
  const startedOn = days([a.startedOn, b.startedOn])[0] ?? null;
  const played = days([a.lastPlayedOn, b.lastPlayedOn]);
  const earlierTime = Math.max(0, ca.end - a.clockStartMin);
  // The earlier run's story wins; otherwise the later one's, with the earlier run's time in front of it.
  const storyAfter = (x: Playthrough | Completion) => (hasStory(storyOf(a)) ? storyOf(a) : shifted(storyOf(x), earlierTime));
  const values: RunValues = {
    ...runValues(now),
    name: a.name?.trim() ? a.name : b.name,
    startedOn,
    lastPlayedOn: played[played.length - 1] ?? null,
    review: joinText(a.review, b.review),
    notes: joinText(a.notes, b.notes),
    playedWith: mergeNames(a.playedWith, b.playedWith),
    hltbMainMin: b.hltbMainMin ?? a.hltbMainMin,
    hltbExtraMin: b.hltbExtraMin ?? a.hltbExtraMin,
    hltb100Min: b.hltb100Min ?? a.hltb100Min,
    clockStartMin: a.clockStartMin,
    playedMin: a.clockStartMin + time,
    ...storyAfter(b),
  };

  const completions = cb.own.map((x, i) =>
    change(x, {
      startedOn: x.startedOn !== null && x.startedOn === b.startedOn ? startedOn : x.startedOn,
      playedMin: cb.filled(x) ? time : x.playedMin,
      // A completion's review is shown in place of the run's, so the earlier run's review goes in front of it.
      notes: i === 0 && x.notes && a.review ? joinText(a.review, x.notes) : x.notes,
      ...storyAfter(x),
    }),
  );

  const playthroughs = d.playthroughs.filter((p) => p.id !== drop.id).map((p) => (p.id === keep.id ? { ...values, id: keep.id, gameId: keep.gameId } : p));
  const afterCompletions = d.completions.map((x) => {
    const to = completions.find((m) => m.id === x.id);
    return to ? { ...x, ...to, playthroughId: keep.id } : x;
  });
  // A run shown live would be lifted to Steam's total. Keep the time as it was by moving the start of its clock.
  const live = values.active || (completions[0] !== undefined && completions[0].playedMin === null);
  const steam = d.game.steamPlaytimeMin ?? 0;
  const liftable = values.clockStartMin > 0 || isFirstRun(keep, playthroughs, afterCompletions);
  if (live && liftable && steam > values.playedMin) {
    values.playedMin = steam;
    values.clockStartMin = steam - time;
    Object.assign(playthroughs.find((p) => p.id === keep.id)!, { playedMin: values.playedMin, clockStartMin: values.clockStartMin });
  }

  const own = (id: number) => d.sessions.filter((s) => s.playthroughId === id);
  const key = (s: EditSession) => `${s.playedOn} ${s.source}`;
  const taken = new Map(own(keep.id).filter((s) => s.source !== "manual").map((s) => [key(s), s]));
  const sessionIds: number[] = [];
  const combined: MergePlan["combined"] = [];
  for (const s of own(drop.id)) {
    const into = s.source === "manual" ? undefined : taken.get(key(s));
    if (into) combined.push({ keepId: into.id, dropId: s.id, minutes: into.minutes + s.minutes, note: [...new Set([into.note, s.note].filter(Boolean))].join("; ") || null });
    else sessionIds.push(s.id);
  }
  const noteIds = d.notes.filter((n) => n.playthroughId === drop.id).map((n) => n.id);

  const after = buildRuns(d.game, playthroughs, afterCompletions);
  return {
    ok: true,
    earlierRun: target.earlier,
    laterRun: target.later,
    keepId: keep.id,
    dropId: drop.id,
    values,
    sessionIds,
    noteIds,
    combined,
    completions,
    preview: {
      run: after.find((r) => r.playthroughId === keep.id)!,
      sessions: own(keep.id).length + sessionIds.length,
      notes: d.notes.filter((n) => n.playthroughId === keep.id || n.playthroughId === drop.id).length,
    },
    totalBefore: totalOf(before),
    totalAfter: totalOf(after),
  };
}

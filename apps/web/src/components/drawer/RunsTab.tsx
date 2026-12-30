import { ArrowLeftRight, ChartLine, Merge, MoreHorizontal, Pencil, Plus, Scissors, Share2, StickyNote } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { achievementsByRun, buildRuns, daysBetween, earlierMin, formatDuration, isFirstRun, mergeTarget, playingRow, pluralize, runFrom, runStats, storyMinAt, targetMinutes, withText, type Game, type Playthrough, type Run, type RunAchievements, type RunNote, type RunStatus } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { api, type Mutation } from "../../lib/api.ts";
import { futureDay } from "../../lib/dates.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { keys, useSettings } from "../../lib/queries.ts";
import type { Achievement, PlaySession } from "../../lib/types.ts";
import { EarlierTime, leftOutText } from "../actions/EarlierTime.tsx";
import { DayField } from "../DayField.tsx";
import { DurationField } from "../DurationField.tsx";
import { GameArt } from "../GameArt.tsx";
import { Menu, MenuOpt } from "../Menu.tsx";
import { NamesField } from "../people/NamesField.tsx";
import { Icon } from "../ui.tsx";
import { EmptyState } from "../ui.tsx";
import { ScorePicker } from "../editor/controls.tsx";
import "../../styles/runs.css";
import { useShowProgress } from "../playing/parts.tsx";
import { openShare } from "../share/store.ts";
import { AddPastRunDialog } from "./AddPastRunDialog.tsx";
import { RunEarned } from "./RunEarned.tsx";
import { RunCompare } from "./RunCompare.tsx";
import { RunNotes } from "./RunNotes.tsx";
import { RunPace } from "./PaceChart.tsx";
import { MergeRunDialog, SplitRunDialog } from "./RunEditDialogs.tsx";
import { RunTimeline } from "./RunTimeline.tsx";
import { storyAndTotal, storyProblem, storyText } from "../../lib/story.ts";
import { emptyToNull, niceDate, RUN_STATUS_LABEL, type DrawerData } from "./shared.tsx";

/** A shelve or resume from the change log (GET /api/games/:id/run-events). */
export interface RunEvent {
  playthroughId: number;
  kind: "shelve" | "resume";
  date: string;
  label: string;
}

/**
 * Every run of the game, oldest first: name, dates, this run's hours, how it ended, score, review and notes.
 * `addNote`: "Add note" was picked elsewhere, so the run being played opens its form (then `onNoteOpened`).
 */
export function RunsTab({ d, addNote = false, onNoteOpened }: { d: DrawerData; addNote?: boolean; onNoteOpened?: () => void }) {
  const runs = useMemo(() => buildRuns(d.game, d.detail.playthroughs, d.detail.completions), [d.game, d.detail.playthroughs, d.detail.completions]);
  const events = useQuery({ queryKey: [...keys.game(d.game.id), "run-events"], queryFn: () => api<{ events: RunEvent[] }>(`/api/games/${d.game.id}/run-events`), enabled: runs.length > 0 }).data?.events;
  // The run whose pace graph shows: the one asked for, else the one being played, else the latest. Only runs with a playthrough have one.
  const [paceKey, setPaceKey] = useState<string | null>();
  const tracked = runs.filter((r) => r.playthroughId !== null);
  const usual = (runs.find((r) => r.status === "playing") ?? tracked[tracked.length - 1])?.key;
  const shownPace = paceKey === null || runs.some((r) => r.key === paceKey) ? paceKey : usual;
  // Unlocks on days played before the start (a Steam repair leaves the start alone) are still the run's.
  const earned = useMemo(() => {
    const spans = runs.map((r) => ({ ...r, startedOn: runFrom(r.startedOn, d.detail.playthroughs.find((p) => p.id === r.playthroughId)?.sessions ?? []) }));
    return achievementsByRun(spans, d.detail.achievements, d.today);
  }, [runs, d.detail.playthroughs, d.detail.achievements, d.today]);
  const [comparing, setComparing] = useState(false);
  // The split or merge dialog, and the "More" button it was opened from.
  const [change, setChange] = useState<{ kind: "split" | "merge"; run: Run; opener: HTMLElement | null } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const closeChange = () => {
    const opener = change?.opener;
    flushSync(() => setChange(null));
    // A merged run's card is gone with its button: keep the keyboard on the list.
    (opener?.isConnected ? opener : list.current)?.focus();
  };
  const current = runs.find((r) => r.status === "playing" && r.playthroughId !== null)?.key;
  const [adding, setAdding] = useState(false);
  const addPast = (
    <button type="button" className="btn sm" onClick={() => setAdding(true)}>
      <Icon icon={Plus} /> Add a past run
    </button>
  );
  const addDialog = adding ? <AddPastRunDialog d={d} onClose={() => setAdding(false)} /> : null;
  if (!runs.length)
    return (
      <>
        <EmptyState title="No runs yet" action={addPast}>When you start playing {d.game.title}, each run is listed here with its hours, how it ended and your review.</EmptyState>
        {addDialog}
      </>
    );
  return (
    <div className="rn-list" ref={list} tabIndex={-1}>
      <div className="rn-top">
        {runs.length > 1 ? (
          <button type="button" className="btn sm" aria-expanded={comparing} onClick={() => setComparing(!comparing)}>
            <Icon icon={ArrowLeftRight} /> {comparing ? "Hide comparison" : "Compare runs"}
          </button>
        ) : null}
        {addPast}
      </div>
      {addDialog}
      {comparing && runs.length > 1 ? <RunCompare d={d} runs={runs} earned={earned.byRun} /> : null}
      {runs.map((r) => {
        const pt = d.detail.playthroughs.find((p) => p.id === r.playthroughId) ?? null;
        return (
          <RunCard
            key={r.key}
            run={r}
            game={d.game}
            pt={pt}
            today={d.today}
            achievements={d.detail.achievements}
            earned={earned.byRun.get(r.key)!}
            events={events?.filter((e) => e.playthroughId === r.playthroughId)}
            firstRun={pt !== null && isFirstRun(pt, d.detail.playthroughs, d.detail.completions)}
            earlier={pt ? earlierMin(pt, d.game, d.detail.playthroughs, d.detail.completions) : null}
            pace={shownPace === r.key}
            onPace={pt && tracked.length > 1 ? () => setPaceKey(shownPace === r.key ? null : r.key) : undefined}
            openNote={addNote && r.key === current}
            onNoteOpened={onNoteOpened}
            canMerge={mergeTarget(runs, d.detail.completions, r.playthroughId ?? -1).ok}
            onChange={(kind, opener) => setChange({ kind, run: r, opener })}
          />
        );
      })}
      {change?.kind === "split" ? <SplitRunDialog d={d} run={change.run} onClose={closeChange} /> : null}
      {change?.kind === "merge" ? <MergeRunDialog d={d} run={change.run} onClose={closeChange} /> : null}
      {earned.outside > 0 || earned.undated > 0 ? <p className="dw-note rn-outside">{leftOver(earned)}</p> : null}
    </div>
  );
}

/** The unlocks no run could be given: "3 achievements were unlocked outside these runs. 2 have no unlock date." */
function leftOver({ outside, undated }: { outside: number; undated: number }): string {
  const out = outside ? `${pluralize(outside, "achievement")} ${outside === 1 ? "was" : "were"} unlocked outside these runs.` : "";
  const none = undated ? `${outside ? undated : pluralize(undated, "achievement")} ${undated === 1 ? "has" : "have"} no unlock date.` : "";
  return [out, none].filter(Boolean).join(" ");
}

/** Progress ring: this run's time against the length of its target. */
export function RunRing({ frac, label }: { frac: number; label: string }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  return (
    <svg className="rn-ring" viewBox="0 0 56 56" role="img" aria-label={label}>
      <circle className="rn-ring-bg" cx="28" cy="28" r={r} />
      <circle className="rn-ring-fg" cx="28" cy="28" r={r} strokeDasharray={`${Math.min(1, frac) * c} ${c}`} transform="rotate(-90 28 28)" />
      <text x="28" y="32" textAnchor="middle" className="rn-ring-t">
        {Math.round(frac * 100)}%
      </text>
    </svg>
  );
}

function RunCard({ run, game, pt, today, achievements, earned, events, firstRun, earlier, pace, onPace, openNote, onNoteOpened, canMerge, onChange }: { run: Run; game: Game; pt: (Playthrough & { sessions: PlaySession[]; journal: RunNote[] }) | null; today: string; achievements: Achievement[]; earned: RunAchievements<Achievement>; events?: RunEvent[]; firstRun: boolean; earlier: number | null; pace: boolean; onPace?: () => void; openNote: boolean; onNoteOpened?: () => void; canMerge: boolean; onChange: (kind: "split" | "merge", opener: HTMLElement | null) => void }) {
  const title = game.title;
  const open = run.status === "playing";
  const stats = useMemo(() => (pt ? runStats(pt.sessions, { today, open }) : null), [pt, today, open]);
  const settings = useSettings().data;
  // Minutes a week. The run being played shows the same pace as Now playing; an ended run, the average over its dated play.
  const weeklyMin = !stats ? null : !open ? stats.hoursPerWeek * 60 : pt && settings ? playingRow(pt, game, settings, today, firstRun, pt.sessions).paceMinPerWeek : null;
  const target = pt ? targetMinutes(pt, game) : null;
  const progress = useShowProgress();
  // With progress off a run is never held against its length: no ring and no pace-to-finish chart.
  const frac = progress && target && target > 0 && run.runMin != null ? run.runMin / target : null;
  const spanEnd = run.endedOn ?? today;
  const spanFrom = runFrom(run.startedOn, pt?.sessions ?? []);
  const days = spanFrom ? Math.max(1, daysBetween(spanFrom, spanEnd) + 1) : null;
  const { run: act, busy } = useRunAction();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(run.name ?? "");
  const [editing, setEditing] = useState(false);
  const [started, setStarted] = useState(run.startedOn ?? "");
  const [ended, setEnded] = useState(run.endedOn ?? "");
  const [score, setScore] = useState<number | null>(run.score);
  const [review, setReview] = useState(run.review ?? "");
  const [names, setNames] = useState(run.playedWith);
  const [storyOn, setStoryOn] = useState(run.storyOn ?? "");
  const story = useDurationField(run.storyMin);
  const finished = run.completionId !== null && (run.status === "completed" || run.status === "mastered");
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!openNote) return;
    setAdding(true);
    onNoteOpened?.();
  }, [openNote, onNoteOpened]);
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const closeMore = useCallback(() => setMore(false), []);
  const pick = (kind: "split" | "merge") => {
    setMore(false);
    onChange(kind, moreRef.current);
  };
  const closeNote = () => {
    flushSync(() => setAdding(false));
    addButton.current?.focus();
  };

  // The form starts from what is saved each time it opens: after a save or an Undo the run has other values.
  const edit = () => {
    setStarted(run.startedOn ?? "");
    setEnded(run.endedOn ?? "");
    setScore(run.score);
    setReview(run.review ?? "");
    setNames(run.playedWith);
    setStoryOn(run.storyOn ?? "");
    story.reset(run.storyMin);
    setEditing(true);
  };

  // A day typed after today is not saved; one that is already stored does not stop the other fields.
  const startMoved = started !== (run.startedOn ?? "");
  const endMoved = ended !== (run.endedOn ?? "");
  const storyMoved = storyOn !== (run.storyOn ?? "");
  const hoursMoved = story.minutes !== run.storyMin;
  const late = (startMoved && !!futureDay(started, today)) || (endMoved && !!futureDay(ended, today)) || (storyMoved && !!futureDay(storyOn, today));
  // As on the server, a rule between two fields only counts once one of them was changed.
  const dayBad = storyProblem({
    storyOn: storyOn || null,
    storyMin: null,
    startedOn: storyMoved || startMoved ? started || null : null,
    completedOn: finished && (storyMoved || endMoved) ? ended : "",
    playedMin: null,
  });
  const hoursBad = hoursMoved ? storyProblem({ storyOn: null, storyMin: story.minutes ?? null, startedOn: null, completedOn: "", playedMin: run.runMin }) : null;
  const worked = pt?.sessions.length && storyOn ? storyMinAt(storyOn, run.runMin, pt.sessions) : null;

  async function saveName() {
    setRenaming(false);
    const next = emptyToNull(name);
    if (run.playthroughId === null || next === run.name) return;
    await act(() => actions.updatePlaythrough(run.playthroughId!, { name: next }), next ? `Renamed the run to ${next}.` : "Run name cleared.");
  }

  async function save() {
    const rev = emptyToNull(review);
    const who = JSON.stringify(names) === JSON.stringify(run.playedWith) ? null : { playedWith: names };
    // Story time is only sent when it was changed, like the names.
    const told = { ...(storyMoved ? { storyOn: storyOn || null } : {}), ...(hoursMoved ? { storyMin: story.minutes } : {}) };
    const call: (() => Promise<Mutation<unknown>>) | null = finished
      ? () => actions.updateCompletion(run.completionId!, { startedOn: started || null, completedOn: ended || undefined, score, notes: rev, ...who, ...told })
      : run.playthroughId !== null
        ? () => actions.updatePlaythrough(run.playthroughId!, { startedOn: started || null, review: rev, ...(run.status === "playing" ? {} : { endedOn: ended || null }), ...who, ...told })
        : null;
    if (!call) return setEditing(false);
    if ((await act(call, `${run.label} of ${title} updated.`)) !== undefined) setEditing(false);
  }

  return (
    <section className="rn" aria-label={run.label}>
      <div className="rn-head">
        <GameArt game={game} variant="hero" className="rn-bg" />
        <div className="rn-hbody">
      <div className="rn-h">
        {renaming ? (
          <span className="rn-name">
            <input
              className="inp"
              aria-label={`Name of ${run.label}`}
              value={name}
              maxLength={80}
              placeholder={`Run ${run.number}`}
              autoFocus
              onChange={(e) => setName(e.target.value)}
              onBlur={() => void saveName()}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveName();
                if (e.key === "Escape") {
                  setName(run.name ?? "");
                  setRenaming(false);
                }
              }}
            />
          </span>
        ) : (
          <span className="rn-name">
            <h3>{run.label}</h3>
            {run.playthroughId !== null ? (
              <button type="button" className="ibtn2" aria-label={`Rename ${run.label}`} onClick={() => (setName(run.name ?? ""), setRenaming(true))}>
                <Icon icon={Pencil} />
              </button>
            ) : null}
          </span>
        )}
        <span className="rn-badge" data-s={run.status}>
          {RUN_STATUS_LABEL[run.status]}
        </span>
        <span className="rn-time num">{run.runMin == null ? "—" : open ? formatDuration(run.runMin) : storyAndTotal(run.storyMin, run.runMin, run.status === "mastered")}</span>
        {run.storyMin != null && (open || run.runMin == null) ? <span className="rn-meta">{storyText(run.storyMin)}</span> : null}
      </div>
      <p className="rn-meta">
        {run.startedOn ? `Started ${niceDate(run.startedOn)}` : "Start date unknown"}
        {run.endedOn ? `, ${run.status === "playing" ? "last played" : "ended"} ${niceDate(run.endedOn)}` : ""}
        {run.clockStartMin > 0 ? <span className="sub">. {run.number > 1 ? "Replay: " : ""}{formatDuration(run.clockStartMin)} was already on the clock.</span> : null}
      </p>
      {run.runMin && days ? (
        <p className="rn-meta num">
          {formatDuration(run.runMin)} over {days} {days === 1 ? "day" : "days"}
        </p>
      ) : null}
      {earlier !== null && !editing ? (
        <EarlierTime minutes={earlier} disabled={busy} onLeaveOut={() => void act(() => actions.leaveOutEarlier(run.playthroughId!), leftOutText(earlier, title))} />
      ) : null}
        </div>
        {frac !== null ? <RunRing frac={frac} label={`${Math.round(frac * 100)}% of the ${formatDuration(target!)} target`} /> : null}
      </div>
      {stats ? (
        <dl className="rn-stats">
          <Stat k="Days played" v={String(stats.daysPlayed)} />
          <Stat k="Sessions" v={String(stats.sessions)} />
          <Stat k="Average session" v={formatDuration(stats.avgSessionMin)} />
          <Stat k="Longest session" v={formatDuration(stats.longestSessionMin)} />
          {weeklyMin !== null ? <Stat k="Hours per week" v={formatDuration(weeklyMin)} /> : null}
          <Stat k="Longest streak" v={`${stats.longestStreak} ${stats.longestStreak === 1 ? "day" : "days"}`} />
          {stats.gapDays !== null ? <Stat k="Since last played" v={stats.gapDays === 0 ? "Today" : `${stats.gapDays} ${stats.gapDays === 1 ? "day" : "days"}`} /> : null}
        </dl>
      ) : null}
      {progress && pace && pt ? <RunPace run={run} game={game} pt={pt} today={today} firstRun={firstRun} /> : null}
      {pt ? <RunTimeline run={run} game={game} sessions={pt.sessions} achievements={achievements} notes={pt.journal} today={today} events={events} /> : null}
      {earned.count ? <RunEarned label={run.label} earned={earned} today={today} /> : null}
      {run.score !== null ? (
        <p className="rn-meta">
          <span className="rn-score num">{run.score}/10</span>
        </p>
      ) : null}
      {!editing && run.playedWith.length ? <p className="rn-meta">{withText(run.playedWith)}</p> : null}
      {!editing && run.review ? <p className="rn-review">{run.review}</p> : null}
      {editing ? (
        <div className="rn-form">
          <DayField id={`${run.key}-s`} label="Started on" value={started} today={today} stored={run.startedOn ?? ""} onChange={setStarted} />
          {run.status !== "playing" ? <DayField id={`${run.key}-e`} label={finished ? "Finished on" : "Ended on"} value={ended} today={today} stored={run.endedOn ?? ""} onChange={setEnded} /> : null}
          <DayField id={`${run.key}-st`} label="Story finished on" value={storyOn} today={today} stored={run.storyOn ?? ""} max={(finished && ended) || today} problem={dayBad} onChange={setStoryOn} />
          <div>
            <DurationField label="Story hours" field={hoursBad ? { ...story, error: hoursBad, echo: hoursBad } : story} placeholder="e.g. 30h" />
            {worked && worked !== story.minutes ? (
              <button type="button" className="btn sm" onClick={() => story.reset(worked)}>
                Use {formatDuration(worked)}
              </button>
            ) : null}
          </div>
          {finished ? (
            <div className="field span2">
              <ScorePicker labelId={`${run.key}-sc`} value={score} onChange={setScore} />
            </div>
          ) : null}
          <NamesField names={names} onChange={setNames} />
          <div className="field span2">
            <label htmlFor={`${run.key}-r`}>Review</label>
            <textarea id={`${run.key}-r`} className="txa" value={review} onChange={(e) => setReview(e.target.value)} placeholder="What stood out about this run?" />
          </div>
        </div>
      ) : null}
      {pt ? <RunNotes playthroughId={pt.id} journal={pt.journal} current={open ? pt.currentArea : null} today={today} adding={adding} onAdded={closeNote} /> : null}
      <div className="rn-act">
        {editing ? (
          <>
            <button type="button" className="btn primary sm" disabled={busy || late || (!!started && !!ended && started > ended) || !!dayBad || !!hoursBad || story.minutes === undefined} onClick={() => void save()}>
              Save run
            </button>
            <button type="button" className="btn sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </>
        ) : (
          <>
            {pt && !adding ? (
              <button ref={addButton} type="button" className="btn sm" onClick={() => setAdding(true)}>
                <Icon icon={StickyNote} /> Add note
              </button>
            ) : null}
            <button type="button" className="btn sm" onClick={edit}>
              <Icon icon={Pencil} /> Edit run
            </button>
            {finished ? (
              <button type="button" className="btn sm" aria-label={`Share ${run.label}`} onClick={() => openShare({ kind: "game", gameId: game.id, completionId: run.completionId! })}>
                <Icon icon={Share2} /> Share
              </button>
            ) : null}
            {progress && onPace ? (
              <button type="button" className="btn sm" aria-expanded={pace} onClick={onPace}>
                <Icon icon={ChartLine} /> {pace ? "Hide pace" : "Show pace"}
              </button>
            ) : null}
            {pt ? (
              <>
                <button ref={moreRef} type="button" className="btn sm" aria-haspopup="menu" aria-expanded={more} aria-label={`More actions for ${run.label}`} onClick={() => setMore((m) => !m)}>
                  <Icon icon={MoreHorizontal} /> More
                </button>
                <Menu anchor={moreRef.current} open={more} onClose={closeMore} label={`More actions for ${run.label}`}>
                  <MenuOpt onSelect={() => pick("split")}>
                    <Icon icon={Scissors} small /> Split run
                  </MenuOpt>
                  {canMerge ? (
                    <MenuOpt onSelect={() => pick("merge")}>
                      <Icon icon={Merge} small /> Merge with previous run
                    </MenuOpt>
                  ) : null}
                </Menu>
              </>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="rn-stat">
      <dt>{k}</dt>
      <dd className="num">{v}</dd>
    </div>
  );
}

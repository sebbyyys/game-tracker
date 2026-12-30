import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { continuedFrom, earlierMin, formatDuration, pluralize, type Recommend } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { keys, useGame } from "../../lib/queries.ts";
import { describeFinishSync, finishHours, finishMinutes } from "../../lib/steam-sync.ts";
import { storyProblem } from "../../lib/story.ts";
import type { Playthrough } from "../../lib/types.ts";
import { DayField } from "../DayField.tsx";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { RecommendPicker, ScorePicker } from "../editor/controls.tsx";
import { useEditGame } from "../editor/store.ts";
import { NamesField } from "../people/NamesField.tsx";
import { openShare } from "../share/store.ts";
import { Icon } from "../ui.tsx";
import { EarlierTime, leftOutText } from "./EarlierTime.tsx";
import { useFinishSync } from "./finishSync.ts";
import "../../styles/steam-sync.css";
import { GameSub, type DialogGame } from "./shared.tsx";

const FLOURISH_MS = 560;
/** How long a finish waits for Steam before "Finish without waiting" is offered. */
const PATIENCE_MS = 10_000;
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Now playing → Completed: date, hours (pre-filled), score, 100%, recommend, review. A Steam game is synced as the window
 * opens, so the hours and achievements are current before it is finished.
 */
export function MarkCompleteDialog({
  game: gameNow,
  playthrough: runNow,
  today,
  playedMin: playedNow,
  onCompleted,
  onClose,
}: {
  game: DialogGame | null;
  playthrough?: Playthrough | null;
  today: string;
  /** Pre-fill the hours (wins over the run's logged time, which is its total minus the clock at the start). */
  playedMin?: number;
  /** Runs once the game is marked complete, before the dialog closes. */
  onCompleted?: () => void;
  onClose: () => void;
}) {
  // What the window was opened with: a refresh underneath must not swap the game or the run.
  const [{ game, playthrough, playedMin }] = useState({ game: gameNow, playthrough: runNow, playedMin: playedNow });
  const [started, setStarted] = useState(playthrough?.startedOn ?? "");
  const [date, setDate] = useState(today);
  // A story time can be ahead of the logged hours (the story window reads Steam's total): the hours start no lower.
  const played = useDurationField(playedMin ?? (playthrough ? Math.max(0, playthrough.playedMin - playthrough.clockStartMin, playthrough.storyMin ?? 0) : null));
  const [score, setScore] = useState<number | null>(null);
  /** Your own tick or untick, once you've made one. */
  const [hundredTyped, setHundredTyped] = useState<boolean | null>(null);
  // Set when the run was carried on from a finished game (Continue for 100%): whether that finish was already 100%.
  const [carried, setCarried] = useState<{ hundred: boolean } | null>(null);
  const [recommend, setRecommend] = useState<Recommend | null>(null);
  const [notes, setNotes] = useState("");
  const story = useDurationField(playthrough?.storyMin ?? null);
  const [storyTyped, setStoryTyped] = useState(false);
  // Who you played with: the run's own, until you change it.
  const [names, setNames] = useState(playthrough?.playedWith ?? []);
  const [namesTyped, setNamesTyped] = useState(false);
  const { run, busy } = useRunAction();
  const editGame = useEditGame();
  const [done, setDone] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const steam = useFinishSync(game);
  const [hoursTyped, setHoursTyped] = useState(false);
  const [startTyped, setStartTyped] = useState(false);
  /** "Mark complete" was pressed while Steam was still answering. */
  const [waiting, setWaiting] = useState(false);
  const [patient, setPatient] = useState(true);
  const sent = useRef(false);

  // What a fresh sync means here: hours and the start date go in only where you haven't typed.
  const result = steam.result && steam.result.playtime.state !== "failed" ? steam.result : null;
  // The run's time after "Leave it out" takes the place of the sync's own figure, which is from before that.
  const [leftOut, setLeftOut] = useState<{ result: typeof result; min: number } | null>(null);
  const fresh = result ? (leftOut?.result === result ? leftOut.min : finishMinutes(result, playedMin !== undefined)) : null;
  const changedStart = result?.startedOn && (playthrough ? result.startedOn !== playthrough.startedOn : result.playtime.state === "started") ? result.startedOn : null;
  // Never after the finish date you picked: that would only leave "Mark complete" greyed out.
  const newStart = changedStart && !(date && changedStart > date) ? changedStart : null;
  const hours = finishHours({ touched: hoursTyped, current: played.minutes, fresh, steamMin: result?.playtime.steamMin ?? null });
  const minutes = hours.fill ?? played.minutes;
  const startedOn = !startTyped && newStart ? newStart : started;
  useEffect(() => {
    if (!result) return;
    if (hours.fill !== null) played.reset(hours.fill);
    if (!startTyped && newStart) setStarted(newStart);
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps

  // The game's runs, for a window opened without one and for a run carried on from a finished game.
  const detail = useGame(game?.id ?? null);
  // The sync can add time, which the line about earlier time goes by.
  const qc = useQueryClient();
  useEffect(() => {
    if (steam.result && game) void qc.invalidateQueries({ queryKey: keys.game(game.id) });
  }, [steam.result, qc, game?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    if (filled || !detail.data) return;
    setFilled(true);
    const current = playthrough ?? detail.data.playthroughs.find((p) => p.active);
    if (!current) return;
    if (!playthrough && !storyTyped) story.reset(current.storyMin ?? null);
    if (!playthrough && !namesTyped) setNames(current.playedWith ?? []);
    const before = continuedFrom(current, detail.data.completions);
    if (!before) return;
    setScore((s) => s ?? before.score);
    setRecommend((r) => r ?? before.recommend);
    setNotes((n) => n || (before.notes ?? ""));
    setCarried({ hundred: before.hundredPercent === true });
    if (!startTyped && before.startedOn) setStarted(before.startedOn);
  }, [detail.data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mastered starts ticked when every achievement is unlocked. A run carried on for 100% keeps it when there are none to check.
  const synced = steam.result?.achievements;
  const list = detail.data?.achievements ?? [];
  const ach = synced?.total ? { unlocked: synced.unlockedTotal, all: synced.total } : { unlocked: list.filter((a) => a.status === "Unlocked").length, all: list.length };
  const allDone = ach.all > 0 && ach.unlocked === ach.all;
  const hundred = hundredTyped ?? (allDone || (carried !== null && (carried.hundred || ach.all === 0)));
  const target = (playthrough ?? detail.data?.playthroughs.find((p) => p.active))?.target;
  const stillLocked = target === "100%" && ach.all > 0 && !allDone;

  // Steam time from before the run, when the hours here hold it (the window filled them in with the run's time).
  const runPt = detail.data?.playthroughs.find((p) => (playthrough ? p.id === playthrough.id : p.active));
  const earlier = detail.data && runPt ? earlierMin(runPt, detail.data.game, detail.data.playthroughs, detail.data.completions) : null;
  const holdsEarlier = !!runPt && (playedMin !== undefined || (minutes ?? 0) > runPt.playedMin - runPt.clockStartMin);
  const leaveOut = async (amount: number) => {
    if (!game || !runPt) return;
    const r = await run(() => actions.leaveOutEarlier(runPt.id), leftOutText(amount, game.title));
    if (!r) return;
    const min = r.playedMin - r.clockStartMin;
    setLeftOut({ result, min });
    if (!hoursTyped) played.reset(min);
    if (!storyTyped) story.reset(r.storyMin);
  };

  const storyBad = storyProblem({ storyOn: null, storyMin: story.minutes ?? null, startedOn: null, completedOn: date, playedMin: minutes ?? null });
  // Not before the game is read: finishing a carried-on run sooner would clear its earlier score and review.
  const valid = !(game && detail.isPending) && minutes !== undefined && story.minutes !== undefined && !storyBad && !!date && date <= today && !(!!startedOn && startedOn > date);
  const finish = async () => {
    if (!game || !valid || sent.current) return;
    sent.current = true;
    const r = await run(
      () =>
        actions.complete(game.id, {
          startedOn: startedOn || null,
          completedOn: date,
          played: minutes ?? undefined,
          // Left out when never filled in, so the run's own stays; emptied by hand, it is cleared.
          story: storyTyped || story.minutes !== null ? story.minutes : undefined,
          score,
          hundredPercent: hundred,
          recommend,
          notes: notes.trim() || null,
          // Left out when not changed, so the run keeps its own.
          playedWith: namesTyped ? names : undefined,
        }),
      `${game.title} marked complete.`,
      // The toast stays after sharing, so Undo is still there.
      ({ completion }) => ({ label: "Share", keep: true, run: () => openShare({ kind: "game", gameId: game.id, completionId: completion.id }) }),
    );
    if (!r) {
      sent.current = false;
      return;
    }
    onCompleted?.();
    // One quick check over the form, once; people who prefer less motion just get the close.
    if (calm()) return onClose();
    setDone(true);
    timer.current = window.setTimeout(onClose, FLOURISH_MS);
  };

  // The waiting finish goes as soon as Steam has answered. If any of it couldn't be read, you see that and decide.
  useEffect(() => {
    if (!waiting || steam.busy) return;
    setWaiting(false);
    if (result && !describeFinishSync(result, fresh).bad) void finish();
  }, [waiting, steam.busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setPatient(true);
    if (!waiting) return;
    const t = window.setTimeout(() => setPatient(false), PATIENCE_MS);
    return () => window.clearTimeout(t);
  }, [waiting]);

  if (!game) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Mark complete"
      sub={<GameSub game={game} />}
      width={540}
      onSubmit={() => {
        if (done || waiting || !valid) return;
        if (steam.busy) return setWaiting(true);
        void finish();
      }}
      footer={
        <>
          <button
            type="button"
            className="btn left"
            disabled={done}
            onClick={() => {
              onClose();
              editGame(game.id, "play");
            }}
          >
            More details
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          {waiting && !patient ? (
            <button
              type="button"
              className="btn"
              disabled={busy || done}
              onClick={() => {
                setWaiting(false);
                void finish();
              }}
            >
              Finish without waiting
            </button>
          ) : null}
          <button className="btn primary" disabled={busy || done || waiting || !valid}>
            {waiting ? "Syncing…" : "Mark complete"}
          </button>
        </>
      }
    >
      <div className="mc-body" data-done={done || undefined}>
      <FinishSyncLine steam={steam} hours={fresh} inert={done} />
      <div className="form-grid" inert={done}>
        <DayField
          id="sdate"
          label="Started on"
          value={started}
          today={today}
          max={date || today}
          onChange={(day) => {
            setStartTyped(true);
            setStarted(day);
          }}
        />
        <DayField id="cdate" label="Finished on" value={date} today={today} onChange={setDate} />
        <DurationField
          label="Hours played"
          field={{
            ...played,
            setText: (t) => {
              setHoursTyped(true);
              played.setText(t);
            },
          }}
        />
        {hours.offer !== null ? (
          <div className="field mc-use">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setHoursTyped(false);
                played.reset(hours.offer);
              }}
            >
              Use {formatDuration(hours.offer)} from Steam
            </button>
          </div>
        ) : null}
        <DurationField
          label="Story hours"
          placeholder="Optional"
          field={{
            ...story,
            ...(storyBad ? { error: storyBad, echo: storyBad } : {}),
            setText: (t) => {
              setStoryTyped(true);
              story.setText(t);
            },
          }}
        />
        {earlier !== null && holdsEarlier ? <EarlierTime className="span2" minutes={earlier} disabled={busy || done || steam.busy} onLeaveOut={() => void leaveOut(earlier)} /> : null}
        <div className="field span2">
          <ScorePicker labelId="score-l" value={score} onChange={setScore} />
        </div>
        <div className="field">
          <RecommendPicker labelId="rec-l" value={recommend} onChange={setRecommend} />
        </div>
        <div className="field act-check">
          <label className="check">
            <input type="checkbox" checked={hundred} aria-describedby={stillLocked ? "c100-hint" : undefined} onChange={(e) => setHundredTyped(e.target.checked)} /> Mastered (100%)
          </label>
          {stillLocked ? (
            <span className="hint" id="c100-hint">
              {ach.unlocked} of {pluralize(ach.all, "achievement")} unlocked
            </span>
          ) : null}
        </div>
        <NamesField
          names={names}
          onChange={(next) => {
            setNamesTyped(true);
            setNames(next);
          }}
        />
        <div className="field span2">
          <label htmlFor="cnotes">Review</label>
          <textarea id="cnotes" className="txa" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What stood out?" />
        </div>
      </div>
      {done ? (
        <div className="mc-done" role="status">
          <span className="mc-badge" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </span>
          <strong>Marked complete</strong>
          <span>{score != null ? `${game.title}, ${score}/10` : game.title}</span>
        </div>
      ) : null}
      </div>
    </Dialog>
  );
}

/** The line about the Steam sync a finishing window starts with, and "Try again" when it couldn't be read. */
export function FinishSyncLine({ steam, hours, inert }: { steam: ReturnType<typeof useFinishSync>; hours: number | null; inert?: boolean }) {
  const line = steam.busy ? { message: "Getting the latest from Steam…", bad: false } : steam.result ? describeFinishSync(steam.result, hours) : steam.error ? { message: `Couldn't sync with Steam. ${steam.error}`, bad: true } : null;
  if (!steam.on || !line) return null;
  return (
    <div className={`mc-sync${line.bad ? " bad" : ""}${steam.busy ? " is-syncing" : ""}`} inert={inert}>
      <p role="status">
        <Icon icon={line.bad ? TriangleAlert : RefreshCw} />
        <span>{line.message}</span>
      </p>
      {line.bad && !steam.busy ? (
        <button type="button" className="btn sm" onClick={steam.retry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

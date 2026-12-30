import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { continuedFrom, earlierMin, formatDuration, isFirstRun, runTime, storyMinAt } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { keys, useGame } from "../../lib/queries.ts";
import { finishHours, finishMinutes } from "../../lib/steam-sync.ts";
import { hasStory } from "../../lib/story.ts";
import type { Playthrough } from "../../lib/types.ts";
import { DayField } from "../DayField.tsx";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { EarlierTime, leftOutText } from "./EarlierTime.tsx";
import { useFinishSync } from "./finishSync.ts";
import { FinishSyncLine } from "./MarkCompleteDialog.tsx";
import { GameSub, type DialogGame } from "./shared.tsx";

/** How long Save waits for Steam. */
const PATIENCE_MS = 10_000;

/** "Story finished…" for a game being played: the day and the run's time by then. The run stays in Now playing. */
export function StoryDialog({ game: gameNow, playthrough: runNow, today, onClose }: { game: DialogGame; playthrough: Playthrough; today: string; onClose: () => void }) {
  // What the window was opened with: a refresh underneath must not swap the game or the run.
  const [{ game, playthrough }] = useState({ game: gameNow, playthrough: runNow });
  const had = hasStory(playthrough);
  const [date, setDate] = useState(had ? (playthrough.storyOn ?? "") : today);
  const hours = useDurationField(playthrough.storyMin ?? null);
  const [typed, setTyped] = useState(false);
  const [moved, setMoved] = useState(false);
  const [leftOut, setLeftOut] = useState(false);
  const { run, busy } = useRunAction();

  const qc = useQueryClient();
  const steam = useFinishSync(game);
  // The sync can add days and time, which the hours are worked out from.
  useEffect(() => {
    if (steam.result) void qc.invalidateQueries({ queryKey: keys.game(game.id) });
  }, [steam.result, qc, game.id]);
  const [patient, setPatient] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => setPatient(false), PATIENCE_MS);
    return () => window.clearTimeout(t);
  }, []);
  const holding = steam.busy && patient;

  const detail = useGame(game.id).data;
  const pt = detail?.playthroughs.find((p) => p.id === playthrough.id);
  const runMin = detail && pt ? runTime(pt, detail.game.steamPlaytimeMin, isFirstRun(pt, detail.playthroughs, detail.completions)).runMin : null;
  // The run's time as it stood on the chosen day. Null: it can't be told. Undefined: not read yet, or no day to go by.
  const auto = runMin === null || !pt || !date ? undefined : storyMinAt(date, runMin, pt.sessions, pt.lastPlayedOn) || null;
  // Steam time from before the run, which these hours may hold.
  const earlier = detail && pt ? earlierMin(pt, detail.game, detail.playthroughs, detail.completions) : null;
  // A saved story is left alone until its day is changed; typed hours always are.
  const kept = typed || (had && !moved);
  useEffect(() => {
    if (!kept && auto !== undefined && auto !== hours.minutes) hours.reset(auto);
  }, [auto, kept]); // eslint-disable-line react-hooks/exhaustive-deps
  const offer = typed ? finishHours({ touched: true, current: hours.minutes, fresh: auto ?? null, steamMin: null }).offer : null;
  // A saved story of your own, short of the earlier time, stays as it is: nothing to say about it.
  const ownStory = had && !moved && !typed && hours.minutes !== auto && (hours.minutes ?? 0) <= (runMin ?? 0) - (earlier ?? 0);
  const leaveOut = async (minutes: number) => {
    const r = await run(() => actions.leaveOutEarlier(playthrough.id), leftOutText(minutes, game.title));
    if (!r) return;
    setLeftOut(true);
    // A saved story shows what the run has now. Others are worked out again above; typed hours stay.
    if (had && !moved && !typed) hours.reset(r.storyMin);
  };
  // A run carried on from a finished game keeps its story day, so there is nothing to remove.
  const carried = !!(pt && detail && continuedFrom(pt, detail.completions));

  const changed = date !== (playthrough.storyOn ?? "");
  const early = changed && !!date && !!playthrough.startedOn && date < playthrough.startedOn;
  const valid = !early && !(changed && date > today) && hours.minutes !== undefined && (!!date || hours.minutes !== null);
  const save = async (body: { storyOn: string | null; storyMin: number | null }, message: string) => {
    if (await run(() => actions.setStory(playthrough.id, body), message)) onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={had ? "Edit story time" : "Story finished"}
      sub={<GameSub game={game} />}
      width={540}
      onSubmit={() => {
        if (valid && !holding && !busy) void save({ storyOn: date || null, storyMin: hours.minutes ?? null }, had ? `Story time of ${game.title} updated.` : `Story finished in ${game.title}.`);
      }}
      footer={
        <>
          {had && !carried ? (
            <button type="button" className="btn left" disabled={busy} onClick={() => void save({ storyOn: null, storyMin: null }, `Story time of ${game.title} removed.`)}>
              Remove story time
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || holding || !valid}>
            {holding ? "Syncing…" : "Save"}
          </button>
        </>
      }
    >
      <div className="mc-body">
        {/* The sync's own figure is from before anything was left out. */}
        <FinishSyncLine steam={steam} hours={steam.result ? (leftOut ? runMin : finishMinutes(steam.result, true)) : null} />
        <div className="form-grid">
          <DayField
            id="storydate"
            label="Finished the story on"
            value={date}
            today={today}
            stored={playthrough.storyOn ?? undefined}
            onChange={(day) => {
              setMoved(true);
              setDate(day);
            }}
          />
          <DurationField
            label="Story hours"
            field={{
              ...hours,
              setText: (t) => {
                setTyped(true);
                hours.setText(t);
              },
            }}
          />
          {offer !== null ? (
            <div className="field mc-use">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setTyped(false);
                  setMoved(true);
                  hours.reset(offer);
                }}
              >
                Use {formatDuration(offer)}
              </button>
            </div>
          ) : null}
          {earlier !== null && !ownStory ? <EarlierTime className="span2" minutes={earlier} disabled={busy || steam.busy} onLeaveOut={() => void leaveOut(earlier)} /> : null}
        </div>
        {early ? (
          <p className="hint bad" role="alert">
            The story can't be finished before the start date.
          </p>
        ) : null}
        {auto === null && hours.minutes === null ? <p className="hint">Hours on that day can't be worked out. Type them if you know them.</p> : null}
      </div>
    </Dialog>
  );
}

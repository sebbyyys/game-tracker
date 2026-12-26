import { buildRuns, continuableRun, defaultStartMode, formatDuration } from "@gt/core";
import { useState } from "react";
import { actions, useRunAction, withCue } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { undoActivity, useGame } from "../../lib/queries.ts";
import { DayField } from "../DayField.tsx";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { GameSub, type DialogGame } from "./shared.tsx";
import { WaitingRow, waitingBeside } from "./WaitingRow.tsx";
import "../../styles/log-time.css";

/**
 * "Log time" on a game that hasn't been started: it moves to Now playing (continuing its last run where Start playing would)
 * and the time goes on that run. One Undo takes both back.
 */
export function StartAndLogDialog({ game, onClose, day: opened }: { game: DialogGame; onClose: () => void; /** The day to start with (the calendar's). */ day?: string }) {
  const today = new Date().toLocaleDateString("sv");
  const [day, setDay] = useState(opened ?? today);
  const time = useDurationField(null);
  const detail = useGame(game.id).data;
  const { run, busy } = useRunAction();
  const ready = !!detail && time.minutes != null && time.minutes > 0 && !!day && day <= today;
  // Time a tracker saw before this start: it goes on the run too, except on the day being typed.
  const waiting = detail?.waitingTime ?? null;
  const [take, setTake] = useState(true);
  const adding = take && waiting ? waitingBeside(waiting, day) : null;
  const from = waiting && adding?.minutes ? ` with ${formatDuration(adding.minutes)} from ${waiting.source}` : "";

  const startAndLog = async (minutes: number) => {
    const runs = buildRuns(detail!.game, detail!.playthroughs, detail!.completions);
    const mode = runs.length === 0 ? undefined : continuableRun(runs) ? defaultStartMode(runs, today) : "new";
    const first = adding?.days[0]?.date;
    const started = await actions.start(game.id, {
      target: "Main",
      platform: detail!.game.platform,
      mode,
      startedOn: mode === "continue" ? undefined : first && first < day ? first : day,
      ...(waiting ? (take ? { skipWaitingDay: day } : { waitingTime: false }) : {}),
    });
    try {
      const logged = await actions.addSession(started.result.playthrough.id, minutes, day);
      return { ...logged, thenUndo: [started.activityId] };
    } catch (e) {
      await undoActivity(started.activityId); // nothing half done: the game goes back
      throw e;
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Log time"
      sub={<GameSub game={game} />}
      width={420}
      onSubmit={async () => {
        const minutes = time.minutes;
        if (!ready || minutes == null) return;
        if (await run(() => withCue(["start", "log"], () => startAndLog(minutes)), `Logged ${formatDuration(minutes)}. ${game.title} moved to Now playing${from}.`)) onClose();
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !ready}>
            Log time
          </button>
        </>
      }
    >
      <div className="form-grid">
        <DayField id="sl-day" label="Day played" value={day} today={today} onChange={setDay} />
        <DurationField label="How long" field={time} placeholder="e.g. 1h 30m" autoFocus />
        {waiting ? <WaitingRow waiting={waiting} checked={take} onChange={setTake} today={today} loggedDay={day} /> : null}
        <p className="hint span2">This also moves the game to Now playing.</p>
      </div>
    </Dialog>
  );
}

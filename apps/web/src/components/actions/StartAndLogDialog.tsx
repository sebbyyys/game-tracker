import { buildRuns, continuableRun, defaultStartMode, formatDuration } from "@gt/core";
import { useState } from "react";
import { actions, useRunAction, withCue } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { undoActivity, useGame } from "../../lib/queries.ts";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { GameSub, type DialogGame } from "./shared.tsx";
import "../../styles/log-time.css";

/**
 * "Log time" on a game that hasn't been started: it moves to Now playing (continuing its last run where Start playing would)
 * and the time goes on that run. One Undo takes both back.
 */
export function StartAndLogDialog({ game, onClose }: { game: DialogGame; onClose: () => void }) {
  const today = new Date().toLocaleDateString("sv");
  const [day, setDay] = useState(today);
  const time = useDurationField(null);
  const detail = useGame(game.id).data;
  const { run, busy } = useRunAction();
  const ready = !!detail && time.minutes != null && time.minutes > 0 && !!day && day <= today;

  const startAndLog = async (minutes: number) => {
    const runs = buildRuns(detail!.game, detail!.playthroughs, detail!.completions);
    const mode = runs.length === 0 ? undefined : continuableRun(runs) ? defaultStartMode(runs, today) : "new";
    const started = await actions.start(game.id, { target: "Main", platform: detail!.game.platform, mode, startedOn: mode === "continue" ? undefined : day });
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
        if (await run(() => withCue(["start", "log"], () => startAndLog(minutes)), `Logged ${formatDuration(minutes)}. ${game.title} moved to Now playing.`)) onClose();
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
        <div className="field">
          <label htmlFor="sl-day">Day played</label>
          <input id="sl-day" type="date" className="inp num" value={day} max={today} onChange={(e) => setDay(e.target.value)} />
        </div>
        <DurationField label="How long" field={time} placeholder="e.g. 1h 30m" autoFocus />
        <p className="hint span2">This also moves the game to Now playing.</p>
      </div>
    </Dialog>
  );
}

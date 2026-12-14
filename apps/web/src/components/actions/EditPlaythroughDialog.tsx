import { useState } from "react";
import { TARGETS, type Target } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import type { Playthrough, ViewGame } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { GameSub, type DialogGame } from "./shared.tsx";

/** Edit target, started on, clock start, played and notes of an active playthrough. */
export function EditPlaythroughDialog({ game, playthrough, today, onClose }: { game: ViewGame; playthrough: Playthrough; today: string; onClose: () => void }) {
  const [target, setTarget] = useState<Target>(playthrough.target);
  const [startedOn, setStartedOn] = useState(playthrough.startedOn ?? "");
  const clock = useDurationField(playthrough.clockStartMin);
  const played = useDurationField(playthrough.playedMin);
  const [notes, setNotes] = useState(playthrough.notes ?? "");
  const { run, busy } = useRunAction();
  const invalid = clock.minutes === undefined || played.minutes === undefined || clock.minutes === null || played.minutes === null;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit playthrough"
      sub={<GameSub game={game} />}
      width={520}
      onSubmit={async () => {
        if (invalid) return;
        const r = await run(
          () =>
            actions.updatePlaythrough(playthrough.id, {
              target,
              startedOn: startedOn || null,
              clockStart: clock.minutes,
              played: played.minutes,
              notes: notes.trim() || null,
            }),
          `Updated ${game.title}.`,
        );
        if (r) onClose();
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || invalid}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="ep-target">Target</label>
          <select id="ep-target" className="sel" value={target} onChange={(e) => setTarget(e.target.value as Target)}>
            {TARGETS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ep-start">Started on</label>
          <input id="ep-start" type="date" className="inp num" value={startedOn} max={today} onChange={(e) => setStartedOn(e.target.value)} />
        </div>
        <DurationField label="Clock start" field={clock} />
        <DurationField label="Played in total" field={played} />
        <div className="field span2">
          <label htmlFor="ep-notes">Notes</label>
          <textarea id="ep-notes" className="txa" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Where you are, what's next" />
          <span className="hint">Clock start is the time already on the game's clock when tracking began. Pace only counts time after it.</span>
        </div>
      </div>
    </Dialog>
  );
}

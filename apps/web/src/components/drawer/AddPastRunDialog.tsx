import { buildRuns, formatDuration, liftedRun, type RunResult } from "@gt/core";
import { useState } from "react";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { statusOf } from "../../lib/nav.ts";
import { DayField } from "../DayField.tsx";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { ScorePicker } from "../editor/controls.tsx";
import { GameSub } from "../actions/shared.tsx";
import type { DrawerData } from "./shared.tsx";
import "../../styles/actions.css";

const ENDS = [
  ["completed", "Finished"],
  ["shelved", "Shelved"],
  ["dropped", "Dropped"],
] as const;

/** A run from before the game was tracked, or one that was missed. The game stays where it is. */
export function AddPastRunDialog({ d, onClose }: { d: DrawerData; onClose: () => void }) {
  const { game, today } = d;
  const [startedOn, setStartedOn] = useState("");
  const [endedOn, setEndedOn] = useState("");
  const [ended, setEnded] = useState<"completed" | RunResult>("completed");
  const time = useDurationField(null);
  const [score, setScore] = useState<number | null>(null);
  const [hundred, setHundred] = useState(false);
  const [name, setName] = useState("");
  const [inSteam, setInSteam] = useState(true);
  const { run, busy } = useRunAction();
  const lifted = liftedRun(game, d.detail.playthroughs, d.detail.completions);
  const liftedLabel = lifted && buildRuns(game, d.detail.playthroughs, d.detail.completions).find((r) => r.playthroughId === lifted.id)?.label;
  const backwards = startedOn && endedOn && startedOn > endedOn ? "This is after the day it ended." : null;
  const ready = !!endedOn && endedOn <= today && (!startedOn || startedOn <= today) && !backwards && time.minutes !== undefined;
  const finished = ended === "completed";

  return (
    <Dialog
      open
      onClose={onClose}
      title="Add a past run"
      sub={<GameSub game={game} />}
      width={460}
      onSubmit={async () => {
        if (!ready || busy) return;
        const body = {
          ended,
          startedOn: startedOn || null,
          endedOn,
          played: time.minutes ?? null,
          name: name.trim() || null,
          ...(finished ? { score, hundredPercent: hundred } : {}),
          ...(lifted ? { inSteamTotal: inSteam } : {}),
        };
        if (await run(() => actions.addPastRun(game.id, body), `Added a past run of ${game.title}.`)) onClose();
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !ready}>
            Add run
          </button>
        </>
      }
    >
      <div className="form-grid">
        <DayField id="pr-start" label="Started on (optional)" value={startedOn} today={today} problem={backwards} onChange={setStartedOn} />
        <DayField id="pr-end" label="Ended on" value={endedOn} today={today} onChange={setEndedOn} />
        <div className="field span2">
          <span className="lbl" id="pr-how">
            How it ended
          </span>
          <div className="seg-ctl lg act-seg" role="group" aria-labelledby="pr-how">
            {ENDS.map(([value, label]) => (
              <button type="button" key={value} aria-pressed={ended === value} onClick={() => setEnded(value)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <DurationField label="Hours (optional)" field={time} placeholder="e.g. 12h" />
        <div className="field">
          <label htmlFor="pr-name">Run name (optional)</label>
          <input id="pr-name" className="inp" value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />
        </div>
        {finished ? (
          <>
            <div className="field span2">
              <ScorePicker labelId="pr-score" value={score} onChange={setScore} />
            </div>
            <div className="field span2 act-check">
              <label className="check">
                <input type="checkbox" checked={hundred} onChange={(e) => setHundred(e.target.checked)} /> Mastered (100%)
              </label>
            </div>
          </>
        ) : null}
        {lifted ? (
          <div className="field span2 act-check">
            <label className="check">
              <input type="checkbox" checked={inSteam} aria-describedby="pr-steam" onChange={(e) => setInSteam(e.target.checked)} /> Steam's {formatDuration(game.steamPlaytimeMin ?? 0)} already includes this run
            </label>
            <span id="pr-steam" className="hint">Ticked, these hours come off {liftedLabel}, so they aren't counted twice.</span>
          </div>
        ) : null}
        <p className="hint span2">
          {game.title} stays in {statusOf(game).label}. This only adds to its history.
        </p>
      </div>
    </Dialog>
  );
}

import { useState } from "react";
import { RECOMMEND, type Recommend } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import type { Game, Playthrough } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";

/** Now playing → Completed: date, hours (pre-filled), score, 100%, recommend, notes. */
export function MarkCompleteDialog({
  game,
  playthrough,
  today,
  onClose,
}: {
  game: Game | null;
  playthrough?: Playthrough | null;
  today: string;
  onClose: () => void;
}) {
  const [date, setDate] = useState(today);
  const played = useDurationField(playthrough?.playedMin ?? null);
  const [score, setScore] = useState<number | null>(null);
  const [hundred, setHundred] = useState(playthrough?.target === "100%");
  const [recommend, setRecommend] = useState<Recommend | null>(null);
  const [notes, setNotes] = useState("");
  const { run, busy } = useRunAction();
  if (!game) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Mark complete"
      sub={game.title}
      width={540}
      onSubmit={async () => {
        if (played.minutes === undefined) return;
        const r = await run(
          () =>
            actions.complete(game.id, {
              completedOn: date,
              played: played.minutes ?? undefined,
              score,
              hundredPercent: hundred,
              recommend,
              notes: notes.trim() || null,
            }),
          `${game.title} marked complete.`,
        );
        if (r) onClose();
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || played.minutes === undefined || !date}>
            Mark complete
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="cdate">Finished on</label>
          <input id="cdate" type="date" className="inp num" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </div>
        <DurationField label="Hours played" field={played} />
        <div className="field span2">
          <span className="lbl" id="score-l">
            Score
          </span>
          <div className="seg-ctl lg" role="group" aria-labelledby="score-l" style={{ marginLeft: 0, alignSelf: "flex-start", flexWrap: "wrap" }}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
              <button type="button" key={n} aria-pressed={score === n} onClick={() => setScore(score === n ? null : n)} className="num" style={{ minWidth: 34 }}>
                {n}
              </button>
            ))}
          </div>
          <span className="hint">Out of 10. Leave empty if you'd rather not score it.</span>
        </div>
        <div className="field">
          <span className="lbl" id="rec-l">
            Recommend
          </span>
          <div className="seg-ctl lg" role="group" aria-labelledby="rec-l" style={{ marginLeft: 0, alignSelf: "flex-start" }}>
            {RECOMMEND.map((r) => (
              <button type="button" key={r} aria-pressed={recommend === r} onClick={() => setRecommend(recommend === r ? null : r)}>
                {r}
              </button>
            ))}
          </div>
        </div>
        <div className="field" style={{ justifyContent: "flex-end" }}>
          <label className="check" style={{ height: 32 }}>
            <input type="checkbox" checked={hundred} onChange={(e) => setHundred(e.target.checked)} /> Finished at 100%
          </label>
        </div>
        <div className="field span2">
          <label htmlFor="cnotes">Notes</label>
          <textarea id="cnotes" className="txa" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What stood out?" />
        </div>
      </div>
    </Dialog>
  );
}

import { useEffect, useRef, useState } from "react";
import { RECOMMEND, type Recommend } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import type { Playthrough } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { GameSub, type DialogGame } from "./shared.tsx";

const FLOURISH_MS = 560;
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Now playing → Completed: date, hours (pre-filled), score, 100%, recommend, notes. */
export function MarkCompleteDialog({
  game,
  playthrough,
  today,
  playedMin,
  onCompleted,
  onClose,
}: {
  game: DialogGame | null;
  playthrough?: Playthrough | null;
  today: string;
  /** Pre-fill the hours (wins over the playthrough's own total). */
  playedMin?: number;
  /** Runs once the game is marked complete, before the dialog closes. */
  onCompleted?: () => void;
  onClose: () => void;
}) {
  const [started, setStarted] = useState(playthrough?.startedOn ?? "");
  const [date, setDate] = useState(today);
  const played = useDurationField(playedMin ?? playthrough?.playedMin ?? null);
  const [score, setScore] = useState<number | null>(null);
  const [hundred, setHundred] = useState(playthrough?.target === "100%");
  const [recommend, setRecommend] = useState<Recommend | null>(null);
  const [notes, setNotes] = useState("");
  const { run, busy } = useRunAction();
  const [done, setDone] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (!game) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Mark complete"
      sub={<GameSub game={game} />}
      width={540}
      onSubmit={async () => {
        if (played.minutes === undefined || done) return;
        const r = await run(
          () =>
            actions.complete(game.id, {
              startedOn: started || null,
              completedOn: date,
              played: played.minutes ?? undefined,
              score,
              hundredPercent: hundred,
              recommend,
              notes: notes.trim() || null,
            }),
          `${game.title} marked complete.`,
        );
        if (!r) return;
        onCompleted?.();
        // One quick check over the form, once; people who prefer less motion just get the close.
        if (calm()) return onClose();
        setDone(true);
        timer.current = window.setTimeout(onClose, FLOURISH_MS);
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || done || played.minutes === undefined || !date || (!!started && started > date)}>
            Mark complete
          </button>
        </>
      }
    >
      <div className="mc-body" data-done={done || undefined}>
      <div className="form-grid" inert={done}>
        <div className="field">
          <label htmlFor="sdate">Started on</label>
          <input id="sdate" type="date" className="inp num" value={started} max={date || today} onChange={(e) => setStarted(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="cdate">Finished on</label>
          <input id="cdate" type="date" className="inp num" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </div>
        <DurationField label="Hours played" field={played} />
        <div className="field span2">
          <span className="lbl" id="score-l">
            Score
          </span>
          <div className="seg-ctl lg act-seg act-score" role="group" aria-labelledby="score-l">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
              <button type="button" key={n} aria-pressed={score === n} onClick={() => setScore(score === n ? null : n)} className="num">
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
          <div className="seg-ctl lg act-seg" role="group" aria-labelledby="rec-l">
            {RECOMMEND.map((r) => (
              <button type="button" key={r} aria-pressed={recommend === r} onClick={() => setRecommend(recommend === r ? null : r)}>
                {r}
              </button>
            ))}
          </div>
        </div>
        <div className="field act-check">
          <label className="check">
            <input type="checkbox" checked={hundred} onChange={(e) => setHundred(e.target.checked)} /> Finished at 100%
          </label>
        </div>
        <div className="field span2">
          <label htmlFor="cnotes">Notes</label>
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

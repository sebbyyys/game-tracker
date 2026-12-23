import { useEffect, useRef, useState } from "react";
import type { Recommend } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import type { Playthrough } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { RecommendPicker, ScorePicker } from "../editor/controls.tsx";
import { useEditGame } from "../editor/store.ts";
import { openShare } from "../share/store.ts";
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
  /** Pre-fill the hours (wins over the run's logged time, which is its total minus the clock at the start). */
  playedMin?: number;
  /** Runs once the game is marked complete, before the dialog closes. */
  onCompleted?: () => void;
  onClose: () => void;
}) {
  const [started, setStarted] = useState(playthrough?.startedOn ?? "");
  const [date, setDate] = useState(today);
  const played = useDurationField(playedMin ?? (playthrough ? Math.max(0, playthrough.playedMin - playthrough.clockStartMin) : null));
  const [score, setScore] = useState<number | null>(null);
  const [hundred, setHundred] = useState(playthrough?.target === "100%");
  const [recommend, setRecommend] = useState<Recommend | null>(null);
  const [notes, setNotes] = useState("");
  const { run, busy } = useRunAction();
  const editGame = useEditGame();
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
          // The toast stays after sharing, so Undo is still there.
          ({ completion }) => ({ label: "Share", keep: true, run: () => openShare({ kind: "game", gameId: game.id, completionId: completion.id }) }),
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
          <ScorePicker labelId="score-l" value={score} onChange={setScore} />
        </div>
        <div className="field">
          <RecommendPicker labelId="rec-l" value={recommend} onChange={setRecommend} />
        </div>
        <div className="field act-check">
          <label className="check">
            <input type="checkbox" checked={hundred} onChange={(e) => setHundred(e.target.checked)} /> Mastered (100%)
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

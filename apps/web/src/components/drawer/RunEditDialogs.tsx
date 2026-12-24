import { useState } from "react";
import { completedBefore, formatDuration, planMerge, planSplit, pluralize, SPLIT_ENDS, splitRange, type Run, type RunEditData, type RunPreview, type SplitChoice, type SplitEnd } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { Dialog } from "../Dialog.tsx";
import { Select } from "../Select.tsx";
import { niceDate, RUN_STATUS_LABEL, type DrawerData } from "./shared.tsx";

const END_LABEL: Record<SplitEnd, string> = { stopped: "Just stopped (no result)", shelved: "Shelved", dropped: "Dropped", completed: "Completed" };

const editData = (d: DrawerData): RunEditData => ({
  game: d.game,
  playthroughs: d.detail.playthroughs,
  completions: d.detail.completions,
  sessions: d.detail.playthroughs.flatMap((p) => p.sessions),
  notes: d.detail.playthroughs.flatMap((p) => p.journal),
  today: d.today,
});

interface Props {
  d: DrawerData;
  run: Run;
  onClose: () => void;
}

/** One run becomes two: pick the day the second starts and see both before saving. */
export function SplitRunDialog({ d, run, onClose }: Props) {
  // Once sent, keep showing what was sent: the refreshed data already has the run split.
  const [sent, setSent] = useState<DrawerData | null>(null);
  const view = sent ?? d;
  const playthroughId = run.playthroughId!;
  const sessions = view.detail.playthroughs.find((p) => p.id === playthroughId)?.sessions ?? [];
  const range = splitRange(sessions, view.today);
  const [date, setDate] = useState(range?.max ?? "");
  const [ended, setEnded] = useState<SplitEnd>("stopped");
  const [completedOn, setCompletedOn] = useState("");
  const { run: act, busy } = useRunAction();
  const choice: SplitChoice = { date, earlier: { ended, completedOn: completedOn || undefined } };
  const plan = planSplit(editData(view), playthroughId, choice);
  const asked = !completedBefore(view.detail.completions, playthroughId, date);
  const lastBefore = sessions.map((s) => s.playedOn).filter((day) => day < date).sort().pop();
  return (
    <Dialog
      open
      onClose={onClose}
      title="Split run"
      sub={`${run.label} of ${view.game.title}`}
      onSubmit={async () => {
        if (!plan.ok || busy) return;
        setSent(d);
        const done = await act(() => actions.splitRun(playthroughId, choice), `${run.label} of ${view.game.title} split in two.`);
        if (done) onClose();
        else setSent(null);
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !plan.ok} aria-describedby={plan.ok ? undefined : "split-why"}>
            Split run
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field span2">
          <label htmlFor="split-on">The second run starts on</label>
          <input id="split-on" type="date" className="inp num" data-autofocus value={date} min={range?.min} max={range?.max} onChange={(e) => setDate(e.target.value)} />
          <span className="hint">Sessions and notes from this day on move to the second run.</span>
        </div>
        {asked ? (
          <div className="field">
            <label htmlFor="split-end">How the first run ended</label>
            <Select id="split-end" value={ended} onChange={(v) => setEnded(v as SplitEnd)} options={SPLIT_ENDS.map((value) => ({ value, label: END_LABEL[value] }))} />
          </div>
        ) : null}
        {asked && ended === "completed" ? (
          <div className="field">
            <label htmlFor="split-done">Completed on</label>
            <input id="split-done" type="date" className="inp num" value={completedOn || (lastBefore ?? "")} max={date || undefined} onChange={(e) => setCompletedOn(e.target.value)} />
          </div>
        ) : null}
      </div>
      <div className="re-preview" aria-live="polite">
        {asked ? null : <p className="re-note">The first run is already completed, so how it ended stays as it is.</p>}
        {plan.ok ? (
          <>
            <ul className="re-list" aria-label="The two runs after the split">
              <PreviewRun p={plan.preview[0]} />
              <PreviewRun p={plan.preview[1]} />
            </ul>
            {plan.untrackedMin > 0 ? <p className="re-note">{formatDuration(plan.untrackedMin)} of this run has no session behind it. That time stays with the first run.</p> : null}
            <TotalNote before={plan.totalBefore} after={plan.totalAfter} />
          </>
        ) : (
          <p className="re-note bad" id="split-why">
            {plan.reason}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** A run and the one before it become one: the result, then confirm. */
export function MergeRunDialog({ d, run, onClose }: Props) {
  const [sent, setSent] = useState<DrawerData | null>(null);
  const view = sent ?? d;
  const playthroughId = run.playthroughId!;
  const { run: act, busy } = useRunAction();
  const plan = planMerge(editData(view), playthroughId);
  return (
    <Dialog
      open
      onClose={onClose}
      title="Merge runs"
      sub={plan.ok ? `${plan.earlierRun.label} and ${plan.laterRun.label} of ${view.game.title}` : view.game.title}
      onSubmit={async () => {
        if (!plan.ok || busy) return;
        setSent(d);
        const done = await act(() => actions.mergeRun(playthroughId), `Two runs of ${view.game.title} merged.`);
        if (done) onClose();
        else setSent(null);
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !plan.ok}>
            Merge runs
          </button>
        </>
      }
    >
      <div className="re-preview">
        {plan.ok ? (
          <>
            <p className="re-note">They become one run. Every session, note and completion is kept, and reviews are joined with the earlier one first.</p>
            <ul className="re-list" aria-label="The merged run">
              <PreviewRun p={plan.preview} />
            </ul>
            <TotalNote before={plan.totalBefore} after={plan.totalAfter} />
          </>
        ) : (
          <p className="re-note bad">{plan.reason}</p>
        )}
      </div>
    </Dialog>
  );
}

function PreviewRun({ p }: { p: RunPreview }) {
  const r = p.run;
  return (
    <li className="re-run">
      <div className="re-top">
        <b>{r.label}</b>
        <span className="rn-badge" data-s={r.status}>
          {RUN_STATUS_LABEL[r.status]}
        </span>
        <span className="re-time num">{formatDuration(r.runMin ?? 0)}</span>
      </div>
      <span className="re-meta num">
        {r.startedOn ? `Started ${niceDate(r.startedOn)}` : "Start date unknown"}
        {r.endedOn ? `, ended ${niceDate(r.endedOn)}` : ""}
      </span>
      <span className="re-meta num">
        {pluralize(p.sessions, "session")}, {pluralize(p.notes, "note")}
      </span>
    </li>
  );
}

/** Only hours you typed on a completion can change the total: say so. */
function TotalNote({ before, after }: { before: number; after: number }) {
  return before === after ? null : (
    <p className="re-note">
      Hours typed on a completion stay as they are, so the runs add up to {formatDuration(after)} instead of {formatDuration(before)}.
    </p>
  );
}

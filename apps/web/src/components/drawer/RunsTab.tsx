import { Pencil } from "lucide-react";
import { useMemo, useState } from "react";
import { buildRuns, formatDuration, type Run, type RunStatus } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import type { Mutation } from "../../lib/api.ts";
import { Icon } from "../ui.tsx";
import { EmptyState } from "../ui.tsx";
import { ScorePicker } from "../editor/controls.tsx";
import "../../styles/runs.css";
import { emptyToNull, niceDate, type DrawerData } from "./shared.tsx";

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  playing: "Playing",
  completed: "Completed",
  mastered: "Mastered",
  dropped: "Dropped",
  shelved: "Shelved",
  stopped: "Stopped",
};

/** Every run of the game, oldest first: name, dates, this run's hours, how it ended, score and review. */
export function RunsTab({ d }: { d: DrawerData }) {
  const runs = useMemo(() => buildRuns(d.game, d.detail.playthroughs, d.detail.completions), [d.game, d.detail.playthroughs, d.detail.completions]);
  if (!runs.length) return <EmptyState title="No runs yet">When you start playing {d.game.title}, each run is listed here with its hours, how it ended and your review.</EmptyState>;
  return (
    <div className="rn-list">
      {runs.map((r) => (
        <RunCard key={r.key} run={r} title={d.game.title} />
      ))}
    </div>
  );
}

function RunCard({ run, title }: { run: Run; title: string }) {
  const { run: act, busy } = useRunAction();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(run.name ?? "");
  const [editing, setEditing] = useState(false);
  const [started, setStarted] = useState(run.startedOn ?? "");
  const [ended, setEnded] = useState(run.endedOn ?? "");
  const [score, setScore] = useState<number | null>(run.score);
  const [review, setReview] = useState(run.review ?? "");
  const finished = run.completionId !== null && (run.status === "completed" || run.status === "mastered");

  async function saveName() {
    setRenaming(false);
    const next = emptyToNull(name);
    if (run.playthroughId === null || next === run.name) return;
    await act(() => actions.updatePlaythrough(run.playthroughId!, { name: next }), next ? `Renamed the run to ${next}.` : "Run name cleared.");
  }

  async function save() {
    const rev = emptyToNull(review);
    const call: (() => Promise<Mutation<unknown>>) | null = finished
      ? () => actions.updateCompletion(run.completionId!, { startedOn: started || null, completedOn: ended || undefined, score, notes: rev })
      : run.playthroughId !== null
        ? () => actions.updatePlaythrough(run.playthroughId!, { startedOn: started || null, review: rev, ...(run.status === "playing" ? {} : { endedOn: ended || null }) })
        : null;
    if (!call) return setEditing(false);
    if ((await act(call, `${run.label} of ${title} updated.`)) !== undefined) setEditing(false);
  }

  return (
    <section className="rn" aria-label={run.label}>
      <div className="rn-h">
        {renaming ? (
          <span className="rn-name">
            <input
              className="inp"
              aria-label={`Name of ${run.label}`}
              value={name}
              maxLength={80}
              placeholder={`Run ${run.number}`}
              autoFocus
              onChange={(e) => setName(e.target.value)}
              onBlur={() => void saveName()}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveName();
                if (e.key === "Escape") {
                  setName(run.name ?? "");
                  setRenaming(false);
                }
              }}
            />
          </span>
        ) : (
          <span className="rn-name">
            <h3>{run.label}</h3>
            {run.playthroughId !== null ? (
              <button type="button" className="ibtn2" aria-label={`Rename ${run.label}`} onClick={() => setRenaming(true)}>
                <Icon icon={Pencil} />
              </button>
            ) : null}
          </span>
        )}
        <span className="rn-badge" data-s={run.status}>
          {RUN_STATUS_LABEL[run.status]}
        </span>
        <span className="rn-time num">{run.runMin == null ? "—" : formatDuration(run.runMin)}</span>
      </div>
      <p className="rn-meta">
        {run.startedOn ? `Started ${niceDate(run.startedOn)}` : "Start date unknown"}
        {run.endedOn ? `, ${run.status === "playing" ? "last played" : "ended"} ${niceDate(run.endedOn)}` : ""}
        {run.clockStartMin > 0 ? <span className="sub">. Replay: {formatDuration(run.clockStartMin)} was already on the clock.</span> : null}
      </p>
      {run.score !== null ? (
        <p className="rn-meta">
          <span className="rn-score num">{run.score}/10</span>
        </p>
      ) : null}
      {!editing && run.review ? <p className="rn-review">{run.review}</p> : null}
      {editing ? (
        <div className="rn-form">
          <div className="field">
            <label htmlFor={`${run.key}-s`}>Started on</label>
            <input id={`${run.key}-s`} type="date" className="inp num" value={started} onChange={(e) => setStarted(e.target.value)} />
          </div>
          {run.status !== "playing" ? (
            <div className="field">
              <label htmlFor={`${run.key}-e`}>{finished ? "Finished on" : "Ended on"}</label>
              <input id={`${run.key}-e`} type="date" className="inp num" value={ended} onChange={(e) => setEnded(e.target.value)} />
            </div>
          ) : null}
          {finished ? (
            <div className="field span2">
              <ScorePicker labelId={`${run.key}-sc`} value={score} onChange={setScore} />
            </div>
          ) : null}
          <div className="field span2">
            <label htmlFor={`${run.key}-r`}>Review</label>
            <textarea id={`${run.key}-r`} className="txa" value={review} onChange={(e) => setReview(e.target.value)} placeholder="What stood out about this run?" />
          </div>
        </div>
      ) : null}
      <div className="rn-act">
        {editing ? (
          <>
            <button type="button" className="btn primary sm" disabled={busy || (!!started && !!ended && started > ended)} onClick={() => void save()}>
              Save run
            </button>
            <button type="button" className="btn sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="btn sm" onClick={() => setEditing(true)}>
            <Icon icon={Pencil} /> Edit run
          </button>
        )}
      </div>
    </section>
  );
}

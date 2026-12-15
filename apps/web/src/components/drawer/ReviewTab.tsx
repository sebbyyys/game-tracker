import { RECOMMEND } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { EmptyState, Stars } from "../ui.tsx";
import { emptyToNull, niceDate, useDraft, type DrawerData } from "./shared.tsx";

export function ReviewTab({ d }: { d: DrawerData }) {
  return d.latest ? <CompletionReview d={d} /> : <GameNotes d={d} />;
}

function CompletionReview({ d }: { d: DrawerData }) {
  const c = d.latest!;
  const { run, busy } = useRunAction();
  const [notes, setNotes] = useDraft(c.notes ?? "");
  const patch = (p: Record<string, unknown>, what: string) => run(() => actions.updateCompletion(c.id, p), `${what} for ${d.game.title} saved.`);
  const dirty = notes !== (c.notes ?? "");
  const earlier = d.detail.completions.filter((x) => x.id !== c.id);
  return (
    <div className="dw-sec">
      <p className="dw-note">Your review of the playthrough finished on {niceDate(c.completedOn)}.</p>
      <div className="field">
        <label htmlFor="rv-started">Started on</label>
        <input
          id="rv-started"
          type="date"
          className="inp num"
          value={c.startedOn ?? ""}
          max={c.completedOn}
          disabled={busy}
          onChange={(e) => void patch({ startedOn: e.target.value || null }, "Start date")}
        />
        <span className="hint">{c.startedOn ? "When you started this playthrough." : "Not set. Add it to see how many days it took."}</span>
      </div>
      <div className="field">
        <span className="lbl" id="rv-score">
          Score
        </span>
        <div className="seg-ctl lg rv-seg" role="group" aria-labelledby="rv-score">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
            <button type="button" key={n} className="num" aria-pressed={c.score === n} disabled={busy} onClick={() => void patch({ score: c.score === n ? null : n }, "Score")}>
              {n}
            </button>
          ))}
        </div>
        <span className="hint ok">
          {c.score == null ? "Not scored. Out of 10." : `${c.score} out of 10`} {d.completed?.row?.ratingLabel ? `· ${d.completed.row.ratingLabel}` : ""} <Stars value={d.completed?.row?.stars} />
        </span>
      </div>
      <div className="field">
        <span className="lbl" id="rv-rec">
          Would you recommend it?
        </span>
        <div className="seg-ctl lg rv-seg" role="group" aria-labelledby="rv-rec">
          {RECOMMEND.map((r) => (
            <button type="button" key={r} aria-pressed={c.recommend === r} disabled={busy} onClick={() => void patch({ recommend: c.recommend === r ? null : r }, "Recommendation")}>
              {r}
            </button>
          ))}
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={!!c.hundredPercent} disabled={busy} onChange={(e) => void patch({ hundredPercent: e.target.checked }, "100% flag")} /> Finished at 100%
      </label>
      <div className="field">
        <label htmlFor="rv-notes">Notes</label>
        <textarea
          id="rv-notes"
          className="txa"
          rows={6}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => dirty && void patch({ notes: emptyToNull(notes) }, "Notes")}
          placeholder="What stood out?"
        />
        <div className="rv-save">
          <button type="button" className="btn" disabled={!dirty || busy} onClick={() => void patch({ notes: emptyToNull(notes) }, "Notes")}>
            Save notes
          </button>
          <span className="hint">{dirty ? "Unsaved changes. Saves when you leave the field." : "Saved."}</span>
        </div>
      </div>
      {earlier.length ? (
        <p className="dw-note">
          {earlier.length} earlier {earlier.length === 1 ? "completion" : "completions"}: {earlier.map((e) => `${niceDate(e.completedOn)}${e.score != null ? ` (${e.score}/10)` : ""}`).join(", ")}.
        </p>
      ) : null}
    </div>
  );
}

function GameNotes({ d }: { d: DrawerData }) {
  const { run, busy } = useRunAction();
  const [notes, setNotes] = useDraft(d.game.notes ?? "");
  const dirty = notes !== (d.game.notes ?? "");
  const save = () => run(() => actions.updateGame(d.game.id, { notes: emptyToNull(notes) }), `Notes for ${d.game.title} saved.`);
  return (
    <div className="dw-sec">
      <EmptyState title="No review yet">The score, recommendation and 100% flag are set when you mark {d.game.title} complete. Until then you can keep notes here.</EmptyState>
      <div className="field">
        <label htmlFor="gn-notes">Game notes</label>
        <textarea id="gn-notes" className="txa" rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => dirty && void save()} placeholder="Why you want to play it, where you left off…" />
        <div className="rv-save">
          <button type="button" className="btn" disabled={!dirty || busy} onClick={() => void save()}>
            Save notes
          </button>
          <span className="hint">{dirty ? "Unsaved changes. Saves when you leave the field." : "Saved."}</span>
        </div>
      </div>
    </div>
  );
}

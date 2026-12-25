import { useId, useState } from "react";
import type { Recommend } from "@gt/core";
import { formatDuration, storyMinAt } from "@gt/core";
import { futureDay } from "../../lib/dates.ts";
import { Stars } from "../ui.tsx";
import { DurationCommit, TextCommit } from "../playing/fields.tsx";
import { RecommendPicker, ScorePicker } from "./controls.tsx";

/** A finished playthrough's fields, the same in the editor (saved one by one) and in Add game (saved together). */
export interface CompletionValues {
  startedOn: string | null;
  completedOn: string;
  playedMin: number | null;
  score: number | null;
  hundredPercent: boolean;
  recommend: Recommend | null;
  notes: string | null;
  storyOn: string | null;
  storyMin: number | null;
}

/** What is wrong between the story fields and the rest, or null. */
export function storyProblem(v: CompletionValues): string | null {
  if (v.storyOn && v.completedOn && v.storyOn > v.completedOn) return "Finish the story on or before the day you finished.";
  if (v.storyOn && v.startedOn && v.storyOn < v.startedOn) return "Finish the story on or after the day you started.";
  if (v.storyMin != null && v.playedMin != null && v.playedMin > 0 && v.storyMin > v.playedMin) return "Story hours can't be more than the hours played.";
  return null;
}

export type CompletionSave = (patch: Partial<CompletionValues>, message: string) => unknown | Promise<unknown>;

export function CompletionFields({
  values: v,
  save,
  title,
  today,
  busy,
  rating,
  run,
}: {
  values: CompletionValues;
  save: CompletionSave;
  title: string;
  today: string;
  busy?: boolean;
  /** The server's rating words and stars for the saved score (editor only). */
  rating?: { label?: string | null; stars?: number | null } | null;
  /** The run behind the completion, when it has sessions: picking a story day offers its time by then. */
  run?: { runMin: number; sessions: readonly { playedOn: string; minutes: number }[] };
}) {
  const uid = useId();
  const [dateErr, setDateErr] = useState<string | null>(null);
  const [startErr, setStartErr] = useState<string | null>(null);
  const [storyErr, setStoryErr] = useState<string | null>(null);
  const storyBad = storyErr ?? storyProblem(v);
  const worked = run && v.storyOn ? storyMinAt(v.storyOn, run.runMin, run.sessions) : null;
  return (
    <div className="form-grid dw-form">
      <div className="field">
        <label htmlFor={`${uid}-started`}>Started on</label>
        <input
          id={`${uid}-started`}
          type="date"
          className="inp num"
          value={v.startedOn ?? ""}
          max={v.completedOn || today}
          disabled={busy}
          aria-invalid={startErr ? true : undefined}
          onChange={(e) => {
            const x = e.target.value;
            if (futureDay(x, today)) return setStartErr(futureDay(x, today));
            if (x && x > v.completedOn) return setStartErr("Start on or before the day you finished.");
            setStartErr(null);
            void save({ startedOn: x || null }, `Start date of ${title} updated.`);
          }}
        />
        <span className="hint bad">{startErr}</span>
      </div>
      <div className="field">
        <label htmlFor={`${uid}-done`}>Finished on</label>
        <input
          id={`${uid}-done`}
          type="date"
          className="inp num"
          value={v.completedOn}
          max={today}
          disabled={busy}
          aria-invalid={dateErr ? true : undefined}
          onChange={(e) => {
            const x = e.target.value;
            if (!x) return;
            if (x > today) return setDateErr("Pick today or an earlier day.");
            if (v.startedOn && v.startedOn > x) return setDateErr("Finish on or after the day you started.");
            setDateErr(null);
            void save({ completedOn: x }, `Finish date of ${title} updated.`);
          }}
        />
        <span className="hint bad">{dateErr}</span>
      </div>
      <DurationCommit
        label="Hours played"
        minutes={v.playedMin}
        allowEmpty
        onSave={async (m) => {
          await save({ playedMin: m }, `Time played on ${title} updated${m == null ? "" : ` to ${formatDuration(m)}`}.`);
          return null;
        }}
      />
      <div className="field act-check">
        <label className="check">
          <input type="checkbox" checked={v.hundredPercent} disabled={busy} onChange={(e) => void save({ hundredPercent: e.target.checked }, `100% flag of ${title} updated.`)} /> Mastered (100%)
        </label>
      </div>
      <div className="field">
        <label htmlFor={`${uid}-story`}>Story finished on</label>
        <input
          id={`${uid}-story`}
          type="date"
          className="inp num"
          value={v.storyOn ?? ""}
          max={v.completedOn || today}
          disabled={busy}
          aria-invalid={storyBad ? true : undefined}
          onChange={(e) => {
            const x = e.target.value;
            if (futureDay(x, today)) return setStoryErr(futureDay(x, today));
            const bad = x ? storyProblem({ ...v, storyOn: x, storyMin: null }) : null;
            setStoryErr(bad);
            if (!bad) void save({ storyOn: x || null }, `Story date of ${title} updated.`);
          }}
        />
        <span className="hint bad">{storyBad}</span>
      </div>
      <div>
        <DurationCommit
          label="Story hours"
          minutes={v.storyMin}
          allowEmpty
          onSave={async (m) => {
            await save({ storyMin: m }, `Story hours of ${title} updated${m == null ? "" : ` to ${formatDuration(m)}`}.`);
            return null;
          }}
        />
        {worked && worked !== v.storyMin ? (
          <button type="button" className="btn sm" disabled={busy} onClick={() => void save({ storyMin: worked }, `Story hours of ${title} updated to ${formatDuration(worked)}.`)}>
            Use {formatDuration(worked)}
          </button>
        ) : null}
      </div>
      <div className="field span2">
        <ScorePicker
          labelId={`${uid}-score`}
          value={v.score}
          disabled={busy}
          onChange={(n) => void save({ score: n }, `Score for ${title} saved.`)}
          hint={
            rating ? (
              <>
                {v.score == null ? "Not scored. Out of 10." : `${v.score} out of 10`} {rating.label ? `· ${rating.label}` : ""} <Stars value={rating.stars} />
              </>
            ) : undefined
          }
        />
      </div>
      <div className="field span2">
        <RecommendPicker labelId={`${uid}-rec`} value={v.recommend} disabled={busy} onChange={(r) => void save({ recommend: r }, `Recommendation for ${title} saved.`)} />
      </div>
      <div className="span2">
        <TextCommit
          label="Review notes"
          value={v.notes ?? ""}
          multiline
          placeholder="What stood out?"
          onSave={async (n) => {
            await save({ notes: n }, `Notes for ${title} saved.`);
            return null;
          }}
        />
      </div>
    </div>
  );
}

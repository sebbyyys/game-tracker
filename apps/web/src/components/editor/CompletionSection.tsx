import { useId, useState } from "react";
import type { Recommend } from "@gt/core";
import { formatDuration } from "@gt/core";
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
}

export type CompletionSave = (patch: Partial<CompletionValues>, message: string) => unknown | Promise<unknown>;

export function CompletionFields({
  values: v,
  save,
  title,
  today,
  busy,
  rating,
}: {
  values: CompletionValues;
  save: CompletionSave;
  title: string;
  today: string;
  busy?: boolean;
  /** The server's rating words and stars for the saved score (editor only). */
  rating?: { label?: string | null; stars?: number | null } | null;
}) {
  const uid = useId();
  const [dateErr, setDateErr] = useState<string | null>(null);
  const [startErr, setStartErr] = useState<string | null>(null);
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

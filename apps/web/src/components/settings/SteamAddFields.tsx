/** Purchase dates from Steam: what you fill in to add a game you don't track from a "Not matched" row. */
import { cleanLicenceName, parseOptionalDuration, stripLicenceEdition, type LicenceAddStatus } from "@gt/core";
import { ScorePicker } from "../editor/controls.tsx";
import { TextField } from "../editor/fields.tsx";
import type { SelectOption } from "../Select.tsx";
import { shortDate } from "../../lib/dates.ts";

export interface AddDraft {
  /** "no" is "Don't add", where every row starts. */
  status: LicenceAddStatus | "no";
  /** Unset until you edit it: the licence name without its edition. */
  title?: string;
  /** Unset until you edit it: today. */
  startedOn?: string;
  completedOn: string;
  score: number | null;
  /** As typed, such as "12h 30m". */
  hours: string;
}

export const NO_ADD: AddDraft = { status: "no", completedOn: "", score: null, hours: "" };

export const ADD_OPTIONS: SelectOption[] = [
  { value: "no", label: "Don't add" },
  { value: "backlog", label: "Backlog" },
  { value: "playing", label: "Now playing" },
  { value: "completed", label: "Completed" },
];

export const addTitle = (licence: string, d: AddDraft) => d.title ?? stripLicenceEdition(cleanLicenceName(licence));

/** What stops the dates or hours of a row being saved; all null when nothing does. */
export function addProblems(d: AddDraft, today: string) {
  const late = (day: string | undefined) => (day && day > today ? "Pick today or an earlier day." : null);
  const hours = d.status === "completed" ? parseOptionalDuration(d.hours) : null;
  const afterFinish = d.status === "completed" && !!d.startedOn && !!d.completedOn && d.startedOn > d.completedOn;
  return {
    started: d.status === "playing" || d.status === "completed" ? (late(d.startedOn) ?? (afterFinish ? "Start on or before the day you finished." : null)) : null,
    finished: d.status !== "completed" ? null : d.completedOn ? late(d.completedOn) : "Required.",
    hours: hours && !hours.ok ? hours.error : null,
  };
}

/** The game as the server takes it. `date` is the licence date. */
export function addBody(licence: string, date: string, d: AddDraft & { status: LicenceAddStatus }, today: string) {
  const hours = parseOptionalDuration(d.hours);
  return {
    title: addTitle(licence, d).trim(),
    date,
    status: d.status,
    ...(d.status === "playing" ? { startedOn: d.startedOn || today } : null),
    ...(d.status === "completed" ? { ...(d.startedOn ? { startedOn: d.startedOn } : null), completedOn: d.completedOn, score: d.score, playedMin: hours.ok ? hours.minutes : null } : null),
  };
}

export function AddFields({ id, date, licence, draft, titleProblem, today, onChange }: { id: string; date: string; licence: string; draft: AddDraft; titleProblem: string | null; today: string; onChange: (patch: Partial<AddDraft>) => void }) {
  const bad = addProblems(draft, today);
  return (
    <div className="sd-add form-grid" role="group" aria-label={`Adding ${licence}`}>
      <TextField id={`${id}-title`} label="Title" span live value={addTitle(licence, draft)} validate={() => titleProblem} onSave={(title) => onChange({ title })} />
      <p className="sd-got span2">Got it on: {shortDate(date)}</p>
      {draft.status === "playing" ? (
        <TextField id={`${id}-started`} label="Started on" type="date" max={today} live value={draft.startedOn ?? today} validate={() => bad.started} onSave={(startedOn) => onChange({ startedOn })} />
      ) : null}
      {draft.status === "completed" ? (
        <>
          <TextField id={`${id}-started`} label="Started on (optional)" type="date" max={today} live value={draft.startedOn ?? ""} validate={() => bad.started} onSave={(startedOn) => onChange({ startedOn })} />
          <TextField id={`${id}-finished`} label="Finished on" type="date" max={today} live value={draft.completedOn} validate={() => bad.finished} onSave={(completedOn) => onChange({ completedOn })} />
          <TextField id={`${id}-hours`} label="Hours played (optional)" live value={draft.hours} validate={() => bad.hours} onSave={(hours) => onChange({ hours })} />
          <div className="field span2">
            <ScorePicker labelId={`${id}-score`} value={draft.score} onChange={(score) => onChange({ score })} />
          </div>
        </>
      ) : null}
    </div>
  );
}

import { futureDay } from "../lib/dates.ts";

/** A started, finished or played date in a form. A day typed after today says why it isn't taken, as Add game does. */
export function DayField({
  id,
  label,
  value,
  today,
  stored,
  max = today,
  problem = null,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  today: string;
  /** The day already saved, which is left alone. */
  stored?: string;
  max?: string;
  /** What else is wrong with the day, from the form around it. */
  problem?: string | null;
  onChange: (day: string) => void;
}) {
  const err = (value === stored ? null : futureDay(value, today)) ?? problem;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="date" className="inp num" value={value} max={max} aria-invalid={err ? true : undefined} aria-describedby={err ? `${id}-err` : undefined} onChange={(e) => onChange(e.target.value)} />
      {err ? (
        <span id={`${id}-err`} className="hint bad" role="alert">
          {err}
        </span>
      ) : null}
    </div>
  );
}

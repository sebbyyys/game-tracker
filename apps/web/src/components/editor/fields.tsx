import { useEffect, useRef, useState } from "react";
import { useDurationField } from "../../lib/duration-field.ts";
import { Combobox } from "../Combobox.tsx";
import { DurationField } from "../DurationField.tsx";
import { Select } from "../Select.tsx";
import { useDraft } from "../drawer/shared.tsx";

/** The saved-on-blur field components every part of the game editor shares. Each hands its value to `onSave` when you leave it. */
export function TextField({
  id,
  label,
  value,
  onSave,
  span,
  numeric,
  multiline,
  type = "text",
  list,
  max,
  required,
  validate,
  live,
}: {
  id: string;
  label: string;
  value: string;
  onSave: (v: string) => unknown;
  span?: boolean;
  numeric?: boolean;
  multiline?: boolean;
  type?: string;
  list?: string[];
  max?: string;
  required?: boolean;
  validate?: (v: string) => string | null;
  /** Hand every keystroke to `onSave` (the value is the form's own state) instead of saving when you leave the field. For a form that is submitted as a whole. */
  live?: boolean;
}) {
  const [saved, setSaved] = useDraft(value);
  // Always the newest text: a pick from the list sets it and blurs in the same event, before React has re-rendered.
  const latest = useRef(saved);
  const draft = live ? value : saved;
  const setDraft = (v: string) => {
    latest.current = v;
    if (live) void onSave(v);
    else setSaved(v);
  };
  useEffect(() => {
    latest.current = saved;
  }, [saved]);
  const err = validate ? validate(draft.trim()) : required && !draft.trim() ? "Required." : null;
  const commit = () => {
    if (live) return;
    const v = latest.current.trim();
    if (validate ? validate(v) : required && !v) return setSaved(value);
    if (v !== value) void onSave(v);
  };
  const common = {
    id: `df-${id}`,
    value: draft,
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setDraft(e.target.value),
    onBlur: commit,
    "aria-invalid": err ? true : undefined,
    "aria-describedby": `df-${id}-h`,
  } as const;
  return (
    <div className={`field${span ? " span2" : ""}`}>
      <label htmlFor={`df-${id}`}>{label}</label>
      {multiline ? (
        <textarea className="txa" rows={4} {...common} />
      ) : list ? (
        <Combobox
          id={`df-${id}`}
          value={draft}
          onChange={setDraft}
          options={list}
          onBlur={commit}
          blurOnPick
          describedBy={`df-${id}-h`}
          invalid={!!err}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), e.preventDefault())}
        />
      ) : (
        <input
          className={`inp${numeric ? " num" : ""}`}
          type={type}
          max={max}
          inputMode={numeric ? "numeric" : undefined}
          autoComplete="off"
          {...common}
          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), e.preventDefault())}
        />
      )}
      <span id={`df-${id}-h`} className="hint bad">
        {err}
      </span>
    </div>
  );
}

export function SelectField({ id, label, value, options, labels, onSave }: { id: string; label: string; value: string; options: string[]; labels?: Record<string, string>; onSave: (v: string) => unknown }) {
  return (
    <div className="field">
      <label htmlFor={`df-${id}`}>{label}</label>
      <Select id={`df-${id}`} value={value} onChange={(v) => void onSave(v)} options={options.map((o) => ({ value: o, label: labels?.[o] ?? o }))} />
      <span className="hint" />
    </div>
  );
}

export function DurationEdit({ label, minutes, onSave }: { label: string; minutes: number | null; onSave: (m: number | null) => unknown }) {
  const field = useDurationField(minutes);
  useEffect(() => field.reset(minutes), [minutes]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div
      onBlur={() => {
        if (field.minutes === undefined) return field.reset(minutes);
        if (field.minutes !== minutes) void onSave(field.minutes);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), (e.target as HTMLElement).blur())}
    >
      <DurationField label={label} field={field} />
    </div>
  );
}


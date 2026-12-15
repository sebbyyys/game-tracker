import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { formatDuration, parseOptionalDuration } from "@gt/core";

/** Save result for a field: null when saved, otherwise a short plain message shown under the field. */
export type SaveResult = string | null;

/**
 * A duration field that saves on blur or Enter. Invalid text shows a message and nothing is saved.
 * Escape puts the saved value back. While you are not typing, it follows the saved value.
 */
export function DurationCommit({
  label,
  minutes,
  onSave,
  hint,
  allowEmpty = false,
  placeholder = "e.g. 1h 30m",
  className = "",
}: {
  className?: string;
  label: string;
  minutes: number | null;
  onSave: (minutes: number | null) => Promise<SaveResult>;
  hint?: ReactNode;
  allowEmpty?: boolean;
  placeholder?: string;
}) {
  const id = useId();
  const show = (m: number | null) => (m == null ? "" : formatDuration(m));
  const [text, setText] = useState(show(minutes));
  const [err, setErr] = useState<string | null>(null);
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) {
      setText(show(minutes));
      setErr(null);
    }
  }, [minutes]);
  const commit = async () => {
    typing.current = false;
    const p = parseOptionalDuration(text);
    if (!p.ok) return setErr(p.error);
    if (p.minutes == null && !allowEmpty) return setErr("Enter a time, like 3h 15m.");
    if (p.minutes === minutes) {
      setErr(null);
      return setText(show(minutes));
    }
    const msg = await onSave(p.minutes);
    setErr(msg);
  };
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="inp num"
        value={text}
        placeholder={placeholder}
        autoComplete="off"
        inputMode="text"
        aria-invalid={err ? true : undefined}
        aria-describedby={`${id}-h`}
        onFocus={() => (typing.current = true)}
        onChange={(e) => {
          typing.current = true;
          setText(e.target.value);
          setErr(null);
        }}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void commit();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            typing.current = false;
            setText(show(minutes));
            setErr(null);
          }
        }}
      />
      <span id={`${id}-h`} className={`hint${err ? " bad" : ""}`} aria-live="polite">
        {err ?? hint}
      </span>
    </div>
  );
}

/** A text field (or textarea) that saves on blur, and on Enter for a single line. Escape puts the saved value back. */
export function TextCommit({
  label,
  value,
  onSave,
  multiline = false,
  placeholder,
  hint,
  className = "",
}: {
  className?: string;
  label: string;
  value: string;
  onSave: (v: string | null) => Promise<SaveResult>;
  multiline?: boolean;
  placeholder?: string;
  hint?: ReactNode;
}) {
  const id = useId();
  const [text, setText] = useState(value);
  const [err, setErr] = useState<string | null>(null);
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) setText(value);
  }, [value]);
  const commit = async () => {
    typing.current = false;
    const next = text.trim();
    if (next === value.trim()) return setText(value);
    setErr(await onSave(next || null));
  };
  const common = {
    id,
    value: text,
    placeholder,
    "aria-describedby": `${id}-h`,
    "aria-invalid": err ? (true as const) : undefined,
    onFocus: () => (typing.current = true),
    onChange: (e: { target: { value: string } }) => {
      typing.current = true;
      setText(e.target.value);
      setErr(null);
    },
    onBlur: () => void commit(),
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      typing.current = false;
      setText(value);
      setErr(null);
    } else if (e.key === "Enter" && (!multiline || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      (e.target as HTMLElement).blur();
    }
  };
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      {multiline ? <textarea className="txa" rows={3} {...common} onKeyDown={keys} /> : <input className="inp" autoComplete="off" {...common} onKeyDown={keys} />}
      <span id={`${id}-h`} className={`hint${err ? " bad" : ""}`} aria-live="polite">
        {err ?? hint}
      </span>
    </div>
  );
}

/** A switch (checkbox with role switch) that saves as soon as it is flipped. */
export function Switch({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="check pl-switch">
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

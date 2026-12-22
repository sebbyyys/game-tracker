import { useId } from "react";
import type { useDurationField } from "../lib/duration-field.ts";
import { useSmallScreen } from "../lib/use-media.ts";

/**
 * Text input for durations. Accepts 23h 50m / 23h / 50m / 23:50 / 23.5 and echoes what it understood
 * ("= 23h 50m") or the parser's hint while typing.
 */
export function DurationField({
  label,
  field,
  placeholder = "e.g. 1h 30m",
  autoFocus,
  name,
}: {
  label: string;
  field: ReturnType<typeof useDurationField>;
  placeholder?: string;
  autoFocus?: boolean;
  name?: string;
}) {
  const id = useId();
  const small = useSmallScreen();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={name}
        className="inp num"
        value={field.text}
        onChange={(e) => field.setText(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        inputMode="text"
        autoFocus={autoFocus}
        // On a phone this field wins over an earlier one in the same dialog (Dialog.tsx), so you can type at once.
        data-autofocus={autoFocus && small ? true : undefined}
        aria-invalid={field.error ? true : undefined}
        aria-describedby={`${id}-h`}
      />
      <span id={`${id}-h`} className={`hint ${field.error ? "bad" : "ok"}`} aria-live="polite">
        {field.echo}
      </span>
    </div>
  );
}

import { useMemo, useState } from "react";
import { formatDuration, parseOptionalDuration } from "@gt/core";

/**
 * State for a duration text field. Accepts "23h 50m", "23h", "50m", "23:50" or "23.5" (hours),
 * and exposes what it understood so the field can echo it back while typing ("= 23h 50m").
 */
export function useDurationField(initialMinutes: number | null = null) {
  const [text, setText] = useState(initialMinutes == null ? "" : formatDuration(initialMinutes));
  const parsed = useMemo(() => parseOptionalDuration(text), [text]);
  return {
    text,
    setText,
    /** Minutes, null when empty, undefined when invalid. */
    minutes: parsed.ok ? parsed.minutes : undefined,
    error: parsed.ok ? null : parsed.error,
    /** Feedback line: "= 23h 50m" (or the error), empty when blank. */
    echo: !parsed.ok ? parsed.error : parsed.minutes == null ? "" : `= ${formatDuration(parsed.minutes)}`,
    reset: (m: number | null = null) => setText(m == null ? "" : formatDuration(m)),
  };
}

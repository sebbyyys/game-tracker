import { Check, Plus } from "lucide-react";
import { useState } from "react";
import { parseDuration } from "@gt/core";
import { actions, addedText, useRunAction } from "../../lib/actions.ts";
import { lookOf } from "../../lib/looks.ts";
import { useSmallScreen } from "../../lib/use-media.ts";
import { useStyle } from "../../lib/theme.ts";
import { Icon } from "../ui.tsx";
import { LogTimeDialog } from "./LogTimeDialog.tsx";

const PRESETS = [
  { label: "+30m", minutes: 30 },
  { label: "+1h", minutes: 60 },
  { label: "+2h", minutes: 120 },
];

/**
 * "+ time" quick logging for a playthrough: +30m / +1h / +2h / Custom.
 * Must sit inside a `.chips` grid area (np-row) or any flex container.
 * Looks without quick-add buttons, and every look on a phone, get one "Log time" button that opens the typed dialog.
 */
export function AddTime({ playthroughId, title, compact, startOpen, onDone }: { playthroughId: number; title: string; compact?: boolean; startOpen?: boolean; onDone?: () => void }) {
  const { run, busy } = useRunAction();
  const [open, setOpen] = useState(!!startOpen);
  const [custom, setCustom] = useState<string | null>(null);
  const parsed = custom ? parseDuration(custom) : null;
  const { quickAdd } = lookOf(useStyle());
  const small = useSmallScreen();
  const [typing, setTyping] = useState(false);

  const log = async (minutes: number) => {
    const r = await run(() => actions.addSession(playthroughId, minutes), addedText(minutes, title));
    if (r) {
      setOpen(false);
      setCustom(null);
      onDone?.();
    }
  };

  if (!quickAdd || small) {
    return (
      <>
        <button type="button" className="btn" onClick={() => setTyping(true)}>
          <Icon icon={Plus} /> Log time
        </button>
        {typing ? <LogTimeDialog playthroughId={playthroughId} title={title} onClose={() => (setTyping(false), onDone?.())} /> : null}
      </>
    );
  }

  if (custom !== null) {
    return (
      <form
        className="custom-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (parsed?.ok && parsed.minutes > 0) void log(parsed.minutes);
        }}
      >
        <input
          autoFocus
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setCustom(null)}
          placeholder="1h 30m"
          aria-label={`Time to add to ${title}`}
          aria-invalid={custom !== "" && !parsed?.ok ? true : undefined}
          title={parsed && !parsed.ok ? parsed.error : undefined}
        />
        <button className="chip primary" disabled={busy || !parsed?.ok || parsed.minutes <= 0} aria-label="Log time">
          <Icon icon={Check} />
          {parsed?.ok && parsed.minutes > 0 ? `Add ${custom.trim()}` : "Add"}
        </button>
        <button type="button" className="chip soft" onClick={() => setCustom(null)}>
          Cancel
        </button>
      </form>
    );
  }

  return (
    <div className={`chips${open ? " open" : ""}`} style={compact ? { gridArea: "auto" } : undefined}>
      <button className="chip addtime" onClick={() => setOpen(true)} aria-expanded={open}>
        <Icon icon={Plus} /> Add time
      </button>
      <div className="chip-set" role="group" aria-label={`Add time to ${title}`}>
        {PRESETS.map((p) => (
          <button key={p.label} className="chip" disabled={busy} onClick={() => void log(p.minutes)} aria-label={`Add ${p.label.slice(1)} to ${title}`}>
            {p.label}
          </button>
        ))}
        <button className="chip soft" onClick={() => setCustom("")}>
          Custom
        </button>
      </div>
    </div>
  );
}

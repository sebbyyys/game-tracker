import { useLayoutEffect, useRef, useState } from "react";
import { weekSentence } from "@gt/core";
import { sessionsFrom } from "../../lib/prefetch.ts";
import { useSessions, useStats } from "../../lib/queries.ts";
import { useOpenGame } from "../../router.tsx";

/** The height the line took last time, kept so the page doesn't move while it loads. */
const HEIGHT_KEY = "gt.dashboard.weekline";
function lastHeight(): number | null {
  try {
    const v = localStorage.getItem(HEIGHT_KEY);
    return v === null ? null : Number(v) || 0;
  } catch {
    return null;
  }
}

/** One plain sentence about the week, under the Dashboard title. The games it names open the game. */
export function WeekLine({ today }: { today: string }) {
  const sessions = useSessions({ from: sessionsFrom(today) });
  const stats = useStats();
  const open = useOpenGame();
  const ref = useRef<HTMLParagraphElement>(null);
  const [held] = useState(lastHeight);
  const ready = !!sessions.data && !!stats.data;
  const parts = sessions.data && stats.data ? weekSentence(sessions.data, stats.data.recentCompletions, today) : null;
  useLayoutEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(HEIGHT_KEY, String(ref.current?.offsetHeight ?? 0));
    } catch {
      /* storage blocked: one line is held next time */
    }
  });
  if (sessions.isError || stats.isError) return null;
  if (!ready) return held === 0 ? null : <p className="week-line" aria-hidden="true" style={{ minHeight: held ?? "1lh" }} />;
  if (!parts) return null;
  return (
    <p ref={ref} className="week-line">
      {parts.map((part, i) => {
        if (typeof part === "string") return typeof parts[i - 1] === "object" ? part.replace(/^[.,]/, "") : part;
        // The comma or full stop after a name never wraps onto a line by itself.
        const next = parts[i + 1];
        return (
          <span key={i} className="wl-name">
            <button type="button" data-game-id={part.id} onClick={() => open(part.id)}>{part.title}</button>
            {typeof next === "string" ? /^[.,]/.exec(next)?.[0] : null}
          </span>
        );
      })}
    </p>
  );
}

import { useMemo } from "react";
import { addDays, formatDuration } from "@gt/core";
import { useSessions } from "../../lib/queries.ts";
import { weekMinutes, weekSummary } from "./week.ts";

/** Minutes per day for each playthrough over the last 7 days, from one request shared by every strip. */
export function useWeeks(today: string): Map<number, number[]> {
  const t = today || new Date().toLocaleDateString("sv");
  const q = useSessions({ from: addDays(t, -6), to: t });
  return useMemo(() => {
    const by = new Map<number, { playedOn: string; minutes: number }[]>();
    for (const s of q.data ?? []) (by.get(s.playthroughId) ?? by.set(s.playthroughId, []).get(s.playthroughId)!).push(s);
    return new Map([...by].map(([id, list]) => [id, weekMinutes(list, t)]));
  }, [q.data, t]);
}

const NONE = [0, 0, 0, 0, 0, 0, 0];

/** Seven small bars, one per day, today on the right. Taller means more time; a dot means nothing that day. */
export function WeekStrip({ days = NONE, today, title }: { days?: number[]; today: string; title: string }) {
  const max = Math.max(60, ...days);
  return (
    <span className="wk" role="img" aria-label={`${title}: ${weekSummary(days)}`} title={weekSummary(days)}>
      {days.map((m, i) => (
        <i key={i} className={`wk-d${m > 0 ? " on" : ""}${i === 6 ? " now" : ""}`} style={{ ["--h" as string]: m > 0 ? Math.max(0.22, m / max) : 0 }} data-day={addDays(today, i - 6)} data-min={m || undefined} title={m > 0 ? formatDuration(m) : undefined} />
      ))}
    </span>
  );
}

import { useMemo } from "react";
import { formatDuration, SOURCE_LABEL } from "@gt/core";
import { useEffect } from "react";
import { DayBars, type TimeBar } from "../charts/index.ts";
import { EmptyState, ErrorState, Panel, Skeleton } from "../ui.tsx";
import { sessionsFrom } from "../../lib/prefetch.ts";
import { useSessions } from "../../lib/queries.ts";
import { useFirstVisit } from "../playing/motion.tsx";
import { readHint, writeHint } from "../playing/order.ts";
import { useGameDrawer } from "../../router.tsx";
import "../../styles/dashboard.css";

const WEEKS = 12;
const DAY = 86_400_000;
const toIso = (t: number) => new Date(t).toISOString().slice(0, 10);
const parse = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const mondayOf = (iso: string) => {
  const t = parse(iso);
  const dow = (new Date(t).getUTCDay() + 6) % 7;
  return t - dow * DAY;
};
const fmtDay = (t: number, long = false) =>
  new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: long ? "long" : "short", timeZone: "UTC" });

const localToday = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/**
 * Weekly minutes played over the last 12 weeks, plus the latest logged sessions.
 * It asks for sessions on its own (the same request the route starts early), and while it waits it keeps the height it had
 * last time: the full chart and table, or the one-line empty state when there were none.
 */
export function SessionsPanel({ today = localToday(), keep }: { today?: string; /** Say there are no sessions instead of drawing nothing (the Stats card's tab). */ keep?: boolean }) {
  const drawer = useGameDrawer();
  const first = useFirstVisit("sessions");
  const start = mondayOf(today) - (WEEKS - 1) * 7 * DAY;
  const q = useSessions({ from: sessionsFrom(localToday()) });
  const data = q.data ?? [];
  useEffect(() => {
    if (q.data) writeHint({ sessions: q.data.length });
  }, [q.data?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const { bars, total, days } = useMemo(() => {
    const mins = Array<number>(WEEKS).fill(0);
    const counts = Array<number>(WEEKS).fill(0);
    const dayset = new Set<string>();
    let total = 0;
    for (const s of data) {
      const w = Math.floor((mondayOf(s.playedOn) - start) / (7 * DAY));
      if (w < 0 || w >= WEEKS) continue;
      mins[w]! += s.minutes;
      if (!dayset.has(s.playedOn)) counts[w]! += 1; // a day counts once however many rows it has
      total += s.minutes;
      dayset.add(s.playedOn);
    }
    const bars: TimeBar[] = mins.map((m, i) => {
      const t = start + i * 7 * DAY;
      const full = `Week of ${fmtDay(t, true)}`;
      return {
        label: fmtDay(t),
        fullLabel: full,
        minutes: m,
        current: i === WEEKS - 1,
        tip: <><b>{full}: {m ? formatDuration(m) : "nothing logged"}</b>{m ? <><br />{counts[i]} {counts[i] === 1 ? "day played" : "days played"}</> : null}</>,
      };
    });
    return { bars, total, days: dayset.size };
  }, [data, start]);

  // No sessions yet (time is logged by Steam sync): the panel stays in the layout but draws nothing until there are some.
  if (!keep && !q.isError && (q.isPending ? readHint().sessions === 0 : data.length === 0)) return null;

  return (
    <Panel
      title="Play sessions"
      hue="play"
      aside={data.length > 0 ? `Last ${WEEKS} weeks: ${formatDuration(total)} on ${days} ${days === 1 ? "day" : "days"}` : undefined}
    >
      {q.isPending ? (
        readHint().sessions > 0 ? (
          <div className="sess-sk">
            <Skeleton rows={5} height={30} />
          </div>
        ) : (
          <div className="sess-empty" />
        )
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : data.length === 0 ? (
        <EmptyState row title="No sessions logged yet.">
          Add time to a game above and it shows up here, week by week.
        </EmptyState>
      ) : (
        <div className="sess">
          <div>
            <h3 className="sess-h">Time played per week</h3>
            <DayBars bars={bars} hue="play" animate={first} className="sess-chart" ariaLabel={`Minutes played per week over the last ${WEEKS} weeks. ${formatDuration(total)} in total.`} />
          </div>
          <div>
            <h3 className="sess-h">Recent sessions</h3>
            <table className="ct">
              <colgroup><col style={{ width: 56 }} /><col /><col style={{ width: 70 }} /><col className="hide-sm" /></colgroup>
              <thead><tr><th>Date</th><th>Game</th><th className="n">Time</th><th className="hide-sm">Source</th></tr></thead>
              <tbody>
                {data.slice(0, 6).map((s) => (
                  <tr key={s.id} className="clickable" onClick={() => drawer.open(s.gameId)}>
                    <td className="sub2">{fmtDay(parse(s.playedOn))}</td>
                    <td>
                      <button type="button" className="rowlink" title={s.title} onClick={() => drawer.open(s.gameId)}>{s.title}</button>
                    </td>
                    <td className="n">{formatDuration(s.minutes)}</td>
                    <td className="hide-sm sess-note" title={s.note ?? undefined}>{s.source === "manual" ? (s.note ?? "Logged") : SOURCE_LABEL[s.source]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Panel>
  );
}

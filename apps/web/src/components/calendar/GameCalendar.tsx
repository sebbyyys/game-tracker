import { buildCalendar, buildRuns, runDays, SOURCE_LABEL, formatDuration, levelFor, playedWhen, playStats, type PlayCalendarRow, type PlayDayGame } from "@gt/core";
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useRunAction } from "../../lib/actions.ts";
import { api, type Mutation } from "../../lib/api.ts";
import { addDays, addMonths, dayLong, mondayOf, monthEnd, monthShortYear, monthStart, shortDur, sundayOf, todayLocal, weekdayShort } from "../../lib/calendar.ts";
import type { Playthrough } from "../../lib/types.ts";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { useTooltip } from "../charts/index.ts";
import type { DrawerData } from "../drawer/shared.tsx";
import { EmptyState, Icon, IconButton } from "../ui.tsx";
import { CalendarLegend } from "./MonthGrid.tsx";
import "../../styles/calendar.css";

const MONTH = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The game drawer's Calendar tab: a year of play as a heatmap, a few totals, and the entries of the day you click. */
export function GameCalendar({ d }: { d: DrawerData }) {
  const today = todayLocal();
  const { run, busy } = useRunAction();
  const rows = useMemo<PlayCalendarRow[]>(
    () =>
      d.detail.playthroughs.flatMap((p) =>
        p.sessions.map((s) => ({
          id: s.id, playthroughId: p.id, gameId: d.game.id, title: d.game.title, platform: d.game.platform ?? null, status: d.game.status,
          artVersion: d.game.artVersion, artKinds: d.game.artKinds, artPrefs: d.game.artPrefs, playedOn: s.playedOn, minutes: s.minutes, source: s.source, note: s.note, hours: s.hours,
        })),
      ),
    [d.detail, d.game],
  );
  const cal = useMemo(() => buildCalendar(rows, "0000-01-01", "9999-12-31"), [rows]);
  const byDate = useMemo(() => new Map(cal.days.map((x) => [x.date, x] as const)), [cal]);
  const stats = useMemo(() => playStats(cal.days, today), [cal, today]);
  const first = cal.days[0]?.date ?? null;

  // The window is twelve months ending in this month (earlier ones with the arrows, when there's older play).
  const [back, setBack] = useState(0);
  const winEnd = back === 0 ? today : monthEnd(addMonths(monthStart(today), -12 * back));
  const winStart = monthStart(addMonths(winEnd, -11));
  const gridStart = mondayOf(winStart);
  const weeks = Math.round((Date.parse(`${sundayOf(winEnd)}T00:00:00Z`) - Date.parse(`${gridStart}T00:00:00Z`)) / (7 * 86_400_000)) + 1;
  const hasOlder = first != null && first < winStart;

  const latestIn = [...cal.days].reverse().find((x) => x.date >= winStart && x.date <= winEnd)?.date ?? null;
  const [picked, setPicked] = useState<string | null>(null);
  const sel = picked && picked >= winStart && picked <= winEnd ? picked : latestIn;
  useEffect(() => setPicked(null), [back, d.game.id]);

  const heatMax = Math.max(0, ...cal.days.filter((x) => x.date >= winStart && x.date <= winEnd).map((x) => x.minutes));
  const { tip, bind } = useTooltip();
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [back, d.game.id]);

  const cells: { date: string; col: number; row: number; live: boolean }[] = [];
  for (let i = 0; i < weeks * 7; i++) {
    const date = addDays(gridStart, i);
    cells.push({ date, col: Math.floor(i / 7), row: i % 7, live: date >= winStart && date <= winEnd && date <= today });
  }
  const labels: { col: number; name: string }[] = [];
  for (let c = 0, last = -9; c < weeks; c++) {
    const mon = addDays(gridStart, c * 7);
    const first = [0, 1, 2, 3, 4, 5, 6].map((k) => addDays(mon, k)).find((x) => x.endsWith("-01") && x >= winStart && x <= winEnd);
    if (!first || c - last < 3) continue;
    labels.push({ col: c, name: MONTH[Number(first.slice(5, 7)) - 1]! });
    last = c;
  }

  const live = (dt: string) => dt >= winStart && dt <= winEnd && dt <= today;
  const kbd = useRef(false);
  useEffect(() => {
    if (!kbd.current) return;
    kbd.current = false;
    scroller.current?.querySelector<HTMLElement>(`[data-date="${sel}"]`)?.focus();
  }, [sel]);
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key as "ArrowLeft"];
    if (!step || !sel) return;
    const next = addDays(sel, step);
    if (!live(next)) return;
    e.preventDefault();
    kbd.current = true;
    setPicked(next);
  };

  const day = sel ? byDate.get(sel) : undefined;
  const gameDay: PlayDayGame | undefined = day?.games[0];
  const [dialog, setDialog] = useState<null | { add?: boolean; edit?: { id: number; minutes: number; playedOn: string; playthroughId: number } }>(null);
  // With no run being played, time goes on the run that covers the day, else the latest one. Never on the newest id: a past run is added late.
  const over = (id: number) => {
    const p = d.detail.playthroughs.find((x) => x.id === id);
    return p && !p.active ? runDays(p, d.detail.completions, d.today) : undefined;
  };
  const byAge = buildRuns(d.game, d.detail.playthroughs, d.detail.completions).flatMap((r) => (r.playthroughId === null ? [] : [r.playthroughId])).reverse();
  const covering = byAge.find((id) => {
    const days = over(id);
    return !!days && !!sel && sel <= days.to && (days.from === null || sel >= days.from);
  });
  const logPt = d.active?.id ?? covering ?? byAge[0] ?? null;

  if (!rows.length)
    return (
      <EmptyState title="No play recorded yet">
        Days you play {d.game.title} appear here as a year of squares. Time from Steam and time you log both count.
      </EmptyState>
    );

  return (
    <div className="dw-sec gc">
      <dl className="gc-stats">
        <Stat label="This month" value={shortDur(stats.thisMonthMin)} />
        <Stat label="All time" value={formatDuration(stats.allTimeMin)} />
        <Stat label="Days played" value={String(stats.daysPlayed)} />
        <Stat label="Longest streak" value={stats.longestStreak ? plural(stats.longestStreak.days, "day", "days") : "None"} sub={stats.longestStreak && stats.longestStreak.days > 1 ? `${dayMonth(stats.longestStreak.from)} to ${dayMonth(stats.longestStreak.to)}` : undefined} />
        <Stat label="Best day" value={stats.bestDay ? shortDur(stats.bestDay.minutes) : "None"} sub={stats.bestDay ? shortDay(stats.bestDay.date) : undefined} />
      </dl>

      <div className="gc-bar">
        <span className="gc-range">{monthShortYear(winStart)} to {monthShortYear(winEnd)}</span>
        <span className="gc-years">
          <IconButton icon={ChevronLeft} label="Earlier 12 months" disabled={!hasOlder} onClick={() => setBack((b) => b + 1)} />
          <IconButton icon={ChevronRight} label="Later 12 months" disabled={back === 0} onClick={() => setBack((b) => Math.max(0, b - 1))} />
        </span>
      </div>

      <div className="gc-wrap">
        <div className="gc-dow" aria-hidden="true">
          {[0, 2, 4].map((r) => (
            <span key={r} style={{ gridRow: r + 1 }}>{weekdayShort(addDays(gridStart, r))}</span>
          ))}
        </div>
      <div className="gc-scroll" ref={scroller}>
        <div className="gc-plot" style={{ "--weeks": weeks } as React.CSSProperties}>
          <div className="gc-months" aria-hidden="true">
            {labels.map((l) => (
              <span key={l.col} style={{ gridColumn: l.col + 1 }}>{l.name}</span>
            ))}
          </div>
          <div className="gc-grid" role="group" aria-label={`Play per day, ${monthShortYear(winStart)} to ${monthShortYear(winEnd)}`} onKeyDown={onKey}>
            {cells.map((c) => {
              if (!c.live) return <span key={c.date} className="gc-cell off" style={{ gridColumn: c.col + 1, gridRow: c.row + 1 }} aria-hidden="true" />;
              const x = byDate.get(c.date);
              const lvl = levelFor(x?.minutes ?? 0, heatMax);
              const label = `${dayLong(c.date, true)}: ${x ? formatDuration(x.minutes) : "nothing played"}`;
              return (
                <button
                  key={c.date}
                  type="button"
                  data-date={c.date}
                  className={`gc-cell l${lvl}${c.date === sel ? " is-sel" : ""}${c.date === today ? " today" : ""}`}
                  style={{ gridColumn: c.col + 1, gridRow: c.row + 1 }}
                  tabIndex={c.date === sel ? 0 : -1}
                  aria-label={label}
                  aria-pressed={c.date === sel}
                  onClick={() => setPicked(c.date)}
                  {...bind(<><b>{dayLong(c.date)}</b><br />{x ? `${formatDuration(x.minutes)}${x.games[0] && x.games[0].steamMin && x.games[0].manualMin ? `, Steam ${shortDur(x.games[0].steamMin)} and logged ${shortDur(x.games[0].manualMin)}` : ""}` : "Nothing played"}</>)}
                />
              );
            })}
          </div>
        </div>
      </div>
      </div>
      <CalendarLegend max={heatMax} per="day" />

      <section className="gc-day" aria-live="polite" aria-label="Selected day">
        {sel ? (
          <>
            <header className="gc-day-h">
              <h3>{dayLong(sel, true)}</h3>
              {logPt != null && sel <= today ? (
                <button type="button" className="btn" onClick={() => setDialog({ add: true })}>
                  <Icon icon={Plus} />
                  Log time
                </button>
              ) : null}
            </header>
            {gameDay ? (
              <>
                <p className="dw-note">{shortDur(gameDay.minutes)} played.</p>
                <ul className="dw-sessions">
                  {gameDay.entries.map((e) => (
                    <li key={e.id}>
                      <span className={`src-tag ${e.source}`}>{SOURCE_LABEL[e.source]}</span>
                      <span className="num">{shortDur(e.minutes)}</span>
                      <span className="note" title={(e.source === "manual" ? e.note : playedWhen([e])) ?? undefined}>{e.source === "manual" ? (e.note ?? "") : playedWhen([e])}</span>
                      <span className="dw-sess-act">
                        {e.source === "manual" ? (
                          <button type="button" className="ibtn2" aria-label={`Edit the ${formatDuration(e.minutes)} session on ${dayLong(sel)}`} onClick={() => setDialog({ edit: { id: e.id, minutes: e.minutes, playedOn: sel, playthroughId: e.playthroughId } })}>
                            <Icon icon={Pencil} />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="ibtn2"
                          disabled={busy}
                          aria-label={`Delete the ${formatDuration(e.minutes)} session on ${dayLong(sel)}`}
                          onClick={() => void run(() => api<Mutation<Playthrough>>(`/api/sessions/${e.id}`, { method: "DELETE" }), `Removed ${formatDuration(e.minutes)} from ${d.game.title}.`)}
                        >
                          <Icon icon={Trash2} />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
                {gameDay.entries.some((e) => e.source !== "manual") ? <p className="dw-note">Days from Steam and other trackers can't be edited. Use Log time to add your own on top.</p> : null}
              </>
            ) : (
              <p className="dw-note">Nothing played on this day.</p>
            )}
          </>
        ) : (
          <p className="dw-note">No play in these twelve months. Use the arrows to look further back.</p>
        )}
      </section>
      {dialog && sel && (dialog.edit || logPt != null) ? (
        <LogTimeDialog playthroughId={dialog.edit?.playthroughId ?? logPt!} title={d.game.title} day={sel} within={over(dialog.edit?.playthroughId ?? logPt!)} edit={dialog.edit} onClose={() => setDialog(null)} />
      ) : null}
      {tip}
    </div>
  );
}

const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const shortDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="gc-stat">
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
      {sub ? <div className="sub">{sub}</div> : null}
    </div>
  );
}

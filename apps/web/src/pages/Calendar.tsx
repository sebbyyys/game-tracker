import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Table2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { addDays, formatDuration, maxOf, monthTotals, weekTotals, type PlayDay } from "@gt/core";
import { DayTable } from "../components/calendar/DayTable.tsx";
import { CalendarLegend, MonthGrid, WeekGoalNote } from "../components/calendar/MonthGrid.tsx";
import { MonthStrip } from "../components/calendar/MonthStrip.tsx";
import { WeekStrip } from "../components/calendar/WeekStrip.tsx";
import { DayDetail, plural } from "../components/calendar/shared.tsx";
import { WeekCard } from "../components/calendar/WeekCard.tsx";
import { WeekChart } from "../components/calendar/WeekChart.tsx";
import { ReleasesView } from "../components/calendar/ReleasesView.tsx";
import { Button, ErrorState, Icon, PageHead } from "../components/ui.tsx";
import { queryOptions, useSettings } from "../lib/queries.ts";
import { addMonths, dayLong, useCalendar, dayShort, monthTitle, rangeOf, stepDate, yearRange, todayLocal, mondayOf, sundayOf, type CalendarView } from "../lib/calendar.ts";

import "../styles/calendar.css";
import "../styles/releases.css";

const VIEWS: { value: CalendarView; label: string }[] = [
  { value: "month", label: "Month" },
  { value: "week", label: "Week" },
  { value: "day", label: "Day" },
];

const SHOWS = [
  { value: false, label: "Played" },
  { value: true, label: "Releases" },
];

/**
 * /calendar: what you played, by month, week or day, or what's coming out (?show=releases).
 * The view and the date live in the URL (?view=month&date=2026-12-01).
 */
export function CalendarPage() {
  const search = useSearch({ strict: false }) as { view?: CalendarView; date?: string; show?: "releases" };
  const releases = search.show === "releases";
  const navigate = useNavigate();
  const today = todayLocal();
  const view = search.view ?? "month";
  const date = search.date ?? today;
  const [table, setTable] = useState(false);
  /** The Monday of the week whose summary card is open in the side panel (a click on a week total), or null for the day. */
  const [weekCard, setWeekCard] = useState<string | null>(null);

  const go = useCallback(
    (patch: { view?: CalendarView; date?: string }) => {
      setWeekCard(null);
      void navigate({ to: "/calendar", search: (prev: Record<string, unknown>) => ({ ...prev, view, date, ...patch }) } as never);
    },
    [navigate, view, date],
  );

  const range = rangeOf(view, date);
  // One request covers the whole year (whole weeks), so the day, week and month colour scales all come from the same data.
  const q = useCalendar(yearRange(date));
  // Only asked when this year is empty, to tell a quiet year from a tracker with no play yet.
  const everPlayed = useQuery({ ...queryOptions.sessions(), enabled: q.data?.days.length === 0 });
  const byDate = useMemo(() => new Map((q.data?.days ?? []).map((d) => [d.date, d] as const)), [q.data]);
  const scales = useMemo(() => {
    const days = q.data?.days ?? [];
    const year = date.slice(0, 4);
    const inYear = days.filter((d) => d.date.startsWith(year));
    const weeks = weekTotals(days);
    const months = monthTotals(inYear);
    return { dayMax: maxOf(inYear.map((d) => d.minutes)), weeks, weekMax: maxOf(weeks.values()), months };
  }, [q.data, date]);

  // No marks until the time is in, so a week never flashes as short of the goal.
  const weekHours = useSettings().data?.goals?.weekHours;
  const goalHours = q.data && weekHours ? weekHours : null;

  // The summary counts only the days that belong to the period (a month grid also shows a few days of the next and previous month).
  const period = view === "month" ? { from: `${date.slice(0, 7)}-01`, to: addDays(addMonths(`${date.slice(0, 7)}-01`, 1), -1) } : range;
  const inPeriod = (q.data?.days ?? []).filter((d: PlayDay) => d.date >= period.from && d.date <= period.to);
  const total = inPeriod.reduce((s, d) => s + d.minutes, 0);
  const byGame = new Map<number, { title: string; minutes: number }>();
  for (const d of inPeriod) for (const g of d.games) byGame.set(g.gameId, { title: g.title, minutes: (byGame.get(g.gameId)?.minutes ?? 0) + g.minutes });
  const topGame = [...byGame.values()].sort((a, b) => b.minutes - a.minutes || a.title.localeCompare(b.title))[0];
  const title = view === "month" ? monthTitle(date) : view === "week" ? `${dayShort(mondayOf(date))} to ${dayShort(sundayOf(date))}` : dayLong(date, true);
  const summary = q.data
    ? total > 0
      ? `${formatDuration(total)} over ${plural(inPeriod.length, "day", "days")}${topGame ? `. Most played: ${topGame.title} (${formatDuration(topGame.minutes)}).` : "."}`
      : everPlayed.data?.length === 0
        ? "Time you log or sync shows up here."
        : "Nothing played in this period."
    : "Loading.";

  const onMove = (key: string) => {
    const step = view === "month" ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 };
    if (key === "PageUp" || key === "PageDown") return go({ date: view === "month" ? addMonths(date, key === "PageUp" ? -1 : 1) : addDays(date, key === "PageUp" ? -7 : 7) });
    if (key === "Home") return go({ date: view === "month" ? `${date.slice(0, 7)}-01` : mondayOf(date) });
    if (key === "End") return go({ date: view === "month" ? addDays(addMonths(`${date.slice(0, 7)}-01`, 1), -1) : sundayOf(date) });
    const n = (step as Record<string, number>)[key];
    if (n) go({ date: addDays(date, n) });
  };

  const selectedDay = byDate.get(date);
  const dayPanel = weekCard ? (
    <WeekCard monday={weekCard} days={q.data?.days ?? []} onOpenWeek={() => go({ view: "week", date: weekCard })} onClose={() => setWeekCard(null)} />
  ) : (
    <DayDetail date={date} day={selectedDay} loading={q.isFetching && !q.data} />
  );

  return (
    <div className="cal-page">
      <PageHead title="Calendar" sub={releases ? "When the games you track come out." : summary}>
        <div className="seg-ctl lg cal-show" role="group" aria-label="Show">
          {SHOWS.map((s) => (
            <button
              key={s.label}
              type="button"
              aria-pressed={releases === s.value}
              onClick={() => releases !== s.value && void navigate({ to: "/calendar", search: (prev: Record<string, unknown>) => ({ ...prev, show: s.value ? "releases" : undefined }) } as never)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </PageHead>
      {releases ? (
        <ReleasesView />
      ) : (
        <>
          <div className="cal-bar">
            <div className="seg-ctl" role="group" aria-label="View">
              {VIEWS.map((v) => (
                <button key={v.value} type="button" aria-pressed={view === v.value} onClick={() => go({ view: v.value })}>
                  {v.label}
                </button>
              ))}
            </div>
            <div className="cal-nav" role="group" aria-label="Move">
              <button type="button" className="ibtn2" aria-label={`Previous ${view}`} title={`Previous ${view}`} onClick={() => go({ date: stepDate(view, date, -1) })}>
                <Icon icon={ChevronLeft} />
              </button>
              <h2 className="cal-title" aria-live="polite">{title}</h2>
              <button type="button" className="ibtn2" aria-label={`Next ${view}`} title={`Next ${view}`} onClick={() => go({ date: stepDate(view, date, 1) })}>
                <Icon icon={ChevronRight} />
              </button>
            </div>
            <Button onClick={() => go({ date: today })} disabled={date === today}>
              Today
            </Button>
            {view !== "day" ? (
              <button type="button" className="btn cal-tbl" aria-pressed={table} onClick={() => setTable((t) => !t)}>
                <Icon icon={Table2} />
                Table
              </button>
            ) : null}
            {view === "month" && !table ? <CalendarLegend max={scales.dayMax} per="day" /> : null}
          </div>

          {q.isError && !q.data ? (
            <ErrorState error={q.error} retry={() => void q.refetch()} />
          ) : (
            <div className={`cal-body v-${view}`}>
              <div className="cal-main">
                {view === "month" && !table ? <MonthStrip date={date} totals={scales.months} today={today} onPick={(d) => go({ date: d })} /> : null}
                {view === "day" ? (
                  <div className="pn cal-panel">{dayPanel}</div>
                ) : table ? (
                  <div className="pn flush">
                    <DayTable from={view === "month" ? period.from : range.from} to={view === "month" ? period.to : range.to} byDate={byDate} selected={date} onSelect={(d) => go({ date: d })} />
                  </div>
                ) : view === "month" ? (
                  <div className="pn cal-panel">
                    <MonthGrid date={date} byDate={byDate} dayMax={scales.dayMax} weekMins={scales.weeks} weekMax={scales.weekMax} goalHours={goalHours} onWeek={(m) => setWeekCard((c) => (c === m ? null : m))} onSelect={(d) => go({ date: d })} onOpen={(d) => go({ view: "day", date: d })} onMove={onMove} />
                    {goalHours ? <WeekGoalNote date={date} goalHours={goalHours} weekMins={scales.weeks} /> : null}
                  </div>
                ) : (
                  <div className="pn cal-panel">
                    <WeekStrip date={date} weekMins={scales.weeks} weekMax={scales.weekMax} current={mondayOf(date)} onPick={(m) => go({ date: m })} />
                    <WeekChart date={date} byDate={byDate} dayMax={scales.dayMax} onSelect={(d) => go({ date: d })} onOpen={(d) => go({ view: "day", date: d })} onMove={onMove} />
                  </div>
                )}
              </div>
              {view !== "day" ? <aside className="cal-side pn" aria-label="Selected day">{dayPanel}</aside> : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}


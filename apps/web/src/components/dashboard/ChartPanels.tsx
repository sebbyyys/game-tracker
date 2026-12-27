import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import { daysBetween, formatDuration, formatMinor, formatPercent, genreSentence, habitSentence, habitTime, hourClock, pluralize, releaseAgeSentence, timelineWindow, timeOfDaySentence, timeOfDayThin, usualWords, WEEKDAYS, type BacklogAge, type DashboardCharts, type GenreSpread, type Habits, type LookBackRow, type ReleaseAgeSplit, type Spending, type TimeOfDay } from "@gt/core";
import { api } from "../../lib/api.ts";
import { DayBars, GroupedBars, HBarList, Heatmap, Timeline, timelineSummary, TIMELINE_STATES, type BarGroup, type HeatDay } from "../charts/index.ts";
import { Select } from "../Select.tsx";
import { useGameIndex, useInsights } from "../../lib/queries.ts";
import { useOpenGame } from "../../router.tsx";
import { GameArt } from "../GameArt.tsx";
import { ErrorState, Panel, Skeleton } from "../ui.tsx";
import type { Section } from "../../lib/nav.ts";

/**
 * The optional chart panels. Each is a card with a Chart/Table switch, a hover tooltip, and a plain sentence when there
 * is nothing to draw yet. They read one request, `/api/stats/charts` (Looking back, Backlog age, Genres, New or older
 * games, Playing habits, What you spent and Who you play with read `/api/stats/insights`), which React Query shares between them.
 * To add one: write the component here, add it to CHART_PANELS, and add its line to panels.ts.
 */

const useCharts = () => useQuery({ queryKey: ["data", "stats", "charts"], queryFn: () => api<DashboardCharts>("/api/stats/charts") });

const MONTH_LONG = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }));
const monthName = (ym: string, long = false) => {
  const m = MONTH_LONG[Number(ym.slice(5, 7)) - 1] ?? "";
  return long ? `${m} ${ym.slice(0, 4)}` : m.slice(0, 3);
};
const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const weekdayDayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function ChartCard({
  title,
  hue,
  sub,
  empty,
  chart,
  table,
  note,
  controls,
  plain,
  after,
  below,
}: {
  title: string;
  /** Extra controls in the card header, left of the Chart/Table switch. */
  controls?: ReactNode;
  hue?: Section["hue"];
  /** One line under the title (what the numbers cover). */
  sub?: ReactNode;
  /** Shown instead of the chart when there is nothing to draw. */
  empty?: ReactNode;
  chart: ReactNode;
  table: ReactNode;
  note?: ReactNode;
  /** No Chart/Table switch: there is only the one way to show it. */
  plain?: boolean;
  /** Under the chart or table, in both views. */
  after?: ReactNode;
  /** A second part under the note, which follows the Chart/Table switch too. */
  below?: (view: "chart" | "table") => ReactNode;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <Panel
      className="chart-card"
      hue={hue}
      title={title}
      actions={
        empty || plain ? null : (
          <>
          {controls}
          <div className="seg-ctl" role="group" aria-label={`Show ${title.toLowerCase()} as`}>
            <button type="button" aria-pressed={view === "chart"} onClick={() => setView("chart")}>Chart</button>
            <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>Table</button>
          </div>
          </>
        )
      }
    >
      {sub ? <p className="chart-sub">{sub}</p> : null}
      {empty ? <p className="chart-empty">{empty}</p> : view === "chart" ? <div className="chart-body">{chart}</div> : <div className="chart-table">{table}</div>}
      {empty ? null : after}
      {note && !empty ? <p className="foot-note">{note}</p> : null}
      {empty ? null : below?.(view)}
    </Panel>
  );
}

/** Holds the card's size while the request runs, and says what went wrong if it fails. */
function WithData<T>({ q, title, hue, children }: { q: UseQueryResult<T>; title: string; hue?: Section["hue"]; children: (d: T) => ReactNode }) {
  if (q.isError) return <Panel className="chart-card" hue={hue} title={title}><ErrorState error={q.error} retry={() => void q.refetch()} /></Panel>;
  if (!q.data)
    return (
      <Panel className="chart-card" hue={hue} title={title}>
        <div aria-hidden="true"><Skeleton heights={[14, 190]} gap={12} /></div>
      </Panel>
    );
  return <>{children(q.data)}</>;
}

function WithCharts(p: { title: string; hue?: Section["hue"]; children: (d: DashboardCharts) => ReactNode }) {
  return <WithData q={useCharts()} {...p} />;
}

function Table({ head, rows, wide }: { head: string[]; rows: ReactNode[][]; wide?: boolean }) {
  return (
    <div className={`ct-scroll${wide ? " wide" : ""}`}>
      <table className="ct">
        <thead><tr>{head.map((h, i) => <th key={h} className={i ? "n" : undefined}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j ? "n" : undefined}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/* ── Hours played per week ── */

function HoursPerWeek() {
  // From the insights request: the chart shows without it, and gets the band once it is there.
  const usual = useInsights().data?.habits?.usual;
  const range = usual ? `Usual week: ${usualWords(usual)}` : null;
  return (
    <WithCharts title="Hours played per week" hue="play">
      {(d) => {
        const weeks = d.hoursPerWeek;
        const total = sum(weeks.map((w) => w.minutes));
        const groups: BarGroup[] = weeks.map((w, i) => {
          const name = `Week of ${dayMonth(w.weekStart)}`;
          return {
            label: dayMonth(w.weekStart),
            fullLabel: name,
            values: [w.minutes],
            current: i === weeks.length - 1,
            tip: <><b>{name}: {w.minutes ? formatDuration(w.minutes) : "nothing logged"}</b>{w.sessions ? <><br />{plural(w.sessions, "day played", "days played")}</> : null}</>,
          };
        });
        return (
          <ChartCard
            title="Hours played per week"
            hue="play"
            sub={total ? `Last ${weeks.length} weeks: ${formatDuration(total)}` : undefined}
            empty={total ? undefined : `No play time logged in the last ${weeks.length} weeks. Add time to a game and its weeks fill in here.`}
            chart={<GroupedBars className="cc-chart" unit="minutes" labelW={44} groups={groups} series={[{ name: "Time played", color: "var(--h-play)" }]} ariaLabel={`Time played per week over the last ${weeks.length} weeks, ${formatDuration(total)} in all.${range ? ` ${range}.` : ""}`} band={usual ?? undefined} />}
            note={range ? <><span className="band-sw" aria-hidden="true" />{range}</> : undefined}
            table={<Table head={["Week of", "Time", "Days played"]} rows={[...weeks].reverse().map((w) => [dayMonth(w.weekStart), w.minutes ? formatDuration(w.minutes) : "—", w.sessions || "—"])} />}
          />
        );
      }}
    </WithCharts>
  );
}

/* ── Play calendar ── */

function levelOf(minutes: number, cuts: number[]): HeatDay["level"] {
  if (minutes <= 0) return 0;
  return (1 + cuts.filter((c) => minutes > c).length) as HeatDay["level"];
}

function PlayCalendarPanel() {
  return (
    <WithCharts title="Play calendar" hue="play">
      {(d) => <PlayCalendarBody cal={d.playCalendar} />}
    </WithCharts>
  );
}

function PlayCalendarBody({ cal }: { cal: DashboardCharts["playCalendar"] }) {
  const { days, months } = useMemo(() => {
    // Steps by how busy your days are (quartiles of the days you played), so one marathon doesn't wash the rest out.
    const played = cal.days.map((x) => x.minutes).filter((m) => m > 0).sort((a, b) => a - b);
    const q = (p: number) => played[Math.min(played.length - 1, Math.floor(p * played.length))] ?? 0;
    const cuts = [q(0.25), q(0.5), q(0.75)];
    const days: HeatDay[] = cal.days.map((x) => ({
      date: x.date,
      level: levelOf(x.minutes, cuts),
      tip: <b>{weekdayDayMonth(x.date)}: {x.minutes ? formatDuration(x.minutes) : "nothing logged"}</b>,
    }));
    const byMonth = new Map<string, { minutes: number; active: number; best: number }>();
    for (const x of cal.days) {
      const m = byMonth.get(x.date.slice(0, 7)) ?? { minutes: 0, active: 0, best: 0 };
      m.minutes += x.minutes;
      if (x.minutes > 0) m.active += 1;
      m.best = Math.max(m.best, x.minutes);
      byMonth.set(x.date.slice(0, 7), m);
    }
    return { days, months: [...byMonth] };
  }, [cal]);
  return (
    <ChartCard
      title="Play calendar"
      hue="play"
      sub={cal.activeDays ? `Last 52 weeks: ${formatDuration(cal.totalMinutes)} on ${plural(cal.activeDays, "day", "days")}` : undefined}
      empty={cal.activeDays ? undefined : "No play time logged in the last 52 weeks. Each day you add time to a game gets a square here."}
      chart={<Heatmap days={days} ariaLabel={`Play calendar for the last 52 weeks: ${formatDuration(cal.totalMinutes)} on ${plural(cal.activeDays, "day", "days")}. Switch to Table for the months.`} />}
      table={<Table head={["Month", "Days played", "Time", "Longest day"]} rows={[...months].reverse().map(([m, v]) => [monthName(m, true), v.active || "—", v.minutes ? formatDuration(v.minutes) : "—", v.best ? formatDuration(v.best) : "—"])} />}
    />
  );
}

/* ── Started and finished per month ── */

function StartedFinished() {
  return (
    <WithCharts title="Started and finished per month" hue="done">
      {(d) => {
        const rows = d.startedVsFinished;
        const started = sum(rows.map((r) => r.started));
        const finished = sum(rows.map((r) => r.finished));
        const groups: BarGroup[] = rows.map((r, i) => ({
          label: monthName(r.month),
          fullLabel: monthName(r.month, true),
          values: [r.started, r.finished],
          current: i === rows.length - 1,
          tip: <><b>{monthName(r.month, true)}</b><br />{plural(r.started, "game", "games")} started<br />{plural(r.finished, "game", "games")} finished</>,
        }));
        return (
          <ChartCard
            title="Started and finished per month"
            hue="done"
            sub={started + finished ? `Last 12 months: ${started} started, ${finished} finished` : undefined}
            empty={started + finished ? undefined : "Nothing started or finished in the last 12 months. Start a game and it shows up here."}
            note="Starts count games with a start date, so older games may only show when finished."
            chart={<GroupedBars className="cc-chart" labelW={30} groups={groups} series={[{ name: "Started", color: "var(--h-play)" }, { name: "Finished", color: "var(--mo)" }]} ariaLabel={`Games started and finished per month over the last 12 months: ${started} started, ${finished} finished.`} />}
            table={<Table head={["Month", "Started", "Finished"]} rows={rows.map((r) => [monthName(r.month, true), r.started, r.finished])} />}
          />
        );
      }}
    </WithCharts>
  );
}

/* ── Score spread ── */

function ScoreSpread() {
  return (
    <WithCharts title="Score spread" hue="goal">
      {(d) => {
        const { rows, rated } = d.scoreSpread;
        const groups: BarGroup[] = rows.map((r) => ({
          label: String(r.score),
          fullLabel: `Score ${r.score}`,
          values: [r.count],
          tip: <><b>Score {r.score}</b><br />{plural(r.count, "game", "games")}{rated ? `, ${formatPercent(r.count / rated)} of rated` : ""}</>,
        }));
        return (
          <ChartCard
            title="Score spread"
            hue="goal"
            sub={rated ? `${rated} rated games` : undefined}
            empty={rated ? undefined : "No scores yet. Score a game when you finish it and the spread builds up here."}
            chart={<GroupedBars className="cc-chart" labelW={16} groups={groups} series={[{ name: "Games", color: "var(--score)" }]} ariaLabel={`Games per score from 1 to 10, ${rated} rated in all.`} />}
            table={<Table head={["Score", "Games", "Share"]} rows={rows.map((r) => [r.score, r.count, rated ? formatPercent(r.count / rated) : "—"])} />}
          />
        );
      }}
    </WithCharts>
  );
}

/* ── Backlog size over time ── */

function BacklogOverTime() {
  return (
    <WithCharts title="Backlog size over time" hue="backlog">
      {(d) => {
        const { points, estimate, missingAddedOn } = d.backlogOverTime;
        const any = points.some((p) => p.size > 0);
        const groups: BarGroup[] = points.map((p, i) => ({
          label: monthName(p.month),
          fullLabel: `${monthName(p.month, true)}${estimate ? " (estimate)" : ""}`,
          values: [p.size],
          current: i === points.length - 1,
          tip: <><b>{plural(p.size, "game", "games")} in the backlog</b><br />{i === points.length - 1 ? "Today" : `End of ${monthName(p.month, true)}`}{estimate ? <><br />Estimate</> : null}</>,
        }));
        return (
          <ChartCard
            title="Backlog size over time"
            hue="backlog"
            sub={estimate ? "An estimate for the past months" : "At the end of each month"}
            empty={any ? undefined : "The backlog was empty over the last 12 months. Add games and its size shows up here."}
            note={estimate ? `${plural(missingAddedOn, "game has", "games have")} no "Got it on" date, so earlier months count ${missingAddedOn === 1 ? "it" : "them"} as already in the backlog.` : undefined}
            chart={<GroupedBars className="cc-chart" labelW={30} groups={groups} series={[{ name: "Backlog games", color: "var(--h-backlog)" }]} ariaLabel={`Backlog size at the end of each of the last 12 months${estimate ? ", an estimate" : ""}. Now ${pluralize(points.at(-1)?.size ?? 0, "game")}.`} />}
            table={<Table head={["Month end", "Games"]} rows={points.map((p, i) => [i === points.length - 1 ? "Today" : monthName(p.month, true), p.size])} />}
          />
        );
      }}
    </WithCharts>
  );
}

/* ── Platforms of games played ── */

function PlatformsPlayed() {
  return (
    <WithCharts title="Platforms of games played" hue="done">
      {(d) => {
        const { rows, noPlatformCount, total } = d.platformsPlayed;
        return (
          <ChartCard
            title="Platforms of games played"
            hue="done"
            sub={total ? `${plural(total, "game", "games")} finished or playing now` : undefined}
            empty={total ? undefined : "No games finished or in progress yet. Start one and its platform shows up here."}
            note={noPlatformCount > 0 ? `${plural(noPlatformCount, "game has", "games have")} no platform set.` : undefined}
            chart={
              <div className="plat-list">
              <HBarList
                headers={["Games", "Share"]}
                rows={rows.map((r) => ({
                  key: r.platform,
                  label: r.platform,
                  value: r.games,
                  color: "var(--h-play)",
                  cells: [r.games, formatPercent(r.games / total)],
                  tip: <><b>{r.platform}</b><br />{plural(r.games, "game", "games")}, {formatPercent(r.games / total)} of games played</>,
                }))}
              />
              </div>
            }
            table={<Table head={["Platform", "Games", "Share"]} rows={rows.map((r) => [r.platform, r.games, formatPercent(r.games / total)])} />}
          />
        );
      }}
    </WithCharts>
  );
}

/* ── Play timeline ── */

function PlayTimelinePanel() {
  return (
    <WithCharts title="Play timeline" hue="play">
      {(d) => <PlayTimelineBody timeline={d.timeline} today={d.today} />}
    </WithCharts>
  );
}

function PlayTimelineBody({ timeline, today }: { timeline: DashboardCharts["timeline"]; today: string }) {
  const openGame = useOpenGame();
  const [pick, setPick] = useState(String(today.slice(0, 4)));
  const w = useMemo(() => timelineWindow(timeline.entries, pick === "last12" ? "last12" : Number(pick), today), [timeline, pick, today]);
  const options = [{ value: "last12", label: "Last 12 months" }, ...timeline.years.map((y) => ({ value: String(y), label: String(y) }))];
  const periodName = pick === "last12" ? "the last 12 months" : pick;
  const counts = TIMELINE_STATES.map((s) => ({ ...s, n: w.rows.filter((r) => r.state === s.state).length })).filter((s) => s.n > 0);
  return (
    <ChartCard
      title="Play timeline"
      hue="play"
      empty={timeline.entries.length ? undefined : "Add start dates to your games to see them here."}
      controls={<Select className="sm tl-sel" aria-label="Timeline period" value={pick} onChange={setPick} options={options} />}
      sub={w.rows.length ? `${plural(w.rows.length + w.more, "game", "games")} in ${periodName}${counts.length ? `: ${counts.map((c) => `${c.n} ${c.label.toLowerCase()}`).join(", ")}` : ""}` : undefined}
      note={w.rows.some((r) => r.state === "finished" && !r.startKnown) ? "Finished games with no start date show as a single dot on the day they were finished." : undefined}
      chart={
        w.rows.length ? (
          <>
            <Timeline window={w} today={today} onOpen={openGame} ariaLabel={`Play timeline for ${periodName}: ${plural(w.rows.length + w.more, "game", "games")}. Switch to Table for the dates.`} />
            {w.more ? <p className="tl-more">and {w.more} more. Switch to Table or pick a shorter period.</p> : null}
          </>
        ) : (
          <p className="chart-empty">Nothing started or finished in {periodName}.</p>
        )
      }
      table={
        w.rows.length ? (
          <>
            <Table
              wide
              head={["Game", "Started", "Finished", "Days", "State"]}
              rows={w.rows.map((r) => {
                const label = TIMELINE_STATES.find((s) => s.state === r.state)!.label;
                return [
                  <button key="t" type="button" className="tl-link" onClick={() => openGame(r.gameId)}>{r.title}</button>,
                  r.state === "finished" && !r.startKnown ? "Start date unknown" : dayMonth(r.start),
                  r.state === "finished" ? dayMonth(r.end) : "—",
                  r.state === "finished" && !r.startKnown ? "—" : daysBetween(r.start, r.end) + 1,
                  label,
                ];
              })}
            />
            {w.more ? <p className="tl-more">and {w.more} more.</p> : null}
          </>
        ) : (
          <p className="chart-empty">Nothing started or finished in {periodName}.</p>
        )
      }
    />
  );
}

/* ── Time to finish ── */

function TimeToFinishPanel() {
  return (
    <WithCharts title="Time to finish" hue="done">
      {(d) => {
        const { buckets, noStart } = d.timeToFinish;
        const total = sum(buckets.map((b) => b.count));
        const groups: BarGroup[] = buckets.map((b) => ({
          label: b.label,
          fullLabel: b.label,
          values: [b.count],
          tip: <><b>{b.label}</b><br />{plural(b.count, "game", "games")}{total ? `, ${formatPercent(b.count / total)}` : ""}</>,
        }));
        return (
          <ChartCard
            title="Time to finish"
            hue="done"
            sub={total ? `${plural(total, "finished game", "finished games")} with a start date` : undefined}
            empty={total ? undefined : "No finished games with a start date yet. Start a game with a date and finish it to see how long it took."}
            note={noStart > 0 ? `${plural(noStart, "finished game has", "finished games have")} no start date.` : undefined}
            chart={<GroupedBars className="cc-chart" labelW={90} groups={groups} series={[{ name: "Games", color: "var(--h-done)" }]} ariaLabel={`How long ${total} finished games took, from start to finish.`} />}
            table={<Table head={["Time taken", "Games", "Share"]} rows={buckets.map((b) => [b.label, b.count, total ? formatPercent(b.count / total) : "—"])} />}
          />
        );
      }}
    </WithCharts>
  );
}

/* ── Looking back ── */

const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const markWords = ({ monthsAgo: n, exact }: LookBackRow) => `${exact ? "" : "About "}${n < 12 ? plural(n, "month", "months") : plural(n / 12, "year", "years")} ago`;

/** The page leaves this card out when there is nothing to show; only Edit dashboard draws the empty one. */
function LookBackPanel() {
  const q = useInsights();
  const index = useGameIndex();
  const openGame = useOpenGame();
  return (
    <Panel className="lookback" hue="done" title="Looking back">
      {q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : !q.data ? (
        <div aria-hidden="true"><Skeleton heights={[56]} /></div>
      ) : q.data.lookBack.length === 0 ? (
        <p className="lb-none">Nothing was finished, started or played around this day in the past, so there is nothing to look back on yet.</p>
      ) : (
        <ul className="lb-list">
          {q.data.lookBack.map((r) => (
            <li key={r.gameId}>
              <button type="button" className="lb-row" data-game-id={r.gameId} onClick={() => openGame(r.gameId)}>
                <GameArt game={index.data?.find((g) => g.id === r.gameId) ?? { id: r.gameId, title: r.title }} w={92} />
                <span className="lb-text">
                  <span className="lb-when">{markWords(r)}</span>
                  <span className="lb-what">You {r.kind} <b>{r.title}</b></span>
                  <span className="lb-date">{r.score != null ? <span className="lb-score">Score {r.score}/10</span> : null}<span>{longDate(r.date)}</span></span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ── Backlog age ── */

/** "1y 4m", "7 months" or "12 days". */
const waited = ({ months, days }: { months: number; days: number }) =>
  months >= 12 ? `${Math.floor(months / 12)}y${months % 12 ? ` ${months % 12}m` : ""}` : months ? plural(months, "month", "months") : plural(days, "day", "days");

function BacklogAgePanel() {
  return (
    <WithData q={useInsights()} title="Backlog age" hue="backlog">
      {(d) => <BacklogAgeBody age={d.backlogAge} />}
    </WithData>
  );
}

function BacklogAgeBody({ age: a }: { age: BacklogAge }) {
  const openGame = useOpenGame();
  const { unknownImport: imported, unknownNoDate: undated } = a;
  const unknown = [
    imported ? `${plural(imported, "game only has", "games only have")} the day you imported ${imported === 1 ? "it" : "them"}` : null,
    undated ? `${imported ? `${undated} ${undated === 1 ? "has" : "have"}` : plural(undated, "game has", "games have")} no "Got it on" date` : null,
  ].filter(Boolean);
  const note = unknown.length ? (
    <span>
      {unknown.join(", and ")}.{" "}
      <Link to="/settings" hash="steam" state={{ stRow: "Purchase dates from Steam" } as Record<string, unknown>} className="age-link">Get the real dates from Steam</Link>
    </span>
  ) : undefined;
  const list = a.median === null;
  const longest = (
    <>
      <h3 className="sub-h">{list ? "Waiting" : "Waiting longest"}</h3>
      <ol className="age-list">
        {a.oldest.map((g) => (
          <li key={g.gameId}>
            <button type="button" className="rowlink" data-game-id={g.gameId} onClick={() => openGame(g.gameId)}>{g.title}</button>
            <span className="num" title={`Since ${longDate(g.since)}`}>{waited(g)}</span>
          </li>
        ))}
      </ol>
    </>
  );
  return (
    <ChartCard
      title="Backlog age"
      hue="backlog"
      plain={list}
      sub={a.median ? (a.median.days ? `Half of your backlog has waited more than ${waited(a.median)}` : "Half of your backlog was added today") : undefined}
      empty={a.total === 0 ? "Nothing is waiting in your backlog." : a.known === 0 ? note : undefined}
      note={note}
      chart={
        list ? longest : (
          <div className="age-bars">
            <HBarList
              headers={["Games"]}
              rows={a.buckets.map((b) => ({ key: b.label, label: b.label, value: b.count, color: "var(--h-backlog)", cells: [b.count], tip: <><b>{b.label}</b><br />{plural(b.count, "game", "games")}, {formatPercent(b.count / a.known)}</> }))}
            />
          </div>
        )
      }
      table={<Table head={["Waited", "Games", "Share"]} rows={a.buckets.map((b) => [b.label, b.count, formatPercent(b.count / a.known)])} />}
      after={list ? null : longest}
    />
  );
}

/* ── Genres ── */

const GENRE_BARS = 8;
/** The colours the app gives backlog, playing and completed. Owned is a tint: Lamplight has one colour for the first two. */
const GENRE_SERIES = [
  { name: "Owned", color: "color-mix(in srgb, var(--h-backlog) 45%, transparent)" },
  { name: "Started", color: "var(--h-play)" },
  { name: "Finished", color: "var(--h-done)" },
] as const;

function GenresPanel() {
  return (
    <WithData q={useInsights()} title="Genres">
      {(d) => <GenresBody spread={d.genres} />}
    </WithData>
  );
}

function GenresBody({ spread }: { spread: GenreSpread }) {
  const { rows, known, unknown } = spread;
  const [owned, started, finished] = GENRE_SERIES;
  return (
    <ChartCard
      title="Genres"
      sub={genreSentence(spread) ?? undefined}
      empty={rows.length ? undefined : known + unknown === 0 ? "Your library is empty, so there are no genres to show yet." : "None of your games has a genre yet."}
      note={`A game counts under each of its genres.${unknown ? ` ${plural(unknown, "game has", "games have")} no genre yet.` : ""}`}
      chart={
        <div className="genre-bars">
          <ul className="legend" aria-label="Series">
            {GENRE_SERIES.map((s) => (
              <li key={s.name}><span className="sw" style={{ background: s.color }} />{s.name}</li>
            ))}
          </ul>
          <HBarList
            headers={GENRE_SERIES.map((s) => s.name)}
            rows={rows.slice(0, GENRE_BARS).map((r) => ({
              key: r.name,
              label: r.name,
              value: r.owned,
              color: owned.color,
              layers: [{ value: r.started, color: started.color }, { value: r.finished, color: finished.color }],
              cells: [r.owned, r.started, r.finished],
              tip: <><b>{r.name}</b><br />{r.owned} owned, {r.started} started, {r.finished} finished</>,
            }))}
          />
        </div>
      }
      table={
        <div className="genre-table">
          <Table head={["Genre", ...GENRE_SERIES.map((s) => s.name), "Share finished"]} rows={rows.map((r) => [r.name, r.owned, r.started, r.finished, formatPercent(r.finished / r.owned)])} />
        </div>
      }
    />
  );
}

/* ── New or older games ── */

function ReleaseAgePanel() {
  return (
    <WithData q={useInsights()} title="New or older games">
      {(d) => <ReleaseAgeBody split={d.releaseAge} />}
    </WithData>
  );
}

function ReleaseAgeBody({ split }: { split: ReleaseAgeSplit }) {
  const { year, total, groups } = split;
  const share = (minutes: number) => formatPercent(minutes / total);
  return (
    <ChartCard
      title="New or older games"
      sub={releaseAgeSentence(split) ?? undefined}
      empty={total ? undefined : `No play time in ${year} yet.`}
      note={"Hours without a day count in the year you finished or last played the game."}
      chart={
        <div className="release-bars">
          <HBarList
            headers={["Time", "Share"]}
            rows={groups.map((g) => ({ key: g.id, label: g.label, value: g.minutes, color: "var(--h-play)", cells: [formatDuration(g.minutes), share(g.minutes)], tip: <><b>{g.label}</b><br />{formatDuration(g.minutes)}, {share(g.minutes)}</> }))}
          />
        </div>
      }
      table={<Table head={["Age", "Time", "Share"]} rows={groups.map((g) => [g.label, formatDuration(g.minutes), share(g.minutes)])} />}
    />
  );
}

/* ── Playing habits ── */

function HabitsPanel() {
  return (
    <WithData q={useInsights()} title="Playing habits" hue="play">
      {(d) => <HabitsBody habits={d.habits} time={d.timeOfDay} />}
    </WithData>
  );
}

function HabitsBody({ habits: h, time }: { habits: Habits; time?: TimeOfDay }) {
  const sentence = habitSentence(h);
  const days = h.weekdays.map((d, i) => ({ ...d, name: WEEKDAYS[i]!, top: i === h.favourite }));
  return (
    <ChartCard
      title="Playing habits"
      hue="play"
      sub={sentence}
      empty={days.length ? undefined : sentence}
      note={h.weekdaysFrom ? `Average per weekday since ${longDate(h.weekdaysFrom)}, days without play included.` : undefined}
      chart={
        <div className="habit-bars">
          <HBarList
            headers={["Average"]}
            rows={days.map((d) => ({
              key: d.name,
              label: d.name,
              tag: d.top ? "Most" : undefined,
              value: d.minutes,
              color: h.favourite === null || d.top ? "var(--h-play)" : "color-mix(in srgb, var(--h-play) 58%, transparent)",
              cells: [habitTime(d.minutes)],
              tip: <><b>{d.name}: {habitTime(d.minutes)} on average</b><br />Played on {d.played} of {d.days}</>,
            }))}
          />
        </div>
      }
      table={<Table head={["Weekday", "Average", "Days played"]} rows={days.map((d) => [d.top ? `${d.name} (most)` : d.name, habitTime(d.minutes), `${d.played} of ${d.days}`])} />}
      below={time ? (view) => <TimeOfDayPart time={time} view={view} /> : undefined}
    />
  );
}

/** The hours of the day, from the play whose time is known. */
function TimeOfDayPart({ time: t, view }: { time: TimeOfDay; view: "chart" | "table" }) {
  const sentence = timeOfDaySentence(t);
  const span = (hour: number) => `${hourClock(hour)} to ${hourClock(hour + 1)}`;
  return (
    <div className="tod">
      <h3>Time of day</h3>
      {t.hours.length === 0 ? (
        <p className="tod-say">{timeOfDayThin(t)}</p>
      ) : (
        <>
          {sentence ? <p className="tod-say">{sentence}</p> : null}
          {view === "chart" ? (
            <DayBars
              className="tod-chart"
              hue="play"
              labelEvery={6}
              ariaLabel={`Time played in each hour of the day. ${sentence ?? ""}`.trim()}
              bars={t.hours.map((minutes, hour) => ({ label: hourClock(hour), fullLabel: span(hour), minutes, tip: <><b>{span(hour)}</b><br />{habitTime(minutes)}</> }))}
            />
          ) : (
            <Table head={["Hour", "Time played"]} rows={t.hours.map((minutes, hour) => [span(hour), habitTime(minutes)])} />
          )}
          <p className="foot-note">From {habitTime(t.minutes)} of play with a known time, over the last 12 months. Time you log by hand isn't in it.</p>
        </>
      )}
    </div>
  );
}

/* ── What you spent ── */

function SpendingPanel() {
  return (
    <WithData q={useInsights()} title="What you spent">
      {(d) => <SpendingBody spending={d.spending ?? { currencies: [], unpriced: 0 }} />}
    </WithData>
  );
}

function SpendingBody({ spending }: { spending: Spending }) {
  const openGame = useOpenGame();
  const [pick, setPick] = useState<string | null>(null);
  const c = spending.currencies.find((x) => x.currency === pick) ?? spending.currencies[0];
  const money = (minor: number) => formatMinor(minor, c!.currency);
  const notes = [
    c?.undated ? `${plural(c.undated, "priced game has", "priced games have")} no "Got it on" date, so ${c.undated === 1 ? "it is" : "they are"} in no year.` : "",
    spending.unpriced ? `${plural(spending.unpriced, "owned game has", "owned games have")} no price yet.` : "",
  ].filter(Boolean);
  const noYears = <p className="spend-none">No priced game has a "Got it on" date, so there is nothing to show by year.</p>;
  return (
    <ChartCard
      title="What you spent"
      sub={c ? `${money(c.totalMinor)} on ${plural(c.games, "game", "games")}, ${money(c.averageMinor)} each on average` : undefined}
      empty={c ? undefined : "No prices yet. Open a game and pick Price paid from More, or right-click it."}
      controls={
        spending.currencies.length > 1 ? (
          <div className="seg-ctl" role="group" aria-label="Currency">
            {spending.currencies.map((x) => (
              <button key={x.currency} type="button" aria-pressed={x.currency === c?.currency} onClick={() => setPick(x.currency)}>
                {x.currency}
              </button>
            ))}
          </div>
        ) : null
      }
      note={notes.length ? notes.join(" ") : undefined}
      chart={
        c && c.years.length ? (
          <div className="spend-bars">
            <HBarList
              headers={["Spent"]}
              rows={c.years.map((y) => ({ key: String(y.year), label: String(y.year), value: y.totalMinor, color: "var(--h-done)", cells: [money(y.totalMinor)], tip: <><b>{y.year}: {money(y.totalMinor)}</b><br />{plural(y.games, "game", "games")}</> }))}
            />
          </div>
        ) : (
          noYears
        )
      }
      table={c && c.years.length ? <Table head={["Year", "Spent", "Games"]} rows={c.years.map((y) => [y.year, money(y.totalMinor), y.games])} /> : noYears}
      after={
        c ? (
          <div className="spend-cheap">
            <h3>Lowest cost per hour</h3>
            {c.cheapest.length ? (
              <ol>
                {c.cheapest.map((g) => (
                  <li key={g.gameId}>
                    <button type="button" className="rowlink" data-game-id={g.gameId} onClick={() => openGame(g.gameId)}>
                      {g.title}
                    </button>
                    <b>{money(g.perHourMinor)} an hour</b>
                    <span>{money(g.paidMinor)}, {formatDuration(g.minutes)} played</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="spend-none">Shows once a game you paid for has an hour of play.</p>
            )}
          </div>
        ) : null
      }
    />
  );
}

/* ── Who you play with ── */

const PEOPLE_ROWS = 10;

function PeoplePanel() {
  return (
    <WithData q={useInsights()} title="Who you play with">
      {(d) => {
        const all = d.people ?? [];
        const more = all.length - PEOPLE_ROWS;
        return (
          <ChartCard
            title="Who you play with"
            plain
            empty={all.length ? undefined : "No names yet. Add who you played with on a game's Runs tab, or when you mark it complete."}
            note={more > 0 ? `And ${more} more.` : undefined}
            chart={
              <div className="people-table">
                <Table
                  head={["Name", "Games", "Time played"]}
                  rows={all.slice(0, PEOPLE_ROWS).map((p) => [
                    <Link to="/completed" search={{ with: p.name } as never} className="rowlink">{p.name}</Link>,
                    p.games,
                    formatDuration(p.minutes),
                  ])}
                />
              </div>
            }
            table={null}
          />
        );
      }}
    </WithData>
  );
}

/** Panel id (see panels.ts) to its component. */
export const CHART_PANELS: Record<string, ComponentType> = {
  heatmap: PlayCalendarPanel,
  hoursweek: HoursPerWeek,
  habits: HabitsPanel,
  spending: SpendingPanel,
  people: PeoplePanel,
  startedfinished: StartedFinished,
  scorespread: ScoreSpread,
  backlogtime: BacklogOverTime,
  platformsplayed: PlatformsPlayed,
  timeline: PlayTimelinePanel,
  timeToFinish: TimeToFinishPanel,
  onthisday: LookBackPanel,
  backlogage: BacklogAgePanel,
  genres: GenresPanel,
  releaseage: ReleaseAgePanel,
};

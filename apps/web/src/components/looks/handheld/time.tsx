import { useMemo, useState } from "react";
import { addDays, formatDuration, pluralize, weekSummary, yearOf, SOURCE_LABEL, type ExtraGoal } from "@gt/core";
import { shortDate } from "../../../lib/dates.ts";
import { sessionsFrom } from "../../../lib/prefetch.ts";
import { useAchievements, useGameIndex, useSessions, useSettings, useSetup, useStats } from "../../../lib/queries.ts";
import { usePhone } from "../../../lib/use-media.ts";
import { useGameDrawer } from "../../../router.tsx";
import { GoalEditor } from "../../dashboard/ExtraGoals.tsx";
import { buildRhythm } from "../../dashboard/rhythm.ts";
import { ErrorState, Icon, Skel } from "../../ui.tsx";
import { expectedSoFar, goalWord, goalZones, GOAL_WORDS, lastSevenDays } from "./lib.ts";
import { noPaceYet } from "../../../lib/firstDay.ts";
import { AchievementsIcon } from "../../icons/OwnIcon.tsx";

/* Goals, the last seven days and the tape of the last weeks. */

const utc = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
const count = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const hours = (h: number) => formatDuration(Math.round(h * 60));

interface GoalRowData {
  id: string;
  name: string;
  value: number;
  goal: number;
  expected: number | null;
  slack: number;
  show: (n: number) => string;
  /** The value in words when `value` is rounded: an hour goal's exact time. */
  shown?: string;
  say: string;
  /** Null: say where it stands without a verdict. */
  word: ReturnType<typeof goalWord> | null;
}

function GoalRow({ g }: { g: GoalRowData }) {
  const z = goalZones(g.value, g.goal, g.expected, g.slack);
  return (
    <div className="hh-goal" data-goal={g.id}>
      <div className="hh-goal-head">
        <h3>{g.name}</h3>
        <p className="hh-goal-num"><b>{g.shown ?? g.show(g.value)}</b> of {g.show(g.goal)}</p>
      </div>
      <div className="hh-gbar" role="progressbar" aria-label={g.name} aria-valuemin={0} aria-valuemax={g.goal} aria-valuenow={Math.min(g.value, g.goal)} aria-valuetext={`${g.shown ?? g.show(g.value)} of ${g.show(g.goal)}${g.word ? `, ${GOAL_WORDS[g.word].toLowerCase()}` : ""}`}>
        {g.expected !== null ? (
          <>
            <span className="hh-zone lo" style={{ left: 0, width: `${z.lo}%` }} />
            <span className="hh-zone on" style={{ left: `${z.lo}%`, width: `${z.hi - z.lo}%` }} />
            <span className="hh-zone hi" style={{ left: `${z.hi}%`, right: 0 }} />
          </>
        ) : null}
        <span className="hh-fill" style={{ width: `${z.fill}%` }} />
        <span className="hh-mark" style={{ left: `${z.mark}%` }} aria-hidden="true"><small>goal</small></span>
      </div>
      <p className="hh-say">{g.word ? <b data-word={g.word}>{GOAL_WORDS[g.word]}. </b> : null}{g.say}</p>
    </div>
  );
}

const GOAL_UNITS: Record<ExtraGoal["kind"], { unit: string; period: "week" | "month" }> = {
  weekHours: { unit: "", period: "week" },
  monthHours: { unit: "", period: "month" },
  monthAchievements: { unit: "achievements", period: "month" },
  monthGames: { unit: "games", period: "month" },
};

export function Goals() {
  const stats = useStats();
  const setup = useSetup().data?.setup;
  const settings = useSettings().data;
  if (stats.isError) return <ErrorState error={stats.error} retry={() => void stats.refetch()} />;
  if (!stats.data) return <section className="hh-sec" aria-busy="true"><div className="hh-head"><h2>Goals</h2></div><Skel h={180} r={12} /></section>;
  const { goal, statsYear, today, tiles, completionsByMonth: cbm, extraGoals = [] } = stats.data;
  const past = statsYear < yearOf(today);
  // Nothing finished yet, or no goal of your own: there is no pace to be behind.
  const fresh = noPaceYet(tiles, setup);
  const expected = past || fresh ? null : goal.expectedByToday;
  const rows: GoalRowData[] = [{
    id: "year",
    name: `Games finished in ${statsYear}`,
    value: goal.done,
    goal: goal.goal,
    expected,
    slack: 0.5,
    show: count,
    word: fresh ? null : past ? (goal.done >= goal.goal ? "done" : "behind") : goalWord(goal.done, goal.goal, expected, 0.5),
    say: fresh
      ? `${goal.goal - goal.done} to go.`
      : goal.done >= goal.goal
      ? `${statsYear} is in the bag.`
      : past
        ? `${goal.goal - goal.done} short of the goal.`
        : `${expected !== null ? `Today's pace is ${count(Math.round(expected * 10) / 10)} ${expected === 1 ? "game" : "games"}. ` : ""}On course for ${Math.round(tiles.onPaceFor.value)}.`,
  }];
  for (const x of extraGoals) {
    const { unit, period } = GOAL_UNITS[x.kind];
    const inHours = unit === "";
    const exp = expectedSoFar(period, x.goal, today);
    const slack = x.kind === "monthGames" ? 0.5 : 1;
    const show = inHours ? hours : count;
    rows.push({
      id: x.kind,
      name: x.label,
      value: x.done,
      shown: x.minutes === undefined ? undefined : formatDuration(x.minutes),
      goal: x.goal,
      expected: exp,
      slack,
      show,
      word: goalWord(x.done, x.goal, exp, slack),
      say: x.done >= x.goal ? (period === "week" ? "Reached this week." : "Reached this month.") : `Today's pace is ${inHours ? hours(exp) : `${count(Math.round(exp * 10) / 10)} ${unit}`}.`,
    });
  }
  return (
    <section className="hh-sec hh-goals" aria-labelledby="hh-goals-h">
      <div className="hh-head">
        <h2 id="hh-goals-h">Goals</h2>
        <span className="hh-grow" />
        <GoalEditor stats={stats.data} settings={settings} />
      </div>
      {rows.map((g) => <GoalRow key={g.id} g={g} />)}
      <details className="hh-more">
        <summary>By month</summary>
        <table className="ct">
          <thead><tr><th>Month</th><th className="n">Games</th><th className="n">Hours</th><th className="n">Avg score</th></tr></thead>
          <tbody>
            {cbm.months.map((m) => (
              <tr key={m.month}>
                <td>{utc(`${cbm.year}-${String(m.month).padStart(2, "0")}-01`, { month: "long" })}</td>
                <td className="n">{m.games}</td>
                <td className="n">{m.minutes ? formatDuration(m.minutes) : <span className="dash">—</span>}</td>
                <td className="n">{m.avgScore != null ? m.avgScore.toFixed(1) : <span className="dash">—</span>}</td>
              </tr>
            ))}
            <tr className="total"><td>Total</td><td className="n">{cbm.total.games}</td><td className="n">{formatDuration(cbm.total.minutes)}</td><td /></tr>
          </tbody>
        </table>
      </details>
    </section>
  );
}

/** `console`: on the dashboard's screen, where the headline above already gives this week's hours. */
export function Week({ today, console: onScreen }: { today: string; console?: boolean }) {
  const sessions = useSessions({ from: sessionsFrom(today) });
  const ach = useAchievements();
  const index = useGameIndex();
  const drawer = useGameDrawer();
  const data = sessions.data;
  const days = useMemo(() => lastSevenDays(data ?? [], today), [data, today]);
  const w = useMemo(() => weekSummary(data ?? [], ach.data ?? [], today), [data, ach.data, today]);
  const max = Math.max(1, ...days.map((d) => d.minutes));
  const total = days.reduce((a, d) => a + d.minutes, 0);
  const title = (gameId: number) => index.data?.find((x) => x.id === gameId)?.title ?? "A game";
  const recent = useMemo(() => [...(data ?? [])].filter((s) => s.playedOn >= addDays(today, -13)).sort((a, b) => b.playedOn.localeCompare(a.playedOn) || b.id - a.id).slice(0, 6), [data, today]);
  return (
    <section className="hh-sec" aria-labelledby="hh-week-h" aria-busy={!data}>
      <div className="hh-head">
        <h2 id="hh-week-h">Last 7 days</h2>
        {data ? <p>{formatDuration(total)}</p> : null}
      </div>
      {!data ? <Skel h={180} r={12} /> : (
        <>
          <ol className="hh-week" aria-label="Time played on each of the last seven days">
            {days.map((d) => (
              <li key={d.date}>
                <span className="hh-wv">{d.minutes ? formatDuration(d.minutes) : <span className="vh">Nothing</span>}</span>
                <span className="hh-wbar" aria-hidden="true">{d.minutes ? <i style={{ height: `${Math.max(4, (d.minutes / max) * 100)}%` }} /> : null}</span>
                <span className="hh-wd">{d.date === today ? <b>Today</b> : utc(d.date, { weekday: "short" })}</span>
              </li>
            ))}
          </ol>
          <p className="hh-line">
            {onScreen ? (
              `${pluralize(w.days, "day")} played this week, ${w.deltaMin === 0 ? "the same time as" : `${formatDuration(Math.abs(w.deltaMin))} ${w.deltaMin > 0 ? "more" : "less"} than`} by this point last week. Last week ${formatDuration(w.lastMin)}.`
            ) : (
              <>
                This week {formatDuration(w.thisMin)} over {pluralize(w.days, "day")}
                {w.deltaMin === 0 ? ", the same as by this point last week" : `, ${formatDuration(Math.abs(w.deltaMin))} ${w.deltaMin > 0 ? "more" : "less"} than by this point last week`}. Last week {formatDuration(w.lastMin)}.
              </>
            )}
          </p>
          {w.unlockCount ? (
            <div className="hh-unlocks">
              <p><Icon icon={AchievementsIcon} size={14} /> {pluralize(w.unlockCount, "achievement")} unlocked this week</p>
              <ul>
                {w.unlocks.map((u) => (
                  <li key={u.id ?? u.name}><button type="button" onClick={() => drawer.open(u.gameId)}>{u.name}<small>{title(u.gameId)}</small></button></li>
                ))}
              </ul>
            </div>
          ) : null}
          <details className="hh-more">
            <summary>Recent sessions</summary>
            {recent.length ? (
              <ul className="hh-sessions">
                {recent.map((s) => (
                  <li key={s.id}>
                    <span>{shortDate(s.playedOn, today)}</span>
                    <button type="button" className="rowlink" title={s.title} onClick={() => drawer.open(s.gameId)}>{s.title}</button>
                    <b>{formatDuration(s.minutes)}</b>
                    <small>{SOURCE_LABEL[s.source]}</small>
                  </li>
                ))}
              </ul>
            ) : <p className="hh-line">No sessions in the last two weeks.</p>}
          </details>
        </>
      )}
    </section>
  );
}

export function Tape({ today }: { today: string }) {
  const phone = usePhone();
  const weeks = phone ? 6 : 12;
  const sessions = useSessions({ from: sessionsFrom(today) });
  const r = useMemo(() => buildRhythm(sessions.data ?? [], today, weeks), [sessions.data, today, weeks]);
  const [numbers, setNumbers] = useState(false);
  const max = Math.max(1, ...r.days.map((d) => d.minutes));
  const columns = Array.from({ length: weeks }, (_, c) => {
    const days = r.days.slice(c * 7, c * 7 + 7);
    return { from: days[0]!.date, days, total: days.reduce((a, d) => a + d.minutes, 0), played: days.filter((d) => d.minutes > 0).length };
  });
  const daysPlayed = columns.reduce((a, c) => a + c.played, 0);
  const summary = `${formatDuration(r.totalMin)} on ${pluralize(daysPlayed, "day")}`;
  return (
    <section className="hh-sec hh-tape-sec" aria-labelledby="hh-tape-h" aria-busy={!sessions.data}>
      <div className="hh-head">
        <h2 id="hh-tape-h">The last {weeks} weeks</h2>
        {sessions.data ? <p>{summary}</p> : null}
        <span className="hh-grow" />
        <button type="button" className="btn sm" onClick={() => setNumbers((v) => !v)}>{numbers ? "Show ticks" : "Show numbers"}</button>
      </div>
      {!sessions.data ? <Skel h={110} r={12} /> : numbers ? (
        <table className="ct">
          <thead><tr><th>Week from</th><th className="n">Time</th><th className="n">Days</th></tr></thead>
          <tbody>
            {columns.map((c) => (
              <tr key={c.from}><td>{utc(c.from, { day: "numeric", month: "long" })}</td><td className="n">{formatDuration(c.total)}</td><td className="n">{c.played}</td></tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="hh-tape" role="img" aria-label={`Time played each day over ${weeks} weeks: ${summary}. Show numbers lists it week by week.`}>
          {columns.map((c) => (
            <div key={c.from} className="hh-wk">
              <div className="hh-wk-days">
                {c.days.map((d) => (
                  <i key={d.date} data-future={d.future || undefined} title={d.future ? undefined : `${utc(d.date, { weekday: "long", day: "numeric", month: "long" })}: ${d.minutes ? formatDuration(d.minutes) : "nothing"}`}>
                    {d.minutes ? <b style={{ height: `${Math.max(12, (d.minutes / max) * 100)}%` }} /> : null}
                  </i>
                ))}
              </div>
              <div className="hh-wk-foot"><span>{utc(c.from, { day: "numeric", month: "short" })}</span><b>{c.total ? formatDuration(c.total) : "0"}</b></div>
            </div>
          ))}
        </div>
      )}
      {sessions.data && r.sessionCount ? (
        <p className="hh-line">
          {r.streak.days > 1 ? `Longest streak ${r.streak.days} days. ` : ""}
          {r.favourite ? `Most play falls on a ${r.favourite.weekday}. ` : ""}
          {r.typicalMin ? `A usual day is ${formatDuration(r.typicalMin)}.` : ""}
        </p>
      ) : null}
    </section>
  );
}

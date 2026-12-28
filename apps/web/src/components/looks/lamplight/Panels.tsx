import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Check, Minus } from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { addDays, formatDuration, pluralize, SOURCE_LABEL, weekStartOf, weekSummary, type ExtraGoal } from "@gt/core";
import { sessionsFrom } from "../../../lib/prefetch.ts";
import { useAchievements, useGameIndex, useSessions, useSettings, useSetup, useStats } from "../../../lib/queries.ts";
import type { Dashboard } from "../../../lib/types.ts";
import { useGameDrawer } from "../../../router.tsx";
import { agoWords } from "../../dashboard/rhythm.ts";
import { GameArt, type ArtGame } from "../../GameArt.tsx";
import { Icon, Skeleton } from "../../ui.tsx";
import { elapsed, eveningFrom, eveningsText, usualEvening, zones, type ZoneState } from "./lampData.ts";
import { useSleeveTint } from "./tint.ts";
import { noPaceYet } from "../../../lib/firstDay.ts";

const day = (iso: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });

/** A game's art fields by id, for lists that only carry the id and title. */
function useArt() {
  const index = useGameIndex().data;
  const byId = useMemo(() => new Map((index ?? []).map((g) => [g.id, g])), [index]);
  return (id: number, title: string): ArtGame => byId.get(id) ?? { id, title };
}

/* ── Goals: a bar in three zones for the year and for each week or month goal ── */

const STATE: Record<ZoneState, { word: string; icon: typeof Check }> = {
  behind: { word: "Behind.", icon: ArrowDown },
  on: { word: "On pace.", icon: Minus },
  ahead: { word: "Ahead.", icon: ArrowUp },
  done: { word: "Done.", icon: Check },
};

/** `plain` replaces the verdict: no behind or ahead, just the words given. */
function ZoneRow({ name, value, goal, valueText, goalText, expected, slack, say, plain }: { name: string; value: number; goal: number; valueText: string; goalText: string; expected: number; slack: number; say: (s: ZoneState) => string; plain?: string }) {
  const z = zones(value, goal, expected, slack);
  const s = STATE[z.state];
  const words = z.state === "done" ? "Goal reached." : say(z.state);
  return (
    <div className="ll-goal">
      <p className="ll-goal-top">
        <span>{name}</span>
        <span className="ll-goal-val"><b className="num">{valueText}</b> of {goalText}</span>
      </p>
      <div className="ll-zones" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(value, goal)} aria-valuetext={`${valueText} of ${goalText}. ${plain ?? `${s.word} ${words}`}`}>
        <span className="z-behind" style={{ width: `${z.lo}%` }} />
        <span className="z-on" style={{ width: `${z.hi - z.lo}%` }} />
        <span className="z-ahead" />
        <i style={{ width: `${z.at}%` }} />
      </div>
      {plain ? (
        <p className="ll-goal-say"><span>{plain}</span></p>
      ) : (
        <p className={`ll-goal-say is-${z.state}`}>
          <Icon icon={s.icon} size={15} />
          <span><b>{s.word}</b> {words}</span>
        </p>
      )}
    </div>
  );
}

const UNIT_GOAL: Record<ExtraGoal["kind"], { period: "week" | "month"; hours: boolean }> = {
  weekHours: { period: "week", hours: true },
  monthHours: { period: "month", hours: true },
  monthAchievements: { period: "month", hours: false },
  monthGames: { period: "month", hours: false },
};

export function GoalZones({ stats }: { stats: Dashboard }) {
  const { goal, statsYear, today } = stats;
  const weekday = day(today, { weekday: "long" });
  const setup = useSetup().data?.setup;
  // Nothing finished yet, or no goal of your own: there is no pace to be behind.
  const fresh = noPaceYet(stats.tiles, setup);
  const expected = fresh ? 0 : (goal.expectedByToday ?? 0);
  return (
    <div className="ll-goals">
      <ZoneRow
        name={`Games finished in ${statsYear}`}
        value={goal.done}
        goal={goal.goal}
        valueText={String(goal.done)}
        goalText={String(goal.goal)}
        expected={expected}
        slack={0.5}
        plain={fresh ? `${goal.goal - goal.done} to go by 31 December.` : undefined}
        say={(s) => (s === "behind" ? `Pace says ${expected} finished by today.` : s === "ahead" ? `${expected} would be on pace for today.` : `${goal.goal - goal.done} to go by 31 December.`)}
      />
      {(stats.extraGoals ?? []).map((g) => {
        const kind = UNIT_GOAL[g.kind];
        const due = g.goal * elapsed(kind.period, today);
        const text = (n: number) => (kind.hours ? formatDuration(Math.round(n * 60)) : String(Math.round(n * 10) / 10));
        const end = kind.period === "week" ? "Sunday" : "the end of the month";
        // An hour goal reads in the exact time, so it matches the week's total.
        const at = g.minutes === undefined ? g.done : g.minutes / 60;
        return (
          <ZoneRow
            key={g.kind}
            name={g.label}
            value={g.done}
            goal={g.goal}
            valueText={text(at)}
            goalText={text(g.goal)}
            expected={due}
            slack={g.goal * 0.05}
            say={(s) => (s === "behind" ? `Pace says ${text(due)} by ${kind.period === "week" ? weekday : "today"}.` : s === "ahead" ? `${text(due)} would be on pace for ${kind.period === "week" ? weekday : "today"}.` : `${text(g.goal - at)} to go by ${end}.`)}
          />
        );
      })}
      <p className="ll-zone-key" aria-hidden="true">
        <span><i className="z-behind" />behind</span>
        <span><i className="z-on" />on pace for today</span>
        <span><i className="z-ahead" />ahead</span>
      </p>
    </div>
  );
}

/* ── Time played: the last weeks as bars, with the week goal as a line ── */

const WEEKS = 12;

/** `inStats`: on the Stats card, where the week in hand is already a goal line above, so the line reads the whole span. */
export function TimePlayed({ today, inStats }: { today: string; inStats?: boolean }) {
  const q = useSessions({ from: sessionsFrom(today) });
  const achievements = useAchievements();
  const index = useArt();
  const drawer = useGameDrawer();
  const settings = useSettings().data;
  const [table, setTable] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const sessions = q.data;
  const weeks = useMemo(() => {
    const first = weekStartOf((sessions ?? []).reduce((a, s) => (s.playedOn < a ? s.playedOn : a), today));
    return Array.from({ length: WEEKS }, (_, i) => {
      const start = addDays(weekStartOf(today), (i - WEEKS + 1) * 7);
      const end = addDays(start, 6);
      const mine = (sessions ?? []).filter((s) => s.playedOn >= start && s.playedOn <= end && s.minutes > 0);
      return { start, min: mine.reduce((a, s) => a + s.minutes, 0), days: new Set(mine.map((s) => s.playedOn)).size };
    }).filter((w) => w.start >= first);
  }, [sessions, today]);
  const head = (
    <div className="ll-head">
      <h2 id="ll-time">Time played</h2>
      {sessions?.length ? <button type="button" className="btn ghost" aria-pressed={table} onClick={() => setTable((t) => !t)}>{table ? "Show chart" : "Show table"}</button> : null}
    </div>
  );
  if (!sessions) return <section className="ll-sec" aria-labelledby="ll-time" aria-busy="true">{head}<Skeleton rows={5} height={30} /></section>;
  if (!sessions.length || !weeks.length)
    return <section className="ll-sec" aria-labelledby="ll-time">{head}<p className="ll-none">No sessions logged yet. Log time on a game and it shows up here, week by week.</p></section>;

  const goal = settings?.goals?.weekHours ? settings.goals.weekHours * 60 : null;
  const top = Math.ceil(Math.max(...weeks.map((w) => w.min), goal ?? 0, 240) / 240) * 240;
  const step = top > 1200 ? 600 : 240;
  const lines = Array.from({ length: Math.floor(top / step) }, (_, i) => (i + 1) * step).filter((v) => goal == null || Math.abs(v - goal) > top * 0.08);
  const last = weeks.length - 1;
  const shown = Math.min(at ?? last, last);
  const week = weeks[shown]!;
  const sum = weekSummary(sessions, achievements.data ?? [], today);
  const compare = sum.deltaMin === 0 ? "" : `, ${formatDuration(Math.abs(sum.deltaMin))} ${sum.deltaMin > 0 ? "more" : "less"} than by this point last week`;
  const total = weeks.reduce((a, w) => a + w.min, 0);
  const say = inStats && at == null ? `Last ${pluralize(weeks.length, "week")}: ${formatDuration(total)}.` : `${shown === last ? "This week so far" : `Week of ${day(week.start)}`}: ${formatDuration(week.min)}${week.days ? ` over ${pluralize(week.days, "day")}` : ""}${shown === last ? compare : ""}.`;
  const onKey = (e: KeyboardEvent) => {
    const to = e.key === "ArrowLeft" ? shown - 1 : e.key === "ArrowRight" ? shown + 1 : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to == null) return;
    e.preventDefault();
    setAt(Math.max(0, Math.min(last, to)));
  };
  return (
    <section className="ll-sec ll-time" aria-labelledby="ll-time">
      {head}
      {table ? (
        <table className="ct">
          <thead><tr><th>Week starting</th><th className="n">Days played</th><th className="n">Time</th></tr></thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.start}><td>{day(w.start)}</td><td className="n">{w.days}</td><td className="n">{formatDuration(w.min)}</td></tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <p className="ll-read" aria-live="polite">{say}</p>
          <div className="ll-chart" tabIndex={0} role="group" aria-label={`Hours played in each of the last ${weeks.length} weeks, ${formatDuration(total)} in all. Use the left and right arrow keys to read a week.`} onKeyDown={onKey} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}>
            {lines.map((v) => (
              <span key={v} className="ll-grid" style={{ bottom: `${(v / top) * 100}%` }}><small>{v / 60}h</small></span>
            ))}
            {goal != null ? <span className="ll-grid is-goal" style={{ bottom: `${(goal / top) * 100}%` }}><small>{formatDuration(goal)} goal</small></span> : null}
            <div className="ll-cols">
              {weeks.map((w, i) => (
                <span key={w.start} className={`${i === last ? "is-now" : ""}${at === i ? " is-at" : ""}`} onPointerEnter={() => setAt(i)} onClick={() => setAt(i)}>
                  <i style={{ height: `${(w.min / top) * 100}%` }} />
                </span>
              ))}
            </div>
          </div>
          <p className="ll-chart-x" aria-hidden="true">
            <span>{day(weeks[0]!.start)}</span>
            {weeks.length > 4 ? <span>{day(weeks[Math.floor(last / 2)]!.start)}</span> : null}
            <span>This week</span>
          </p>
        </>
      )}
      {sum.unlockCount ? (
        <p className="ll-unlocks">
          {pluralize(sum.unlockCount, "achievement")} unlocked this week:{" "}
          {sum.unlocks.map((u, i) => (
            <span key={u.id ?? u.name}>
              {i ? ", " : ""}
              <button type="button" title={index(u.gameId, "").title} onClick={() => drawer.open(u.gameId)}>{u.name}</button>
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}

/* ── Recent sessions and recently finished, as two plain lists ── */

export function LatestSessions({ today }: { today: string }) {
  const q = useSessions({ from: sessionsFrom(today) });
  const art = useArt();
  const drawer = useGameDrawer();
  return (
    <section className="ll-sec" aria-labelledby="ll-latest">
      <div className="ll-head">
        <h2 id="ll-latest">Recent sessions</h2>
        <Link to="/calendar" className="btn ghost">Open calendar</Link>
      </div>
      {!q.data ? <Skeleton rows={5} height={40} /> : q.data.length === 0 ? <p className="ll-none">Nothing logged in the last 12 weeks.</p> : (
        <ul className="ll-lines">
          {q.data.slice(0, 5).map((s) => (
            <li key={s.id}>
              <button type="button" data-game-id={s.gameId} onClick={() => drawer.open(s.gameId)}>
                <GameArt game={art(s.gameId, s.title)} variant="card" />
                <span className="ll-line-main">
                  <b>{s.title}</b>
                  <small>{agoWords(s.playedOn, today) === "Today" ? "Today" : day(s.playedOn)}{s.source === "manual" ? (s.note ? `, ${s.note}` : "") : `, ${SOURCE_LABEL[s.source]}`}</small>
                </span>
                <span className="ll-line-end num">{formatDuration(s.minutes)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Finished() {
  const stats = useStats().data;
  const art = useArt();
  const drawer = useGameDrawer();
  return (
    <section className="ll-sec" aria-labelledby="ll-fin">
      <div className="ll-head">
        <h2 id="ll-fin">Recently finished</h2>
        {stats ? <Link to="/completed" className="btn ghost">See all {stats.tiles.completedAllTime.value}</Link> : null}
      </div>
      {!stats ? <Skeleton rows={5} height={40} /> : stats.recentCompletions.length === 0 ? <p className="ll-none">Nothing finished yet.</p> : (
        <ul className="ll-lines">
          {stats.recentCompletions.slice(0, 5).map((c) => (
            <li key={c.completionId}>
              <button type="button" data-game-id={c.gameId} onClick={() => drawer.open(c.gameId)}>
                <GameArt game={art(c.gameId, c.title)} variant="card" />
                <span className="ll-line-main">
                  <b>{c.title}</b>
                  <small>{day(c.completedOn)}{c.playedMin != null ? `, ${formatDuration(c.playedMin)}` : ""}{c.platform ? `, ${c.platform}` : ""}</small>
                </span>
                <span className="ll-line-end num">{c.score != null ? `${c.score}/10` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ── Something new tonight: the top three of the backlog as big sleeves, each in its own colour ── */

function Pick({ game, title, sub, why, onOpen }: { game: ArtGame; title: string; sub: string; why?: string; onOpen: () => void }) {
  const vars = useSleeveTint(game);
  return (
    <button type="button" className="ll-pick" style={vars} data-game-id={game.id} onClick={onOpen}>
      <GameArt game={game} variant="card" />
      <span className="ll-pick-body">
        <b>{title}</b>
        <small>{sub}</small>
        {why ? <small>{why}</small> : null}
      </span>
    </button>
  );
}

export function Picks({ today }: { today: string }) {
  const stats = useStats().data;
  const recent = useSessions({ from: eveningFrom(today), to: today });
  const evening = useMemo(() => usualEvening(recent.data ?? []), [recent.data]);
  const art = useArt();
  const drawer = useGameDrawer();
  const sub = (min: number | null, platform: string | null) => {
    if (min == null) return platform ?? "Length unknown";
    const ev = eveningsText(min, evening);
    return `${formatDuration(min)} main story${ev ? `, ${ev}` : ""}`;
  };
  return (
    <section className="ll-sec" aria-labelledby="ll-picks">
      <div className="ll-head">
        <h2 id="ll-picks">If you want something new tonight</h2>
        <Link to="/backlog" className="btn ghost">See the whole backlog</Link>
      </div>
      {!stats ? <Skeleton rows={4} height={40} /> : stats.upNext.length === 0 ? <p className="ll-none">Nothing you own is waiting in the backlog.</p> : (
        <div className="ll-picks">
          {stats.upNext.slice(0, 3).map((g) => (
            <Pick key={g.gameId} game={art(g.gameId, g.title)} title={g.title} sub={sub(g.hltbMainMin, g.platform)} why={g.reason} onOpen={() => drawer.open(g.gameId)} />
          ))}
        </div>
      )}
    </section>
  );
}

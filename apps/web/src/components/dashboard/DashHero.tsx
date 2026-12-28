import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { addDays, buildRuns, formatDuration, formatPercent, pluralize, runLengthText, targetMinutes, weekSummary } from "@gt/core";
import { useAchievements, useGame, useGameIndex, usePlaying, useSessions, useSettings, useSetup, useStats } from "../../lib/queries.ts";
import { noPaceYet } from "../../lib/firstDay.ts";
import type { Dashboard } from "../../lib/types.ts";
import { usePinned } from "../../lib/pin.ts";
import { useGameDrawer } from "../../router.tsx";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { RunRing } from "../drawer/RunsTab.tsx";
import { pickHero } from "../playing/order.ts";
import { useShowProgress, type PlayingItem } from "../playing/parts.tsx";
import { TimerButton } from "../time/TimerButton.tsx";
import { sampleMood, type Mood } from "../wrapped/mood.ts";
import { EmptyState, GameArt, Icon, Skel, Warn } from "../ui.tsx";
import { ExtraGoalRows, GoalEditor, goalSegments } from "./ExtraGoals.tsx";
import { agoWords } from "./rhythm.ts";
import { NextGameLink } from "../playing/NothingOn.tsx";
import { AchievementsIcon, TimeIcon } from "../icons/OwnIcon.tsx";
import "../../styles/runs.css";
import "../../styles/dash-hero.css";

/** A calm hero for the pinned game and a "This week" strip beside it. `goal` puts the year goal in that strip. */
export function DashHero({ today, goal }: { today: string; goal?: boolean }) {
  const q = usePlaying();
  const pinned = usePinned();
  const day = q.data?.today || today;
  const progress = useShowProgress();
  const item = useMemo(() => (q.data ? pickHero(q.data.rows as PlayingItem[], pinned, day, progress) : undefined), [q.data, pinned, day, progress]);
  return (
    <section className="pn dh" aria-label="This week and the game on the go" aria-busy={!q.data}>
      {!q.data ? <Skel className="dh-sk" h={250} r={14} /> : item ? <Hero item={item} today={day} /> : (
        <div className="dh-card dh-empty"><EmptyState row title="Nothing on the go."><NextGameLink /></EmptyState></div>
      )}
      <WeekStrip today={day} goal={goal} />
    </section>
  );
}

function Hero({ item, today }: { item: PlayingItem; today: string }) {
  const { row: r, game: g, playthrough: pt } = item;
  const drawer = useGameDrawer();
  const detail = useGame(r.gameId);
  const mine = useSessions({ gameId: r.gameId });
  const [logging, setLogging] = useState(false);
  const [mood, setMood] = useState<Mood | null>(null);
  useEffect(() => {
    let live = true;
    void sampleMood(g).then((m) => live && setMood(m));
    return () => { live = false; };
  }, [g]);
  const run = useMemo(() => (detail.data ? buildRuns(detail.data.game, detail.data.playthroughs, detail.data.completions).find((x) => x.playthroughId === pt.id) : undefined), [detail.data, pt.id]);
  const target = detail.data ? targetMinutes(pt, detail.data.game) : r.targetMin;
  const showProgress = useShowProgress();
  const frac = showProgress && target && target > 0 ? r.playedMin / target : null;
  // With progress off there is no ring: the time played and the game's length are said instead.
  const totals = showProgress ? null : [`${formatDuration(r.playedMin)} played`, runLengthText(pt, detail.data ? detail.data.game : g)].filter(Boolean).join(" · ");
  const lastDayMin = r.lastPlayedOn ? (mine.data ?? []).filter((s) => s.playedOn === r.lastPlayedOn).reduce((a, s) => a + s.minutes, 0) : 0;
  const last = r.lastPlayedOn ? `Last played ${agoWords(r.lastPlayedOn, today).toLowerCase()}${lastDayMin > 0 ? ` · ${formatDuration(lastDayMin)}` : ""}` : "Not played yet";
  const style = mood ? ({ "--mood": mood.mood, "--deep": mood.deep } as CSSProperties) : undefined;
  const toBeat = showProgress && !g.ongoing && g.hltbMainMin ? `About ${formatDuration(g.hltbMainMin).replace(/ 00m$/, "")} to beat.` : "";
  const where = [r.currentArea ? `You're in ${r.currentArea.replace(/\.$/, "")}.` : "", toBeat].filter(Boolean).join(" ");
  return (
    <div className="dh-card dh-hero" data-game-id={r.gameId} style={style} data-mood={mood ? "" : undefined}>
      <GameArt game={g} variant="hero" className="dh-bg" />
      <div className="dh-body">
        <p className="dh-kicker">{run?.label ?? pt.name ?? "Current run"}</p>
        <h2 className="dh-title"><button type="button" onClick={() => drawer.open(r.gameId)}>{r.title}</button></h2>
        <p className="dh-last">{last}</p>
        {totals ? <p className="dh-last">{totals}</p> : null}
        {where ? <p className="dh-last">{where}</p> : null}
        <div className="dh-acts">
          <button type="button" className="btn primary" onClick={() => setLogging(true)}><Icon icon={TimeIcon} small /> Log time</button>
          <TimerButton gameId={r.gameId} title={r.title} />
          <button type="button" className="btn ghost dash-quiet" onClick={() => drawer.open(r.gameId)}>
            <Icon icon={ExternalLink} className="dash-phone-i" />
            <span>Open game</span>
          </button>
        </div>
      </div>
      {frac !== null ? <RunRing frac={frac} label={`${Math.round(frac * 100)}% of the ${formatDuration(target!)} target`} /> : null}
      {logging ? <LogTimeDialog playthroughId={pt.id} title={r.title} onClose={() => setLogging(false)} /> : null}
    </div>
  );
}

/** The year's goal, inside the week card: how far, one segment a month, and what it takes from here. */
function YearGoal({ stats }: { stats: Dashboard }) {
  const settings = useSettings().data;
  const setup = useSetup().data?.setup;
  const { goal, statsYear, today, tiles } = stats;
  const left = goal.goal - goal.done;
  const year = Number(today.slice(0, 4));
  const say = left <= 0 ? "Goal reached." : statsYear === year ? `${left === 1 ? "One" : left} more by 31 December reaches it.` : statsYear < year ? `${left} short of the goal.` : "";
  return (
    <div className="dh-goal">
      <div className="dh-goal-head">
        <h4>{statsYear} goal</h4>
        <span><b>{goal.done}</b> of {goal.goal} finished</span>
        <GoalEditor stats={stats} settings={settings} />
      </div>
      <div className="dh-bar" role="img" aria-label={`${goal.done} of ${pluralize(goal.goal, "game")} finished in ${statsYear}, by month.${goal.expectedByToday !== null ? ` ${goal.expectedByToday} expected by today.` : ""}`}>
        {goalSegments(stats).map((m) => (m.value ? <i key={m.label} className={m.current ? "now" : undefined} style={{ flexGrow: m.value }} title={`${m.label}: ${m.value} finished`} /> : null))}
        {left > 0 ? <i className="left" style={{ flexGrow: left }} title={`${left} to go`} /> : null}
      </div>
      {say ? <p className="dh-goal-say">{say}</p> : null}
      {goal.behind > 0 && !noPaceYet(tiles, setup) ? <Warn>{goal.behind} behind the pace for {goal.goal}</Warn> : null}
    </div>
  );
}

/** Midnight's year goal in the "This week" column: one line and one thin bar. */
function SlimYearGoal({ stats }: { stats: Dashboard }) {
  const settings = useSettings().data;
  const setup = useSetup().data?.setup;
  const { goal, statsYear, tiles } = stats;
  const behind = goal.behind > 0 && !noPaceYet(tiles, setup);
  const text = `${goal.done} of ${pluralize(goal.goal, "game")} in ${statsYear}`;
  return (
    <div className="dh-goal slim">
      <div className="dh-goal-head">
        <h4><b className="num">{goal.done}</b> of {pluralize(goal.goal, "game")} in {statsYear}</h4>
        <GoalEditor stats={stats} settings={settings} />
      </div>
      <div className="dh-thin" role="progressbar" aria-label={`${statsYear} goal`} aria-valuemin={0} aria-valuemax={goal.goal} aria-valuenow={Math.min(goal.done, goal.goal)} aria-valuetext={text}>
        <i style={{ width: `${Math.min(100, (goal.done / Math.max(1, goal.goal)) * 100)}%` }} />
      </div>
      {behind ? <Warn>{goal.behind} behind the pace for {goal.goal}</Warn> : null}
    </div>
  );
}

/** `slim`: Midnight's drawing, with the week's hours goal under the week's figure and the year goal as one thin bar. */
export function WeekStrip({ today, goal, listAch, slim }: { today: string; goal?: boolean; listAch?: boolean; slim?: boolean }) {
  const sessions = useSessions({ from: addDays(today, -13), to: today });
  const ach = useAchievements();
  const stats = useStats();
  const drawer = useGameDrawer();
  const index = useGameIndex();
  // The latest achievements wait behind their number; Midnight has the room and lists them from the start.
  const [showAch, setShowAch] = useState(listAch === true);
  const w = useMemo(() => (sessions.data ? weekSummary(sessions.data, ach.data ?? [], today) : null), [sessions.data, ach.data, today]);
  // With the goal panel on the page, the games-this-month goal stays there.
  const allGoals = (stats.data?.extraGoals ?? []).filter((g) => goal || g.kind !== "monthGames");
  // Said once: the hours goal for the week is the bar under the week's hours, not another row.
  const weekGoal = slim ? allGoals.find((g) => g.kind === "weekHours") : undefined;
  const goals = weekGoal ? allGoals.filter((g) => g !== weekGoal) : allGoals;
  if (!w) return <div className="dh-card dh-week" aria-busy="true"><Skel h={190} r={12} /></div>;
  const up = w.deltaMin > 0;
  const title = (gameId: number) => index.data?.find((x) => x.id === gameId)?.title ?? "A game";
  return (
    <div className="dh-card dh-week">
      <h3 className="dh-wh">This week</h3>
      {w.thisMin === 0 ? (
        <p className="dh-none">Nothing logged yet this week</p>
      ) : (
        <div className="dh-big">
          <b className="num">{formatDuration(w.thisMin)}</b>
          <span className={`dh-delta${w.deltaMin === 0 ? "" : up ? " up" : " down"}`}>
            {w.deltaMin === 0 ? null : <Icon icon={up ? ArrowUp : ArrowDown} size={14} />}
            {w.deltaMin === 0 ? "Same as by this point last week" : `${formatDuration(Math.abs(w.deltaMin))} ${up ? "more" : "less"} than by this point last week`}
          </span>
        </div>
      )}
      {weekGoal ? (
        <div className="dh-wgoal">
          <div className="dh-thin" role="progressbar" aria-label={weekGoal.label} aria-valuemin={0} aria-valuemax={weekGoal.goal} aria-valuenow={Math.min(weekGoal.done, weekGoal.goal)}>
            <i style={{ width: `${Math.min(100, weekGoal.pct * 100)}%` }} />
          </div>
          <small>{weekGoal.done >= weekGoal.goal ? "Goal reached: " : ""}{formatPercent(weekGoal.pct)} of your {formatDuration(Math.round(weekGoal.goal * 60))} this week</small>
        </div>
      ) : null}
      <dl className="dh-facts">
        <div><dt>Last week</dt><dd className="num">{formatDuration(w.lastMin)}</dd></div>
        <div><dt>Sessions</dt><dd className="num">{w.sessions}</dd></div>
        <div><dt>Days played</dt><dd className="num">{w.days}</dd></div>
        <div>
          <dt>Achievements</dt>
          <dd className="num">
            {w.unlockCount ? (
              <button type="button" className="dh-ach-btn" aria-expanded={showAch} aria-controls="dh-ach" aria-label={`${pluralize(w.unlockCount, "achievement")} unlocked this week, show the latest`} onClick={() => setShowAch(!showAch)}>
                {w.unlockCount}
                <Icon icon={showAch ? ChevronUp : ChevronDown} size={14} />
              </button>
            ) : 0}
          </dd>
        </div>
      </dl>
      {showAch && w.unlocks.length ? (
        <div className="dh-ach" id="dh-ach">
          <h4><Icon icon={AchievementsIcon} size={14} /> {pluralize(w.unlockCount, "achievement")} unlocked</h4>
          <ul>
            {w.unlocks.map((u) => (
              <li key={u.id ?? u.name}>
                <button type="button" onClick={() => drawer.open(u.gameId)}><b>{u.name}</b><small>{title(u.gameId)}</small></button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {goal && stats.data ? (slim ? <SlimYearGoal stats={stats.data} /> : <YearGoal stats={stats.data} />) : null}
      <ExtraGoalRows rows={goals} />
    </div>
  );
}

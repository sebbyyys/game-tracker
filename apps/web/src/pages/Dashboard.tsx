import { Link } from "@tanstack/react-router";
import { AlertCircle, MoreHorizontal } from "lucide-react";
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { formatDuration, formatNumber, formatPercent, yearOf } from "@gt/core";
import type { Dashboard, Game, Playthrough, PlayingRow } from "../lib/types.ts";
import { MarkCompleteDialog } from "../components/actions/MarkCompleteDialog.tsx";
import { AddTime } from "../components/actions/AddTime.tsx";
import { GoalBar, HBarList, MonthBars, type HBarRow } from "../components/charts/index.ts";
import { PickButton, PickRoute } from "../components/pick/PickRoute.tsx";
import { SessionsPanel } from "../components/sessions/SessionsPanel.tsx";
import { Menu, MenuOpt } from "../components/Menu.tsx";
import { BigDuration, DotLabel, EmptyState, ErrorState, Icon, PageHead, Panel, Skeleton, Stars, Warn } from "../components/ui.tsx";
import { actions, useRunAction } from "../lib/actions.ts";
import { usePlaying, useStats } from "../lib/queries.ts";
import { lastPlayedText } from "../lib/dates.ts";
import { useGameDrawer } from "../router.tsx";
import "../styles/dashboard.css";

const MONTH_LONG = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }));
const MONTH_SHORT = MONTH_LONG.map((m) => m.slice(0, 3));
const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Wrap "." and "," in .pp so proportional digits don't leave gaps (the mockup's tn()). */
const tn = (str: string): ReactNode => str.split(/([.,])/).map((part, i) => (i % 2 ? <span key={i} className="pp">{part}</span> : part));
const dur = (m: number | null | undefined) => formatDuration(m);
const durT = (m: number | null | undefined) => tn(formatDuration(m));
const bucketWord = (b: string) => b.split(" (")[0] ?? b;
const LEN_WORDS = ["Short", "Medium", "Long", "Epic"];
const lenVar = (bucket: string | null) => {
  const i = LEN_WORDS.indexOf(bucket ?? "");
  return i < 0 ? "var(--text3)" : `var(--len-${i + 1})`;
};
const PRI_VAR: Record<string, string> = { High: "var(--pri-high)", Medium: "var(--pri-med)", Low: "var(--pri-low)" };

export function DashboardPage() {
  const stats = useStats();
  if (stats.isPending) return <DashboardSkeleton />;
  if (stats.isError) return <ErrorState error={stats.error} retry={() => void stats.refetch()} />;
  return <DashboardView stats={stats.data} />;
}

function DashboardSkeleton() {
  return (
    <div aria-busy="true">
      <PageHead title="Dashboard" />
      <div className="hero">
        <section className="np-panel">
          <Skeleton rows={4} height={64} />
        </section>
        <section className="pn hero-goal">
          <Skeleton rows={5} height={36} />
        </section>
      </div>
      <div className="ticker">
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="tk" style={{ ["--c" as string]: "var(--line)" }}>
            <div className="skel" style={{ height: 14, width: "60%" }} />
            <div className="skel" style={{ height: 30, width: "45%", margin: "8px 0" }} />
            <div className="skel" style={{ height: 12, width: "75%" }} />
          </div>
        ))}
      </div>
      <div className="grid3 m2">
        {[0, 1].map((c) => (
          <div key={c} className="col">
            <section className="pn"><Skeleton rows={6} /></section>
            <section className="pn"><Skeleton rows={6} /></section>
          </div>
        ))}
      </div>
    </div>
  );
}

function DashboardView({ stats }: { stats: Dashboard }) {
  const dateLong = new Date(`${stats.today}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <>
      <PageHead title="Dashboard" sub={dateLong}>
        <Link to="/wrapped" className="btn ghost">{yearOf(stats.today)} in games</Link>
        <PickButton primary />
      </PageHead>
      <PickRoute />
      <div className="hero">
        <NowPlaying stats={stats} />
        <GoalPanel stats={stats} />
      </div>
      <Ticker stats={stats} />
      <div className="sess-panel"><SessionsPanel today={stats.today} /></div>
      <LowerPanels stats={stats} />
    </>
  );
}

/* ── Now playing ── */

function NowPlaying({ stats }: { stats: Dashboard }) {
  const playing = usePlaying();
  const np = stats.tiles.nowPlaying;
  return (
    <section className="np-panel" aria-labelledby="h-np">
      <div className="np-head">
        <span className="mark" aria-hidden="true" />
        <h2 id="h-np">Now playing</h2>
        {np.value > 0 ? <span className="sum">{plural(np.value, "game", "games")}, {dur(np.hoursLeftMin)} left between them</span> : null}
        <Link to="/playing">Open now playing</Link>
      </div>
      {playing.isPending ? (
        <Skeleton rows={3} height={56} />
      ) : playing.isError ? (
        <ErrorState error={playing.error} retry={() => void playing.refetch()} />
      ) : playing.data.rows.length === 0 ? (
        <div className="np-empty">
          Nothing on the go. <Link to="/backlog">Pick something from the backlog.</Link>
        </div>
      ) : (
        playing.data.rows.map((r) => <NowRow key={r.playthrough.id} game={r.game} playthrough={r.playthrough} row={r.row} today={playing.data.today} />)
      )}
    </section>
  );
}

function NowRow({ game, playthrough, row, today }: { game: Game; playthrough: Playthrough; row: PlayingRow; today: string }) {
  const drawer = useGameDrawer();
  const { run } = useRunAction();
  const [menuOpen, setMenuOpen] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const stale = row.stale;
  const pct = Math.round((row.progress ?? 0) * 100);
  const text = lastPlayedText(row, today);
  return (
    <article className="np-row" aria-label={row.title}>
      <div className="np-main">
        <h3 className="np-title" title={row.title}>
          <button type="button" onClick={() => drawer.open(row.gameId)}>{row.title}</button>
        </h3>
        <div className="np-meta">
          <span><span className="k">Target</span>{row.target}</span>
          <span className="plat"><span className="k">Platform</span>{row.platform ?? "—"}</span>
          {stale ? (
            <span className="stale" title={row.startedOn ? `Started ${dayMonth(row.startedOn)}, no time logged in ${row.daysActive ?? row.daysSincePlayed} days` : undefined}>
              <Icon icon={AlertCircle} />
              <span><span className="k">Last played</span>{text}</span>
            </span>
          ) : (
            <span><span className="k">Last played</span>{text}</span>
          )}
        </div>
      </div>
      <div className="np-left">
        <b><BigDuration minutes={row.hoursLeftMin} /></b>
        <span>left</span>
      </div>
      <div className="np-prog">
        <div className="track" role="progressbar" aria-label={`Progress on ${row.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <i style={{ width: `${pct}%` }} />
        </div>
        <span className="pct"><b>{pct}%</b> of {dur(row.targetMin)}</span>
      </div>
      <div className="np-act">
        <AddTime playthroughId={row.playthroughId} title={row.title} compact />
        <button ref={setAnchor} type="button" className="chip soft kebab" aria-label={`More actions for ${row.title}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
          <Icon icon={MoreHorizontal} />
        </button>
        <Menu anchor={anchor} open={menuOpen} onClose={() => setMenuOpen(false)} label={`Actions for ${row.title}`} align="end">
          <MenuOpt onSelect={() => { setMenuOpen(false); setCompleting(true); }}>Mark complete</MenuOpt>
          <MenuOpt onSelect={() => { setMenuOpen(false); void run(() => actions.toBacklog(game.id), `${game.title} moved back to the backlog.`); }}>Move back to backlog</MenuOpt>
        </Menu>
      </div>
      {completing ? <MarkCompleteDialog game={game} playthrough={playthrough} today={today} onClose={() => setCompleting(false)} /> : null}
    </article>
  );
}

/* ── Goal panel ── */

function GoalPanel({ stats }: { stats: Dashboard }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const { goal, completionsByMonth: cbm, tiles, today, statsYear } = stats;
  const currentYear = yearOf(today);
  const curMonth = statsYear === currentYear ? Number(today.slice(5, 7)) - 1 : -1;
  const expected = goal.expectedByToday;
  const behind = goal.behind;
  let cum = 0;
  const segments = cbm.months.map((m, i) => {
    cum += m.games;
    const name = MONTH_LONG[i] ?? "";
    return {
      label: MONTH_SHORT[i] ?? "",
      value: m.games,
      current: i === curMonth,
      ariaLabel: `${name}: ${m.games} finished, ${cum} by month end`,
      tip: <><b>{name}: {m.games} finished</b><br />{cum} by month end</>,
    };
  });
  const maxGames = Math.max(...cbm.months.map((m) => m.games), 0);
  const maxMonth = cbm.months.find((m) => m.games === maxGames);
  const bars = cbm.months.map((m, i) => {
    const name = `${MONTH_LONG[i]} ${cbm.year}`;
    return {
      label: MONTH_SHORT[i] ?? "",
      fullLabel: name,
      value: m.games,
      current: i === curMonth,
      tip: (
        <>
          <b>{name}: {m.games} finished{m.minutes ? `, ${dur(m.minutes)}` : ""}</b>
          <br />
          {m.avgScore != null ? `Average score ${m.avgScore.toFixed(1)}` : "No scores logged"}
        </>
      ),
    };
  });
  return (
    <Panel
      className="goal hero-goal"
      hue="goal"
      title={`${statsYear} goal`}
      aside={goal.goal > goal.done ? `${goal.goal - goal.done} to go` : "Goal reached"}
    >
      <div className="goal-fig">
        <span className="big">{goal.done}</span>
        <span className="of">of {goal.goal} finished</span>
        <span className="pc">{formatPercent(goal.pct)}</span>
      </div>
      <GoalBar
        segments={segments}
        goal={goal.goal}
        expected={expected}
        expectedTip={<><b>Expected by today</b><br />{expected} finished keeps pace for {goal.goal}</>}
        ariaLabel={`${goal.done} of ${goal.goal} games finished in ${statsYear}, by month.${expected !== null ? ` ${expected} expected by today.` : ""}`}
      />
      <div className="pace">
        <span>On pace for <b>{Math.round(tiles.onPaceFor.value)}</b>, about {tiles.onPaceFor.gamesPerMonth.toFixed(1)} a month</span>
        {behind > 0 ? <Warn>{behind} behind the pace for {goal.goal}</Warn> : null}
      </div>
      <div className="gsub">
        <h3 id="h-mo">Completions by month</h3>
        <div className="seg-ctl" role="group" aria-label="Show completions by month as">
          <button type="button" aria-pressed={view === "chart"} onClick={() => setView("chart")}>Chart</button>
          <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>Table</button>
        </div>
      </div>
      {view === "chart" ? (
        <MonthBars
          bars={bars}
          className="goal-chart"
          ariaLabel={`Games finished per month in ${cbm.year}.${maxMonth ? ` Highest: ${MONTH_LONG[maxMonth.month - 1]}, ${maxGames}.` : ""}`}
        />
      ) : (
        <div id="months-t">
          <table className="ct">
            <colgroup><col /><col style={{ width: 60 }} /><col style={{ width: 86 }} /><col style={{ width: 76 }} /></colgroup>
            <thead><tr><th>Month</th><th className="n">Games</th><th className="n">Hours</th><th className="n">Avg score</th></tr></thead>
            <tbody>
              {cbm.months.map((m, i) => (
                <tr key={m.month}>
                  <td style={i === curMonth ? { fontWeight: 600 } : undefined}>{MONTH_LONG[i]}</td>
                  <td className="n">{m.games}</td>
                  <td className="n">{m.minutes ? durT(m.minutes) : <span className="dash">—</span>}</td>
                  <td className="n">{m.avgScore != null ? tn(m.avgScore.toFixed(1)) : <span className="dash">—</span>}</td>
                </tr>
              ))}
              <tr className="total">
                <td>Total</td>
                <td className="n">{cbm.total.games}</td>
                <td className="n">{dur(cbm.total.minutes)}</td>
                <td className="n">{cbm.total.avgScore != null ? cbm.total.avgScore.toFixed(1) : "—"}</td>
              </tr>
            </tbody>
          </table>
          <p className="foot-note">Hours and scores only for games where they were logged.</p>
        </div>
      )}
    </Panel>
  );
}

/* ── Ticker ── */

function Tile({ hue, label, value, children }: { hue: string; label: string; value: ReactNode; children: ReactNode }) {
  return (
    <div className="tk" style={{ ["--c" as string]: `var(--h-${hue})` }}>
      <div className="l">{label}</div>
      <div className="v">{value}</div>
      <div className="c">{children}</div>
    </div>
  );
}

function Ticker({ stats }: { stats: Dashboard }) {
  const { tiles: t, statsYear } = stats;
  const drawer = useGameDrawer();
  const last = t.daysSinceLastFinish;
  return (
    <section className="ticker" aria-label="Summary">
      <Tile hue="goal" label={`Done in ${statsYear}`} value={t.doneInStatsYear.value}>{formatPercent(t.doneInStatsYear.pct)} of the {t.doneInStatsYear.goal} goal</Tile>
      <Tile hue="goal" label="On pace for" value={Math.round(t.onPaceFor.value)}>{t.onPaceFor.gamesPerMonth.toFixed(1)} a month</Tile>
      <Tile hue="goal" label="Average score" value={t.avgScore.value != null ? t.avgScore.value.toFixed(1) : "—"}>{t.avgScore.rated} rated, {t.avgScore.nineOrMore} at 9+</Tile>
      <Tile hue="done" label="Completed all time" value={t.completedAllTime.value}>{t.completedAllTime.hundredPercent} at 100%, {t.completedAllTime.fromBacklog} from backlog</Tile>
      <Tile hue="done" label="Days since last finish" value={last.value ?? "—"}>
        {last.gameId != null && last.title ? <button type="button" title={last.title} onClick={() => drawer.open(last.gameId!)}>{last.title}</button> : "Nothing finished yet"}
      </Tile>
      <Tile hue="done" label="Hours logged" value={<BigDuration minutes={t.hoursLogged.value} />}>{dur(t.hoursLogged.avgPerFinishedMin)} per finished game</Tile>
      <Tile hue="play" label="Now playing" value={t.nowPlaying.value}>{dur(t.nowPlaying.hoursLeftMin)} left</Tile>
      <Tile hue="backlog" label="Backlog" value={t.backlog.value}>{t.backlog.owned} owned, {t.backlog.wishlist} wishlist</Tile>
      <Tile hue="backlog" label="Backlog hours" value={<BigDuration minutes={t.backlogMainMin.value} />}>{dur(t.backlogMainMin.hltb100Min)} for 100%</Tile>
      <Tile hue="backlog" label="Average backlog game" value={<BigDuration minutes={t.avgBacklogMainMin.value} />}>main story</Tile>
      <Tile hue="backlog" label="Time to clear" value={t.timeToClearYears.value != null ? <>{t.timeToClearYears.value.toFixed(1)}<small> yrs</small></> : "—"}>at {t.timeToClearYears.hoursPerWeek} hrs a week</Tile>
      <Tile hue="backlog" label="Quick wins" value={t.quickWins.value}>owned, under {t.quickWins.underHours}h</Tile>
    </section>
  );
}

/* ── Lower panels ── */

type PanelKey = "upnext" | "recent" | "breakdown" | "scores" | "platform" | "facts";
const LAYOUT: Record<1 | 2 | 3, PanelKey[][]> = {
  3: [["upnext", "facts"], ["recent", "scores"], ["breakdown", "platform"]],
  2: [["upnext", "recent", "scores"], ["breakdown", "facts", "platform"]],
  1: [["upnext", "recent", "breakdown", "scores", "platform", "facts"]],
};

function LowerPanels({ stats }: { stats: Dashboard }) {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<1 | 2 | 3>(2);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const w = el.clientWidth;
      setMode(w >= 1240 ? 3 : w >= 640 ? 2 : 1);
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const panels: Record<PanelKey, ReactNode> = {
    upnext: <UpNext stats={stats} />,
    recent: <Recent stats={stats} />,
    breakdown: <Breakdown stats={stats} />,
    scores: <Scores stats={stats} />,
    platform: <Platforms stats={stats} />,
    facts: <Facts stats={stats} />,
  };
  return (
    <div ref={ref} className={`grid3 m${mode}`}>
      {LAYOUT[mode].map((col, i) => (
        <div key={i} className="col">
          {col.map((k) => <Fragment key={k}>{panels[k]}</Fragment>)}
        </div>
      ))}
    </div>
  );
}

/** A table row that opens its game on click and with Enter on the focusable cell. */
function GameButton({ id, children, title }: { id: number; children: ReactNode; title?: string }) {
  const drawer = useGameDrawer();
  return (
    <button type="button" className="rowlink" title={title} onClick={() => drawer.open(id)}>
      {children}
    </button>
  );
}

function UpNext({ stats }: { stats: Dashboard }) {
  const drawer = useGameDrawer();
  const hpw = stats.tiles.timeToClearYears.hoursPerWeek;
  return (
    <Panel title="Up next" aside="Owned, top 8 by pick score">
      <table className="ct">
        <colgroup><col style={{ width: 34 }} className="hide-sm" /><col /><col style={{ width: 64 }} /><col style={{ width: 74 }} /><col style={{ width: 44 }} className="hide-sm" /><col style={{ width: 46 }} /></colgroup>
        <thead><tr><th className="n hide-sm">Pick</th><th>Game</th><th className="n">Main</th><th>Length</th><th className="n hide-sm">Score</th><th className="n" title={`Weeks at ${hpw} hours a week`}>Weeks</th></tr></thead>
        <tbody>
          {stats.upNext.map((g) => (
            <tr key={g.gameId} className="clickable" onClick={() => drawer.open(g.gameId)}>
              <td className="n hide-sm">{g.rank}</td>
              <td><GameButton id={g.gameId} title={g.title}>{g.title}</GameButton></td>
              <td className="n">{durT(g.hltbMainMin)}</td>
              <td>{g.bucket ? <DotLabel color={lenVar(bucketWord(g.bucket))}>{bucketWord(g.bucket)}</DotLabel> : <span className="dash">—</span>}</td>
              <td className="n hide-sm">{g.score}</td>
              <td className="n sub2">{g.weeksToFinish != null ? tn(g.weeksToFinish.toFixed(1)) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="foot-note">Weeks at {hpw} hours a week.</p>
    </Panel>
  );
}

function Recent({ stats }: { stats: Dashboard }) {
  const drawer = useGameDrawer();
  return (
    <Panel title="Recently finished" actions={<Link to="/completed" className="all">All {stats.tiles.completedAllTime.value}</Link>}>
      <table className="ct">
        <colgroup><col /><col style={{ width: 56 }} /><col style={{ width: 98 }} /><col style={{ width: 72 }} /><col style={{ width: 92 }} className="hide-sm" /></colgroup>
        <thead><tr><th>Game</th><th className="n">Date</th><th>Score</th><th className="n">Hours</th><th className="hide-sm">Platform</th></tr></thead>
        <tbody>
          {stats.recentCompletions.map((c) => (
            <tr key={c.completionId} className="clickable" onClick={() => drawer.open(c.gameId)}>
              <td><GameButton id={c.gameId} title={c.title}>{c.title}</GameButton></td>
              <td className="n sub2">{dayMonth(c.completedOn)}</td>
              <td>{c.score != null ? <><span className="num">{c.score}</span><Stars value={c.stars} label={`${c.stars ?? 0} of 5 stars`} /></> : <span className="dash">—</span>}</td>
              <td className="n">{c.playedMin != null ? durT(c.playedMin) : <span className="dash">—</span>}</td>
              <td className="hide-sm sub2" title={c.platform ?? "No platform set"}>{c.platform ?? <span className="dash">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function Breakdown({ stats }: { stats: Dashboard }) {
  const { byLength, byPriority, byEra } = stats.backlogBreakdowns;
  const total = stats.tiles.backlog.value;
  const mk = (key: string, label: string, r: { games: number; minutes: number; share: number | null }, color: string, full = label): HBarRow => ({
    key,
    label,
    value: r.games,
    color,
    cells: [r.games, durT(r.minutes), formatPercent(r.share)],
    tip: <><b>{full}</b><br />{plural(r.games, "game", "games")}, {dur(r.minutes)}<br />{formatPercent(r.share)} of the backlog</>,
  });
  const headers = ["Games", "Hours", "Share"];
  return (
    <Panel title="Backlog breakdown" aside={`${total} games, main story`}>
      <div className="sub-h">By length</div>
      <HBarList headers={headers} rows={byLength.map((r) => mk(r.label, r.label.split(" (")[0] ?? r.label, r, lenVar(r.label.split(" (")[0] ?? null), r.label))} />
      <div className="sub-h">By priority</div>
      <HBarList headers={headers} rows={byPriority.map((r) => mk(r.priority, PRI_VAR[r.priority] ? r.label : "Not set", r, PRI_VAR[r.priority] ?? "var(--text3)"))} />
      <div className="sub-h">By release era</div>
      <HBarList headers={headers} rows={byEra.map((r, i) => mk(r.label, r.label, r, `var(--era-${Math.min(4, Math.max(1, i))})`))} />
    </Panel>
  );
}

function Scores({ stats }: { stats: Dashboard }) {
  const rated = stats.tiles.avgScore.rated;
  return (
    <Panel title="Scores" aside={`${rated} rated, 10 to 1`}>
      <HBarList
        variant="scores"
        labelHeader="Score"
        headers={["Games", "Share"]}
        rows={stats.scoreDistribution.map((s) => ({
          key: String(s.score),
          label: String(s.score),
          value: s.count,
          color: "var(--score)",
          cells: [s.count, formatPercent(s.share)],
          tip: <><b>Score {s.score}</b><br />{plural(s.count, "game", "games")}, {formatPercent(s.share)} of rated</>,
        }))}
      />
    </Panel>
  );
}

function Platforms({ stats }: { stats: Dashboard }) {
  const { rows, noPlatformCount } = stats.completedByPlatform;
  return (
    <Panel title="Finished by platform">
      <table className="ct">
        <colgroup><col /><col style={{ width: 56 }} /><col style={{ width: 76 }} /><col style={{ width: 72 }} /></colgroup>
        <thead><tr><th>Platform</th><th className="n">Games</th><th className="n">Hours</th><th className="n">Avg score</th></tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.platform}>
              <td>{p.platform}</td>
              <td className="n">{p.games}</td>
              <td className="n">{p.minutes ? durT(p.minutes) : <span className="dash">—</span>}</td>
              <td className="n">{p.avgScore != null ? tn(p.avgScore.toFixed(1)) : <span className="dash">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {noPlatformCount > 0 ? (
        <p className="foot-note warnish"><Icon icon={AlertCircle} />{plural(noPlatformCount, "finished game has", "finished games have")} no platform set.</p>
      ) : null}
    </Panel>
  );
}

function Facts({ stats }: { stats: Dashboard }) {
  const f = stats.quickFacts;
  const month = MONTH_LONG[Number(stats.today.slice(5, 7)) - 1];
  const Row = ({ dt, v, small, id }: { dt: string; v: ReactNode; small?: ReactNode; id?: number }) => (
    <>
      <dt>{dt}</dt>
      <dd>
        <span className="v">{id != null ? <GameButton id={id}>{v}</GameButton> : v}</span>
        {small ? <small>{small}</small> : null}
      </dd>
    </>
  );
  return (
    <Panel title="Quick facts">
      <dl className="facts">
        {f.longestUnplayed ? <Row dt="Longest unplayed" v={f.longestUnplayed.title} id={f.longestUnplayed.gameId} small={dur(f.longestUnplayed.minutes)} /> : null}
        {f.shortestUnplayed ? <Row dt="Shortest unplayed" v={f.shortestUnplayed.title} id={f.shortestUnplayed.gameId} small={dur(f.shortestUnplayed.minutes)} /> : null}
        {f.oldestUnplayed ? <Row dt="Oldest unplayed" v={f.oldestUnplayed.title} id={f.oldestUnplayed.gameId} small={f.oldestUnplayed.releaseYear} /> : null}
        {f.newestUnplayed ? <Row dt="Newest unplayed" v={f.newestUnplayed.title} id={f.newestUnplayed.gameId} small={f.newestUnplayed.releaseYear} /> : null}
        {f.mostRecentPerfect ? <Row dt="Latest 10 out of 10" v={f.mostRecentPerfect.title} id={f.mostRecentPerfect.gameId} small={dayMonth(f.mostRecentPerfect.completedOn)} /> : null}
        <Row dt="Replays waiting" v={formatNumber(f.replaysWaiting)} small="played before" />
        <Row dt="Wishlist" v={formatNumber(f.wishlistCount)} small="not owned yet" />
        <Row dt="Pace vs HowLongToBeat" v={f.avgPaceVsHltb != null ? formatPercent(f.avgPaceVsHltb) : "—"} small="of main story time" />
        <Row dt="Achievements" v={`${f.achievements.unlocked} of ${f.achievements.total}`} small={f.achievements.pct != null ? formatPercent(f.achievements.pct) : undefined} />
        <Row dt="Finished this month" v={f.completionsThisMonth} small={month} />
      </dl>
    </Panel>
  );
}

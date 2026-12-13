import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatDuration, formatNumber } from "@gt/core";
import type { Wrapped, WrappedCompletion } from "@gt/core";
import { ArtCapsule } from "../components/drawer/Art.tsx";
import { MonthBars, type MonthBar } from "../components/charts/index.ts";
import { WBars } from "../components/wrapped/WBars.tsx";
import { EmptyState, ErrorState, Icon, Panel, Skeleton } from "../components/ui.tsx";
import { artLookingUp } from "../lib/art.ts";
import { hueVars } from "../lib/nav.ts";
import { useGame, useWrapped, useWrappedYears } from "../lib/queries.ts";
import { useGameDrawer } from "../router.tsx";
import "../styles/wrapped.css";

const MONTH_LONG = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }));
const MONTH_SHORT = MONTH_LONG.map((m) => m.slice(0, 3));
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayLong = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const plural = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;
const hoursOf = (m: number) => Math.round((m / 60) * 10) / 10;

export function WrappedPage() {
  const search = useSearch({ strict: false }) as { year?: number };
  const yearsQ = useWrappedYears();
  const year = search.year ?? yearsQ.data?.current;
  if (yearsQ.isError) return <ErrorState error={yearsQ.error} retry={() => void yearsQ.refetch()} />;
  if (year === undefined || !yearsQ.data) return <WrappedSkeleton />;
  return <WrappedYear year={year} years={yearsQ.data.years} current={yearsQ.data.current} />;
}

function WrappedSkeleton() {
  return (
    <div className="wr" aria-busy="true">
      <div className="skel" style={{ height: 120, width: "50%" }} />
      <div className="wr-tiles">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="wr-tile"><Skeleton rows={3} height={24} /></div>
        ))}
      </div>
    </div>
  );
}

function WrappedYear({ year, years, current }: { year: number; years: number[]; current: number }) {
  const q = useWrapped(year);
  return (
    <div className="wr">
      <YearHead year={year} years={years} w={q.data} current={current} />
      {q.isPending ? (
        <Panel><Skeleton rows={6} height={28} /></Panel>
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : q.data.empty ? (
        <Panel>
          <div className="wr-empty">
            <EmptyState
              title={`Nothing in ${year} yet`}
              action={<Link to="/playing" className="btn primary">Go to now playing</Link>}
            >
              Complete a game or log some play time and it shows up here.
            </EmptyState>
          </div>
        </Panel>
      ) : (
        <WrappedBody w={q.data} current={current} />
      )}
    </div>
  );
}

function YearHead({ year, years, w, current }: { year: number; years: number[]; w: Wrapped | undefined; current: number }) {
  const navigate = useNavigate();
  const list = years.includes(year) ? years : [...years, year].sort((a, b) => b - a);
  const i = list.indexOf(year);
  const older = list[i + 1];
  const newer = list[i - 1];
  const go = (y: number) => void navigate({ to: "/wrapped", search: { year: y } } as never);
  return (
    <header className="wr-hero">
      <div className="wr-switch">
        <Link to="/wrapped" search={{ year: older ?? year } as never} className="btn" aria-label="Previous year" aria-disabled={older === undefined} tabIndex={older === undefined ? -1 : 0}>
          <Icon icon={ChevronLeft} />
        </Link>
        <label className="sr-only" htmlFor="wr-year">Year</label>
        <select id="wr-year" value={year} onChange={(e) => go(Number(e.target.value))}>
          {list.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
        <Link to="/wrapped" search={{ year: newer ?? year } as never} className="btn" aria-label="Next year" aria-disabled={newer === undefined} tabIndex={newer === undefined ? -1 : 0}>
          <Icon icon={ChevronRight} />
        </Link>
      </div>
      <h1 className="wr-year" aria-label={`Your ${year} in games`}>
        <span aria-hidden="true">{String(year).slice(0, 2)}</span>
        <span aria-hidden="true" style={{ color: "var(--text)" }}>{String(year).slice(2)}</span>
      </h1>
      <p className="wr-lede">
        {w && !w.empty ? (
          <>
            {year === current ? "So far this year you finished " : "You finished "}
            <b>{plural(w.completedCount, "game", "games")}</b>
            {w.completedPlayedMin > 0 ? <> and put <b>{formatDuration(w.completedPlayedMin)}</b> into them</> : null}.
          </>
        ) : (
          <>Your year in games.</>
        )}
      </p>
    </header>
  );
}

function WrappedBody({ w, current }: { w: Wrapped; current: number }) {
  const s = w.sessions;
  return (
    <>
      <Tiles w={w} />
      <Favourite w={w} />
      <Months w={w} current={current} />
      <div className="wr-two">
        <Busiest w={w} />
        <Backlog w={w} />
      </div>
      <div className="wr-two">
        <Breakdown title="Platforms" items={w.platforms} total={w.completedCount} />
        <Breakdown title="Genres" items={w.genres} total={w.completedCount} />
      </div>
      <Rarest w={w} />
      {s.count > 0 ? <Sessions w={w} /> : null}
      <Completions w={w} />
    </>
  );
}

function Tiles({ w }: { w: Wrapped }) {
  const { goal } = w;
  return (
    <div className="wr-tiles">
      <div className="wr-tile" style={hueVars("done")}>
        <span className="k">Games completed</span>
        <b>{w.completedCount}{goal.goal > 0 ? <small>/ {goal.goal}</small> : null}</b>
        <span className="s">
          {goal.goal > 0 ? (goal.reached ? <span className="ok">Goal reached</span> : `${goal.goal - goal.done} short of your goal`) : "No goal set"}
        </span>
      </div>
      <div className="wr-tile" style={hueVars("play")}>
        <span className="k">Hours played</span>
        <b>{w.completedPlayedMin > 0 ? formatDuration(w.completedPlayedMin) : "-"}</b>
        <span className="s">From the time played on your completions</span>
      </div>
      <div className="wr-tile" style={hueVars("goal")}>
        <span className="k">Finished at 100%</span>
        <b>{w.hundredPercentCount}</b>
        <span className="s">{w.hundredPercentCount === 1 ? "game" : "games"} fully completed</span>
      </div>
      <div className="wr-tile" style={hueVars("backlog")}>
        <span className="k">Average score</span>
        <b>{w.avgScore !== null ? w.avgScore.toFixed(1) : "-"}</b>
        <span className="s">{w.avgScore !== null ? "Out of 10, rated games only" : "Nothing rated yet"}</span>
      </div>
    </div>
  );
}

function Favourite({ w }: { w: Wrapped }) {
  const drawer = useGameDrawer();
  const fav = w.favourite;
  const g = useGame(fav?.gameId ?? null);
  if (!fav) return null;
  const game = g.data?.game;
  return (
    <Panel title="Favourite of the year" hue="goal">
      <div className="wr-fav">
        {game ? <ArtCapsule game={game} lookingUp={artLookingUp(game)} /> : <div className="dwa-cap dwa-shim" aria-hidden="true" />}
        <div style={{ minWidth: 0 }}>
          <h3><button type="button" onClick={() => drawer.open(fav.gameId)}>{fav.title}</button></h3>
          <p>
            Finished {dayLong(fav.completedOn)}
            {fav.platform ? ` on ${fav.platform}` : ""}
            {fav.playedMin ? `, ${formatDuration(fav.playedMin)} played` : ""}.
          </p>
          <span className="sc">{fav.score}<small>out of 10</small></span>
        </div>
      </div>
    </Panel>
  );
}

function Months({ w, current }: { w: Wrapped; current: number }) {
  const curMonth = w.year === current ? new Date().getMonth() : -1;
  const hasSessions = w.sessions.count > 0;
  const comp: MonthBar[] = w.byMonth.map((m, i) => ({
    label: MONTH_SHORT[i]!,
    fullLabel: `${MONTH_LONG[i]} ${w.year}`,
    value: m.completions,
    current: i === curMonth,
    tip: <><b>{MONTH_LONG[i]}</b><br />{plural(m.completions, "game", "games")} finished</>,
  }));
  const mins: MonthBar[] = w.byMonth.map((m, i) => ({
    label: MONTH_SHORT[i]!,
    fullLabel: `${MONTH_LONG[i]} ${w.year}`,
    value: hoursOf(m.minutes),
    current: i === curMonth,
    tip: <><b>{MONTH_LONG[i]}</b><br />{m.minutes ? formatDuration(m.minutes) : "No time"} logged</>,
  }));
  const s = w.sessions;
  return (
    <div className={hasSessions ? "wr-two" : undefined}>
      <Panel title="Games finished by month" aside={`${w.completedCount} in ${w.year}`} hue="done">
        <div className="wr-chart">
          <MonthBars bars={comp} ariaLabel={`Games finished per month in ${w.year}`} />
        </div>
      </Panel>
      {hasSessions ? (
        <Panel title="Hours logged by month" hue="play">
          <p className="wr-note">From your logged sessions since {dayMonth(s.firstDay!)}, not the whole year.</p>
          <div className="wr-chart" style={{ height: 160 }}>
            <MonthBars bars={mins} ariaLabel={`Hours logged per month in ${w.year}, from sessions since ${dayMonth(s.firstDay!)}`} />
          </div>
        </Panel>
      ) : null}
    </div>
  );
}

function Busiest({ w }: { w: Wrapped }) {
  const m = w.busiestMonth;
  const d = m !== null ? w.byMonth[m]! : null;
  return (
    <Panel title="Busiest month" hue="done">
      {m !== null && d ? (
        <p className="wr-call">
          <span className="big">{MONTH_LONG[m]}</span>
          {d.completions > 0 ? <><b>{plural(d.completions, "game", "games")}</b> finished</> : "Most time logged"}
          {d.minutes > 0 ? <>{d.completions > 0 ? ", " : ": "}<b>{formatDuration(d.minutes)}</b> logged</> : null}.
        </p>
      ) : (
        <p className="wr-call">No standout month.</p>
      )}
    </Panel>
  );
}

function Backlog({ w }: { w: Wrapped }) {
  const b = w.backlog;
  return (
    <Panel title="Backlog" hue="backlog">
      <dl className="wr-facts" style={{ marginBottom: 0 }}>
        <div>
          <dt>Added</dt>
          <dd>{b.added}<small>{b.added === 1 ? "game" : "games"} added to your backlog</small></dd>
        </div>
        <div>
          <dt>Finished from it</dt>
          <dd>{b.finishedFromBacklog}<small>{b.finishedFromBacklog === 1 ? "game" : "games"} that came from the backlog</small></dd>
        </div>
      </dl>
    </Panel>
  );
}

function Breakdown({ title, items, total }: { title: string; items: { name: string; count: number }[]; total: number }) {
  const rows = items.slice(0, 8);
  return (
    <Panel title={title} aside={items.length > rows.length ? `Top ${rows.length} of ${items.length}` : undefined} hue="lookup">
      {rows.length === 0 ? (
        <p className="wr-note">None recorded for these games.</p>
      ) : (
        <WBars
          ariaLabel={`${title} of games finished`}
          color="var(--len-1)"
          rows={rows.map((r) => ({
            key: r.name,
            label: r.name,
            value: r.count,
            display: <>{r.count}</>,
            tip: <><b>{r.name}</b><br />{plural(r.count, "game", "games")}{total ? `, ${Math.round((r.count / total) * 100)}% of the year` : ""}</>,
          }))}
        />
      )}
    </Panel>
  );
}

function Rarest({ w }: { w: Wrapped }) {
  const drawer = useGameDrawer();
  const a = w.achievements;
  if (a.unlocked === 0) return null;
  return (
    <Panel title="Achievements" aside={`${formatNumber(a.unlocked)} unlocked in ${w.year}`} hue="goal">
      {a.rarest ? (
        <p className="wr-call">
          <span className="big">{a.rarest.name}</span>
          Your rarest unlock, in <button type="button" onClick={() => drawer.open(a.rarest!.gameId)}>{a.rarest.title}</button>. Only {a.rarest.rarityPct}% of players have it.
        </p>
      ) : (
        <p className="wr-call">No rarity data for these unlocks.</p>
      )}
    </Panel>
  );
}

function Sessions({ w }: { w: Wrapped }) {
  const drawer = useGameDrawer();
  const s = w.sessions;
  const maxDay = Math.max(...s.byWeekday, 0);
  const topDay = maxDay > 0 ? s.byWeekday.indexOf(maxDay) : -1;
  return (
    <Panel title="Logged sessions" hue="play" aside={s.firstDay && s.lastDay ? `${dayMonth(s.firstDay)} to ${dayMonth(s.lastDay)}` : undefined}>
      <p className="wr-note">
        These come from time you logged in this app since {dayMonth(s.firstDay!)}, so they cover only part of the year.
      </p>
      <dl className="wr-facts">
        <div>
          <dt>Hours logged</dt>
          <dd>{formatDuration(s.minutes)}<small>across {plural(s.count, "session", "sessions")}</small></dd>
        </div>
        <div>
          <dt>Days played</dt>
          <dd>{s.daysPlayed}<small>{s.daysPlayed === 1 ? "day" : "days"} with time logged</small></dd>
        </div>
        {s.longestStreak ? (
          <div>
            <dt>Longest streak</dt>
            <dd>{plural(s.longestStreak.days, "day", "days")}<small>{s.longestStreak.days > 1 ? `${dayMonth(s.longestStreak.from)} to ${dayMonth(s.longestStreak.to)}` : dayMonth(s.longestStreak.from)}</small></dd>
          </div>
        ) : null}
        {s.biggestDay ? (
          <div>
            <dt>Biggest day</dt>
            <dd>{formatDuration(s.biggestDay.minutes)}<small>{dayLong(s.biggestDay.date)}</small></dd>
          </div>
        ) : null}
      </dl>
      {s.topGames.length > 0 ? (
        <>
          <div className="wr-sub">Most played games</div>
          <WBars
            ariaLabel="Games with the most logged time"
            color="var(--len-2)"
            rows={s.topGames.map((g) => ({
              key: String(g.gameId),
              label: g.title,
              value: g.minutes,
              display: formatDuration(g.minutes),
              tip: <><b>{g.title}</b><br />{formatDuration(g.minutes)} logged</>,
              onOpen: () => drawer.open(g.gameId),
            }))}
          />
        </>
      ) : null}
      <div className="wr-sub">
        By weekday{topDay >= 0 ? `, most on ${WEEKDAYS[topDay]}s` : ""}
      </div>
      <WBars
        ariaLabel="Logged time by weekday"
        color="var(--len-1)"
        rows={WEEKDAYS.map((d, i) => ({
          key: d,
          label: d,
          value: s.byWeekday[i] ?? 0,
          display: s.byWeekday[i] ? formatDuration(s.byWeekday[i]!) : "-",
          tip: <><b>{d}</b><br />{s.byWeekday[i] ? `${formatDuration(s.byWeekday[i]!)} logged` : "No time logged"}</>,
        }))}
      />
    </Panel>
  );
}

function Completions({ w }: { w: Wrapped }) {
  const drawer = useGameDrawer();
  if (w.completions.length === 0) return null;
  return (
    <Panel title="Everything you finished" aside={plural(w.completedCount, "game", "games")} hue="done">
      <ul className="wr-list">
        {w.completions.map((c: WrappedCompletion, i) => (
          <li key={`${c.gameId}-${c.completedOn}-${i}`}>
            <button type="button" onClick={() => drawer.open(c.gameId)}>
              <span className="d">{dayMonth(c.completedOn)}</span>
              <span className="t">
                {c.title}
                {c.hundredPercent ? <em>100%</em> : null}
              </span>
              <span className="sc" aria-label={c.score !== null ? `Score ${c.score}` : "Not rated"}>{c.score ?? "-"}</span>
              <span className="tm">{c.playedMin ? formatDuration(c.playedMin) : "-"}</span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

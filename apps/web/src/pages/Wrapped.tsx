import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Download, Play } from "lucide-react";
import { useCallback, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { formatDuration, formatNumber } from "@gt/core";
import type { Wrapped, WrappedCompletion } from "@gt/core";
import { MonthBars, type MonthBar } from "../components/charts/index.ts";
import { GameArt, type ArtGame } from "../components/GameArt.tsx";
import { Story } from "../components/wrapped/Story.tsx";
import { Reveal } from "../components/wrapped/Reveal.tsx";
import { WBars } from "../components/wrapped/WBars.tsx";
import { downloadShareCard } from "../components/wrapped/shareCard.ts";
import { CountUp, EmptyState, ErrorState, Icon, Panel, Skeleton } from "../components/ui.tsx";
import { hueVars, type Section } from "../lib/nav.ts";
import { toast } from "../lib/undo.ts";
import { useGameIndex, useWrapped, useWrappedYears } from "../lib/queries.ts";
import { useGameDrawer } from "../router.tsx";
import "../styles/wrapped.css";
import { Select } from "../components/Select.tsx";
import { FinishedNext } from "../components/playing/NothingOn.tsx";

const MONTH_LONG = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }));
const MONTH_SHORT = MONTH_LONG.map((m) => m.slice(0, 3));
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayLong = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const plural = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;
const hoursOf = (m: number) => Math.round((m / 60) * 10) / 10;
const whole = (n: number) => formatNumber(Math.round(n));

export function WrappedPage() {
  const search = useSearch({ strict: false }) as { year?: number };
  const yearsQ = useWrappedYears();
  const year = search.year ?? yearsQ.data?.current;
  if (yearsQ.isError) return <ErrorState error={yearsQ.error} retry={() => void yearsQ.refetch()} />;
  if (year === undefined || !yearsQ.data) return <WrappedSkeleton />;
  return <WrappedYear key={year} year={year} years={yearsQ.data.years} current={yearsQ.data.current} />;
}

function WrappedSkeleton() {
  return (
    <div className="wr" aria-busy="true">
      <div className="wr-hero">
        <div className="skel" style={{ height: 44, width: 190 }} />
        <div className="skel" style={{ height: 150, width: "min(520px, 80%)", marginTop: 16 }} />
      </div>
    </div>
  );
}

function WrappedYear({ year, years, current }: { year: number; years: number[]; current: number }) {
  const q = useWrapped(year);
  const empty = q.data?.empty === true;
  const [story, setStory] = useState(true);
  const action =
    q.data && !q.data.empty ? (
      <>
        <button type="button" className="btn" onClick={() => setStory(true)}>
          <Icon icon={Play} />
          Play the story
        </button>
        <ShareButton w={q.data} />
      </>
    ) : null;
  return (
    <div className="wr">
      <YearHead year={year} years={years} current={current} compact={empty || !years.includes(year)} action={action} />
      {q.isPending ? (
        <Panel><Skeleton rows={4} height={28} /></Panel>
      ) : q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : q.data.empty ? (
        <Panel>
          <EmptyState title={`Nothing in ${year} yet`} action={<FinishedNext />}>
            Complete a game or log some play time and it shows up here.
          </EmptyState>
        </Panel>
      ) : (
        <WrappedBody w={q.data} current={current} story={story} onCloseStory={() => setStory(false)} />
      )}
    </div>
  );
}

/** Draws the share card in the browser and saves it as a PNG. The cover is the favourite's cached art, when there is one. */
function ShareButton({ w }: { w: Wrapped }) {
  const idx = useGameIndex();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const cover = w.favourite ? (idx.data ?? []).find((g) => g.id === w.favourite!.gameId) ?? null : null;
      await downloadShareCard(w, cover);
    } catch (e) {
      toast((e as Error).message || "Could not make the image. Try again.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="btn" onClick={() => void download()} disabled={busy}>
      <Icon icon={Download} />
      {busy ? "Making the image" : "Download image"}
    </button>
  );
}

function YearHead({ year, years, current, compact, action }: { year: number; years: number[]; current: number; compact: boolean; action?: ReactNode }) {
  const navigate = useNavigate();
  const list = years.includes(year) ? years : [...years, year].sort((a, b) => b - a);
  const i = list.indexOf(year);
  const older = list[i + 1];
  const newer = list[i - 1];
  const go = (y: number) => void navigate({ to: "/wrapped", search: { year: y } } as never);
  return (
    <header className={`wr-hero${compact ? " compact" : ""}`}>
      <div className="wr-bar">
      <div className="wr-switch">
        <Link to="/wrapped" search={{ year: older ?? year } as never} className="wr-step" aria-label="Previous year" aria-disabled={older === undefined} tabIndex={older === undefined ? -1 : 0}>
          <Icon icon={ChevronLeft} />
        </Link>
        <label className="sr-only" htmlFor="wr-year">Year</label>
        <Select id="wr-year" fit="min" value={String(year)} onChange={(v) => go(Number(v))} options={list.map((y) => ({ value: String(y), label: String(y) }))} />
        <Link to="/wrapped" search={{ year: newer ?? year } as never} className="wr-step" aria-label="Next year" aria-disabled={newer === undefined} tabIndex={newer === undefined ? -1 : 0}>
          <Icon icon={ChevronRight} />
        </Link>
      </div>
      {action}
      </div>
      <h1 className="wr-year" aria-label={`Your ${year} in games`}>
        <span aria-hidden="true">{String(year).slice(0, 2)}</span>
        <span aria-hidden="true" className="b">{String(year).slice(2)}</span>
      </h1>
      <p className="wr-lede">{year === current ? "Your year in games, so far." : "Your year in games."}</p>
    </header>
  );
}

/** One full-width block with one idea, a flat hue tint and a reveal on first scroll into view. */
function Slide({ hue, className = "", children, label }: { hue: Section["hue"]; className?: string; children: ReactNode; label?: string }) {
  return (
    <Reveal as="section" className={`wr-slide ${className}`} style={hueVars(hue)} aria-label={label}>
      {children}
    </Reveal>
  );
}

/** The giant numeral with its caption. `to` counts up once when the slide is first seen. */
function Big({ to, format, caption, children }: { to: number; format?: (n: number) => string; caption: ReactNode; children?: ReactNode }) {
  return (
    <div className="wr-bigblock wr-st">
      <b className="wr-num"><CountUp to={to} format={format} ms={900} /></b>
      <span className="wr-cap">{caption}</span>
      {children}
    </div>
  );
}

function WrappedBody({ w, current, story, onCloseStory }: { w: Wrapped; current: number; story: boolean; onCloseStory: () => void }) {
  const idx = useGameIndex();
  const art = useMemo(() => new Map((idx.data ?? []).map((g) => [g.id, g])), [idx.data]);
  const gameOf = useCallback((id: number, title: string): ArtGame => art.get(id) ?? { id, title }, [art]);
  const s = w.sessions;
  return (
    <>
      {story ? <Story w={w} gameOf={gameOf} onClose={onCloseStory} /> : null}
      {story ? null : <>
      <Finished w={w} />
      <Hours w={w} />
      <TopGames w={w} gameOf={gameOf} />
      <Months w={w} current={current} />
      <Scores w={w} />
      <div className="wr-two">
        <Breakdown title="Platforms" items={w.platforms} total={w.completedCount} />
        {w.genres.length > 0 ? <Breakdown title="Genres" items={w.genres} total={w.completedCount} /> : null}
      </div>
      <BacklogSlide w={w} />
      <Rarest w={w} />
      {s.count > 0 ? <Sessions w={w} /> : null}
      <Completions w={w} gameOf={gameOf} />
      </>}
    </>
  );
}

function Finished({ w }: { w: Wrapped }) {
  const { goal } = w;
  const pct = goal.goal > 0 ? Math.min(1, goal.done / goal.goal) : 0;
  return (
    <Slide hue="done" className="wr-finished" label="Games finished">
      <Big to={w.completedCount} caption={w.completedCount === 1 ? "game finished" : "games finished"}>
        <span className="wr-uniq">{w.uniqueGames === 1 ? "1 unique game" : `${w.uniqueGames} unique games`}</span>
      </Big>
      <div className="wr-goal wr-st">
        {goal.goal > 0 ? (
          <>
            <p className="wr-goal-t">
              {goal.reached ? <b>Goal reached.</b> : <><b>{goal.goal - goal.done}</b> short of your goal of <b>{goal.goal}</b>.</>}
            </p>
            <span className="wr-gbar" role="progressbar" aria-label="Progress to your yearly goal" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
              <i className="grow-x" style={{ "--p": pct } as CSSProperties} />
            </span>
          </>
        ) : (
          <p className="wr-goal-t">No yearly goal set.</p>
        )}
      </div>
    </Slide>
  );
}

function Hours({ w }: { w: Wrapped }) {
  if (w.completedPlayedMin <= 0) return null;
  const hrs = w.completedPlayedMin / 60;
  const timed = w.completions.filter((c) => c.playedMin).length;
  return (
    <Slide hue="play" label="Hours played">
      <Big to={Math.round(hrs)} caption="hours played" />
      <p className="wr-aside wr-st">
        Across the games you finished{timed > 0 ? <>, about <b>{whole(hrs / timed)}</b> hours each</> : null}. It comes from the time played on your completions.
      </p>
    </Slide>
  );
}

function rank(a: WrappedCompletion, b: WrappedCompletion) {
  return (b.score ?? -1) - (a.score ?? -1) || (b.playedMin ?? -1) - (a.playedMin ?? -1) || a.completedOn.localeCompare(b.completedOn);
}

function TopGames({ w, gameOf }: { w: Wrapped; gameOf: (id: number, title: string) => ArtGame }) {
  const drawer = useGameDrawer();
  const ranked = useMemo(() => [...w.completions].filter((c) => c.score !== null || c.playedMin).sort(rank), [w.completions]);
  const fav = w.favourite ?? ranked[0] ?? null;
  if (!fav) return null;
  const rest = ranked.filter((c) => c.gameId !== fav.gameId).slice(0, 4);
  const game = gameOf(fav.gameId, fav.title);
  return (
    <section className="wr-top" aria-label="Top games">
      <Reveal as="div" className="wr-fav" style={hueVars("goal")}>
        <GameArt game={game} variant="hero" fadeTo="var(--panel)" />
        <div className="wr-fav-in wr-st">
          <span className="wr-fav-k">Favourite of the year</span>
          <h2><button type="button" onClick={() => drawer.open(fav.gameId)}>{fav.title}</button></h2>
          <p>
            Finished {dayLong(fav.completedOn)}
            {fav.platform ? ` on ${fav.platform}` : ""}
            {fav.playedMin ? `, ${formatDuration(fav.playedMin)} played` : ""}.
          </p>
          {fav.score !== null ? <span className="wr-fav-sc">{fav.score}<small>out of 10</small></span> : null}
        </div>
      </Reveal>
      {rest.length > 0 ? (
        <Reveal as="ol" className="wr-rank" aria-label="Next best games">
          {rest.map((c, i) => (
            <li key={`${c.gameId}-${c.completedOn}`}>
              <button type="button" onClick={() => drawer.open(c.gameId)}>
                <GameArt game={gameOf(c.gameId, c.title)} style={{ width: "100%" }} />
                <span className="wr-rank-n">{i + 2}</span>
                <span className="wr-rank-t">{c.title}</span>
                <span className="wr-rank-s">
                  {c.score !== null ? <b>{c.score}</b> : null}
                  {c.playedMin ? <span>{formatDuration(c.playedMin)}</span> : null}
                </span>
              </button>
            </li>
          ))}
        </Reveal>
      ) : null}
    </section>
  );
}

function Months({ w, current }: { w: Wrapped; current: number }) {
  const hasSessions = w.sessions.count > 0;
  const best = w.busiestMonth;
  const bm = best !== null ? w.byMonth[best]! : null;
  const comp: MonthBar[] = w.byMonth.map((m, i) => ({
    label: MONTH_SHORT[i]!,
    fullLabel: `${MONTH_LONG[i]} ${w.year}`,
    value: m.completions,
    current: i === best,
    tip: <><b>{MONTH_LONG[i]}</b><br />{plural(m.completions, "game", "games")} finished</>,
  }));
  const mins: MonthBar[] = w.byMonth.map((m, i) => ({
    label: MONTH_SHORT[i]!,
    fullLabel: `${MONTH_LONG[i]} ${w.year}`,
    value: hoursOf(m.minutes),
    current: w.year === current && i === new Date().getMonth(),
    tip: <><b>{MONTH_LONG[i]}</b><br />{m.minutes ? formatDuration(m.minutes) : "No time"} logged</>,
  }));
  const s = w.sessions;
  return (
    <>
      <Slide hue="done" className="wr-months" label="Your busiest month">
        <div className="wr-st wr-month-t">
          {best !== null && bm ? (
            <>
              <b className="wr-word">{MONTH_LONG[best]}</b>
              <p className="wr-aside">
                {bm.completions > 0 ? <><b>{plural(bm.completions, "game", "games")}</b> finished</> : "Most time logged"}
                {bm.minutes > 0 ? <>{bm.completions > 0 ? ", " : ": "}<b>{formatDuration(bm.minutes)}</b> logged</> : null}. Your busiest month of {w.year}.
              </p>
            </>
          ) : (
            <p className="wr-aside">No standout month.</p>
          )}
        </div>
        <div className="wr-chart wr-st">
          <MonthBars animate bars={comp} ariaLabel={`Games finished per month in ${w.year}`} />
        </div>
      </Slide>
      {hasSessions ? (
        <Panel title="Hours logged by month" hue="play">
          <p className="wr-note">From your logged sessions since {dayMonth(s.firstDay!)}, not the whole year.</p>
          <div className="wr-chart" style={{ height: 160 }}>
            <MonthBars bars={mins} ariaLabel={`Hours logged per month in ${w.year}, from sessions since ${dayMonth(s.firstDay!)}`} />
          </div>
        </Panel>
      ) : null}
    </>
  );
}

function Scores({ w }: { w: Wrapped }) {
  if (w.avgScore === null && w.hundredPercentCount === 0) return null;
  return (
    <Slide hue="goal" className="wr-scores" label="Scores">
      {w.avgScore !== null ? (
        <Big to={w.avgScore} format={(n) => n.toFixed(1)} caption="average score out of 10" />
      ) : null}
      {w.hundredPercentCount > 0 ? (
        <Big to={w.hundredPercentCount} caption={w.hundredPercentCount === 1 ? "game finished at 100%" : "games finished at 100%"} />
      ) : null}
    </Slide>
  );
}

function BacklogSlide({ w }: { w: Wrapped }) {
  const b = w.backlog;
  return (
    <Slide hue="backlog" className="wr-scores" label="Backlog">
      <Big to={b.added} caption={`${b.added === 1 ? "game" : "games"} added to your backlog`} />
      <Big to={b.finishedFromBacklog} caption={`${b.finishedFromBacklog === 1 ? "game" : "games"} finished from it`} />
    </Slide>
  );
}

function Breakdown({ title, items, total }: { title: string; items: { name: string; count: number }[]; total: number }) {
  const rows = items.slice(0, 8);
  return (
    <Reveal as="div" className="wr-brk">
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
    </Reveal>
  );
}

function Rarest({ w }: { w: Wrapped }) {
  const drawer = useGameDrawer();
  const a = w.achievements;
  if (a.unlocked === 0) return null;
  return (
    <Slide hue="goal" className="wr-ach" label="Achievements">
      <Big to={a.unlocked} caption={`${a.unlocked === 1 ? "achievement" : "achievements"} unlocked`} />
      <div className="wr-st wr-rare">
        {a.rarest ? (
          <>
            <b className="wr-word">{a.rarest.name}</b>
            <p className="wr-aside">
              Your rarest unlock, in <button type="button" onClick={() => drawer.open(a.rarest!.gameId)}>{a.rarest.title}</button>. Only {a.rarest.rarityPct}% of players have it.
            </p>
          </>
        ) : (
          <p className="wr-aside">No rarity data for these unlocks.</p>
        )}
      </div>
    </Slide>
  );
}

function Sessions({ w }: { w: Wrapped }) {
  const drawer = useGameDrawer();
  const s = w.sessions;
  const maxDay = Math.max(...s.byWeekday, 0);
  const topDay = maxDay > 0 ? s.byWeekday.indexOf(maxDay) : -1;
  return (
    <Reveal as="div">
      <Panel title="Logged sessions" hue="play" aside={s.firstDay && s.lastDay ? `${dayMonth(s.firstDay)} to ${dayMonth(s.lastDay)}` : undefined}>
        <p className="wr-note">These come from time you logged in this app since {dayMonth(s.firstDay!)}, so they cover only part of the year.</p>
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
        <div className="wr-sub">By weekday{topDay >= 0 ? `, most on ${WEEKDAYS[topDay]}s` : ""}</div>
        <WBars
          ariaLabel="Logged time by weekday"
          color="var(--len-1)"
          rows={WEEKDAYS.map((d, i) => ({
            key: d,
            label: d,
            value: s.byWeekday[i] ?? 0,
            display: s.byWeekday[i] ? formatDuration(s.byWeekday[i]!) : <span className="dash">—</span>,
            tip: <><b>{d}</b><br />{s.byWeekday[i] ? `${formatDuration(s.byWeekday[i]!)} logged` : "No time logged"}</>,
          }))}
        />
      </Panel>
    </Reveal>
  );
}

function Completions({ w, gameOf }: { w: Wrapped; gameOf: (id: number, title: string) => ArtGame }) {
  const drawer = useGameDrawer();
  if (w.completions.length === 0) return null;
  return (
    <Reveal as="div">
      <Panel title="Everything you finished" aside={plural(w.completedCount, "game", "games")} hue="done">
        <ul className="wr-list">
          {w.completions.map((c: WrappedCompletion, i) => (
            <li key={`${c.gameId}-${c.completedOn}-${i}`}>
              <button type="button" onClick={() => drawer.open(c.gameId)}>
                <GameArt game={gameOf(c.gameId, c.title)} w={56} />
                <span className="wr-li-t">
                  <span className="t">
                    {c.title}
                    {c.hundredPercent ? <em>100%</em> : null}
                  </span>
                  <span className="m">
                    <span>{dayMonth(c.completedOn)}</span>
                    {c.playedMin ? <span>{formatDuration(c.playedMin)}</span> : null}
                  </span>
                </span>
                <span className="sc" aria-label={c.score !== null ? `Score ${c.score}` : "Not rated"}>{c.score ?? <span className="dash">—</span>}</span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>
    </Reveal>
  );
}

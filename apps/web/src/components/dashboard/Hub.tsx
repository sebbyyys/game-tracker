import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import type { LucideIcon } from "lucide-react";
import { formatDuration, formatNumber, pluralize, runLength } from "@gt/core";
import { useEnrich, useGame, usePlaying, useSessions, useStats } from "../../lib/queries.ts";
import { dashboardClear } from "../../lib/forecast.ts";
import { setPinned, usePinCleanup, usePinned } from "../../lib/pin.ts";
import { useGameDrawer } from "../../router.tsx";
import { defaultPick, sortPlaying, withSteamPlayed } from "../playing/order.ts";
import { isOngoing, useShowProgress, type PlayingItem } from "../playing/parts.tsx";
import { useArtTint } from "../playing/useArtTint.ts";
import { EmptyState, ErrorState, GameArt, Icon, Skel } from "../ui.tsx";
import { useWishlist } from "../wishlist/queries.ts";
import { formatMinor, relativeTime } from "../wishlist/price.ts";
import { agoWords, buildRhythm, dayTitle, lastWeek, rhythmStart, RHYTHM_WEEKS, type RhythmLevel } from "./rhythm.ts";
import { joinMeta, PlatformLabel } from "../platforms/PlatformIcon.tsx";
import { NextGameLink } from "../playing/NothingOn.tsx";
import { AchievementsIcon, CalendarIcon, PinIcon, StartIcon } from "../icons/OwnIcon.tsx";

/**
 * The Midnight home: Continue playing, Play rhythm, key numbers, achievements with up next, and a wishlist deal.
 * Each panel loads on its own and holds its size while it waits. Classic can add them from "Add chart".
 */

const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dur = (m: number | null | undefined) => formatDuration(m);

function Head({ icon, title, sub, children }: { icon: LucideIcon; title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <div className="hub-head">
      <span className="hub-ico" aria-hidden="true"><Icon icon={icon} size={16} /></span>
      <h2>{title}</h2>
      {sub ? <span className="hub-sub">{sub}</span> : null}
      {children}
    </div>
  );
}

/** The game to keep going with, and the others on the go (most recently played first). */
export function useContinue() {
  const q = usePlaying();
  const rows = q.data?.rows;
  const today = q.data?.today ?? "";
  const pinned = usePinned();
  const progress = useShowProgress();
  usePinCleanup(rows?.map((r) => r.game.id));
  const items = useMemo(() => {
    if (!rows) return undefined;
    const withPlayed = (rows as PlayingItem[]).map((i) => withSteamPlayed(i, today));
    const live = withPlayed.filter((i) => !i.row.onHold);
    const main = defaultPick(live.length ? live : withPlayed, pinned);
    const rest = sortPlaying(withPlayed.filter((i) => i !== main), "recent", progress);
    return { main, rest };
  }, [rows, today, pinned, progress]);
  return { q, items, today };
}

/* ── Continue playing ── */

interface Stat {
  label: string;
  value: string;
  note?: string;
}

function ContinueSkeleton() {
  return (
    <section className="pn hub-pn hc" aria-busy="true" aria-label="Loading Continue playing">
      <Head icon={StartIcon} title="Continue playing" />
      <div className="hc-body">
        <Skel className="hc-cover" w={190} h={285} r={12} />
        <div className="hc-main"><Skel h={30} w="60%" /><Skel h={150} r={12} /><Skel h={12} /></div>
      </div>
    </section>
  );
}

export function ContinuePanel({ today: fallbackToday }: { today: string }) {
  const { q, items, today: viewToday } = useContinue();
  const portraits = useEnrich().data?.enabled === true;
  const today = viewToday || fallbackToday;
  const drawer = useGameDrawer();
  const showProgress = useShowProgress();
  const pinned = usePinned();
  const main = items?.main;
  const gameId = main?.row.gameId ?? null;
  const detail = useGame(gameId);
  const sessions = useSessions({ from: rhythmStart(today), to: today });
  const tint = useArtTint(main?.game);

  if (q.isError) return <section className="pn hub-pn hc"><Head icon={StartIcon} title="Continue playing" /><ErrorState error={q.error} retry={() => void q.refetch()} /></section>;
  if (!items) return <ContinueSkeleton />;
  if (!main)
    return (
      <section className="pn hub-pn hc">
        <Head icon={StartIcon} title="Continue playing" />
        <EmptyState row title="Nothing on the go."><NextGameLink /></EmptyState>
      </section>
    );

  const r = main.row;
  const g = main.game;
  const ongoing = isOngoing(main);
  const progressOn = showProgress && !ongoing;
  const length = runLength(main.playthrough, { ...g, hltbExtraMin: detail.data?.game.hltbExtraMin });
  const pct = Math.round((r.progress ?? 0) * 100);
  const mine = (sessions.data ?? []).filter((s) => s.gameId === gameId);
  const week = lastWeek(mine, today);
  const lastDayMin = r.lastPlayedOn ? mine.filter((s) => s.playedOn === r.lastPlayedOn).reduce((a, s) => a + s.minutes, 0) : 0;
  const ach = detail.data?.achievements ?? [];
  const unlocked = ach.filter((a) => a.status === "Unlocked").length;
  const startedDays = main.playthrough.startedOn ? Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${main.playthrough.startedOn}T00:00:00Z`)) / 86_400_000)) : null;

  const stats: Stat[] = [
    { label: "Game time", value: dur(r.playedMin), note: `${r.playedSource === "steam" ? "from Steam" : "logged"}${r.totalMin > r.playedMin ? `, ${dur(r.totalMin)} total` : ""}` },
    progressOn
      ? { label: "Progress", value: `${pct}%`, note: r.hoursLeftMin == null ? "no target" : `${dur(r.hoursLeftMin)} left` }
      : ongoing
        ? { label: "Target", value: "Ongoing", note: "no end" }
        : { label: "To beat", value: length ? dur(length.min) : "Not known", note: length?.of },
    r.lastPlayedOn
      ? { label: "Last played", value: agoWords(r.lastPlayedOn, today), note: lastDayMin > 0 ? `${dur(lastDayMin)} that day` : dayMonth(r.lastPlayedOn) }
      : { label: "Last played", value: "Not yet" },
    ach.length ? { label: "Achievements", value: `${unlocked} / ${ach.length}`, note: `${Math.round((unlocked / ach.length) * 100)}% unlocked` } : { label: "Achievements", value: "None", note: "not tracked" },
    { label: "This week", value: week.count ? dur(week.minutes) : "None", note: week.count ? pluralize(week.count, "day") : "last 7 days" },
    main.playthrough.startedOn
      ? { label: "Started", value: dayMonth(main.playthrough.startedOn), note: startedDays == null ? undefined : startedDays < 14 ? (startedDays === 0 ? "today" : pluralize(startedDays, "day ago", "days ago")) : `${Math.floor(startedDays / 7)} weeks ago` }
      : { label: "Started", value: "—" },
  ];

  // Length marks sit on the same scale as the bar: the playthrough's target.
  const target = r.targetMin;
  const extra = main.playthrough.hltbExtraMin ?? detail.data?.game.hltbExtraMin ?? null;
  const marks = target
    ? ([
        { label: "Main", min: main.playthrough.hltbMainMin ?? g.hltbMainMin },
        { label: "Extra", min: extra },
        { label: "100%", min: main.playthrough.hltb100Min ?? g.hltb100Min },
      ] as { label: string; min: number | null }[])
        .filter((m): m is { label: string; min: number } => m.min != null && m.min > 0 && m.min <= target * 1.001)
        .map((m) => ({ ...m, at: Math.min(1, m.min / target) }))
        .filter((m, i, all) => all.findIndex((o) => Math.abs(o.at - m.at) < 0.06) === i)
    : [];
  const meta = joinMeta([g.platform ? <PlatformLabel name={g.platform} size={20} /> : null, g.releaseYear, main.playthrough.target === "100%" ? "aiming for 100%" : main.playthrough.target === "Main+Extra" ? "main and extras" : ongoing ? "ongoing" : "main story"]);
  const sync = g.steamPlaytimeSyncedAt ? `synced from Steam ${relativeTime(g.steamPlaytimeSyncedAt)}` : undefined;
  const open = () => drawer.open(r.gameId);

  return (
    <section className="pn hub-pn hc" aria-labelledby="h-continue" {...tint}>
      <div className="hub-head">
        <span className="hub-ico" aria-hidden="true"><Icon icon={StartIcon} size={16} /></span>
        <h2 id="h-continue">Continue playing</h2>
        {sync ? <span className="hub-sub">{sync}</span> : null}
        <Link to="/playing" className="hub-all">{items.rest.length ? `All ${items.rest.length + 1} games` : "Open now playing"}</Link>
      </div>
      <div className="hc-body">
        <button type="button" className="hc-cover" aria-label={`Open ${r.title}`} onClick={open}>
          <GameArt game={g} spot="tall" portraits={portraits} />
        </button>
        <div className="hc-main">
          <div>
            <h3 className="hc-title"><button type="button" onClick={open}>{r.title}</button></h3>
            {meta ? <div className="hc-meta">{meta}</div> : null}
          </div>
          <dl className="hc-stats">
            {stats.map((s) => (
              <div key={s.label} className="hc-stat">
                <dt>{s.label}</dt>
                <dd>{s.value}</dd>
                {s.note ? <small>{s.note}</small> : null}
              </div>
            ))}
          </dl>
          {progressOn && target ? (
            <div className="hc-prog">
              <div className="hc-bar" role="progressbar" aria-label={`Progress on ${r.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                <i style={{ width: `${Math.max(1, Math.min(100, pct))}%` }} />
              </div>
              <div className="hc-marks" aria-hidden="true">
                {marks.map((m) => (
                  <span key={m.label} className={m.at > 0.93 ? "end" : undefined} style={m.at > 0.93 ? undefined : { left: `${m.at * 100}%` }} title={dur(m.min)}>{m.label}</span>
                ))}
              </div>
            </div>
          ) : null}
          <div className="hc-acts">
            {g.steamAppId ? <a className="btn primary" href={`steam://run/${g.steamAppId}`}>Play on Steam</a> : null}
            <button type="button" className="btn" onClick={open}>Details</button>
            <button type="button" className="btn ghost hero-pin" aria-pressed={r.gameId === pinned} onClick={() => setPinned(r.gameId === pinned ? null : r.gameId)} title={r.gameId === pinned ? "Pinned. Click to unpin." : "Show this game first every time"}><Icon icon={PinIcon} small /> Pin to top</button>
          </div>
        </div>
      </div>
      {items.rest.length ? (
        <ul className="hc-also" aria-label="Other games on the go">
          {items.rest.map((it) => {
            const row = it.row;
            const own = isOngoing(it) || !showProgress;
            const note = [own ? (row.playedMin > 0 ? `${dur(row.playedMin)} played` : null) : `${Math.round((row.progress ?? 0) * 100)}%`, row.lastPlayedOn ? agoWords(row.lastPlayedOn, today).toLowerCase() : null].filter(Boolean).join(", ");
            return (
              <li key={row.playthroughId}>
                <button type="button" onClick={() => drawer.open(row.gameId)}>
                  <GameArt game={it.game} spot="tall" portraits={portraits} />
                  <span className="hc-also-t"><b title={row.title}>{row.title}</b><small>{note || "Not played yet"}</small></span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

/* ── Play rhythm ── */

const LEVEL_NAME = ["no play", "a short day", "a good day", "a long day"];

export function RhythmPanel({ today }: { today: string }) {
  const sessions = useSessions({ from: rhythmStart(today), to: today });
  const rhythm = useMemo(() => (sessions.data ? buildRhythm(sessions.data, today) : null), [sessions.data, today]);
  const sub = `last ${RHYTHM_WEEKS} weeks`;
  if (sessions.isError) return <section className="pn hub-pn rh"><Head icon={CalendarIcon} title="Play rhythm" sub={sub} /><ErrorState error={sessions.error} retry={() => void sessions.refetch()} /></section>;
  if (!rhythm)
    return (
      <section className="pn hub-pn rh" aria-busy="true" aria-label="Loading Play rhythm">
        <Head icon={CalendarIcon} title="Play rhythm" sub={sub} />
        <div className="rh-body"><Skel h={160} r={12} /></div>
      </section>
    );
  if (rhythm.sessionCount === 0)
    return (
      <section className="pn hub-pn rh" aria-labelledby="h-rhythm">
        <div className="hub-head"><span className="hub-ico" aria-hidden="true"><Icon icon={CalendarIcon} size={16} /></span><h2 id="h-rhythm">Play rhythm</h2><span className="hub-sub">{sub}</span></div>
        <EmptyState row title="No play time in the last 12 weeks.">It appears here once Steam sync or logged sessions add some.</EmptyState>
      </section>
    );
  const played = rhythm.days.filter((d) => d.minutes > 0);
  const summary = `Daily play time over the last ${RHYTHM_WEEKS} weeks: ${formatDuration(rhythm.totalMin)} on ${pluralize(played.length, "day")}.`;
  const streakEnd = rhythm.streak.endsOn;
  return (
    <section className="pn hub-pn rh" aria-labelledby="h-rhythm">
      <div className="hub-head">
        <span className="hub-ico" aria-hidden="true"><Icon icon={CalendarIcon} size={16} /></span>
        <h2 id="h-rhythm">Play rhythm</h2>
        <span className="hub-sub">{sub}</span>
        <div className="rh-legend" aria-hidden="true">
          Less
          {[0, 1, 2, 3].map((l) => <i key={l} className={`rh-dot l${l}`} />)}
          More
        </div>
      </div>
      <div className="rh-body">
        <div className="rh-chart">
          <div className="rh-wd" aria-hidden="true"><span>Mon</span><span /><span>Wed</span><span /><span>Fri</span><span /><span>Sun</span></div>
          <div className="rh-cells" role="img" aria-label={summary}>
            {rhythm.days.map((d, i) => (
              // data-link: played the day before too, so Midnight can draw the line between the two stars.
              <span key={d.date} className={`rh-cell${d.future ? " fut" : ""}`} data-day={d.date} data-level={d.future ? undefined : d.level} data-link={!d.future && d.level > 0 && i % 7 !== 0 && rhythm.days[i - 1]!.level > 0 ? "" : undefined} title={d.future ? undefined : dayTitle(d)}>
                {d.future ? null : <i className={`rh-dot l${d.level as RhythmLevel}`} />}
              </span>
            ))}
          </div>
          <span />
          <div className="rh-months" aria-hidden="true">{rhythm.months.map((m, c) => <span key={c}>{m}</span>)}</div>
        </div>
        <dl className="rh-facts">
          <div>
            <dt>Longest streak</dt>
            <dd>{pluralize(rhythm.streak.days, "day")}{streakEnd ? <small> {streakEnd === today ? "so far" : `to ${dayMonth(streakEnd)}`}</small> : null}</dd>
          </div>
          <div>
            <dt>Favourite day</dt>
            <dd>{rhythm.favourite?.weekday ?? "—"}{rhythm.favourite ? <small> {dur(rhythm.favourite.avgMin)} avg</small> : null}</dd>
          </div>
          <div>
            <dt>Typical day</dt>
            <dd>{dur(rhythm.typicalMin)}</dd>
          </div>
        </dl>
      </div>
      <div className="vh"><table>
        <caption>Play time by day, last {RHYTHM_WEEKS} weeks ({LEVEL_NAME.join(", ")} are the four dot sizes)</caption>
        <thead><tr><th>Day</th><th>Play time</th></tr></thead>
        <tbody>{played.map((d) => <tr key={d.date}><td>{dayTitle({ date: d.date, minutes: 0 }).replace(", no play", "")}</td><td>{dur(d.minutes)}</td></tr>)}</tbody>
      </table></div>
    </section>
  );
}

/* ── Key numbers ── */

function Spark({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(...values, 1);
  return (
    <span className="kp-spark" role="img" aria-label={label}>
      {values.map((v, i) => <i key={i} className={v > 0 ? "on" : undefined} style={{ height: `${Math.max(8, (v / max) * 100)}%` }} />)}
    </span>
  );
}

export function KpiPanel() {
  const stats = useStats();
  const wish = useWishlist();
  const t = stats.data?.tiles;
  if (stats.isError) return <section className="pn hub-pn kp"><ErrorState error={stats.error} retry={() => void stats.refetch()} /></section>;
  if (!t || !stats.data)
    return (
      <section className="pn hub-pn kp" aria-busy="true" aria-label="Loading key numbers">
        <div className="kp-grid">{[0, 1, 2, 3].map((i) => <div key={i} className="kp-tile"><Skel h={14} w="50%" /><Skel h={34} w="60%" style={{ margin: "10px 0" }} /><Skel h={14} /></div>)}</div>
      </section>
    );
  const clear = dashboardClear(stats.data);
  const onSale = wish.data?.filter((w) => (w.price.cutPct ?? 0) > 0).length ?? null;
  const months = stats.data.completionsByMonth.months.map((m) => m.games);
  const hasMonths = months.some((n) => n > 0);
  const tiles = [
    { key: "backlog", to: "/backlog", label: "Backlog", value: formatNumber(t.ownedBacklog.value), note: t.ownedBacklog.value === 1 ? "game owned" : "games owned", spark: null },
    { key: "clear", to: "/backlog", label: "Time to clear", value: `${formatNumber(Math.round(t.ownedBacklog.mainMin / 60))}h`, note: clear.label ? `${clear.label} ${clear.pace}` : clear.pace || "no date yet", spark: null },
    {
      key: "done",
      to: "/completed",
      label: "Completed",
      value: formatNumber(t.completedAllTime.value),
      note: t.avgScore.value != null ? `${t.avgScore.value.toFixed(1)} average score` : "no scores yet",
      spark: hasMonths ? { values: months, label: `Games finished per month in ${stats.data.completionsByMonth.year}: ${months.join(", ")}` } : null,
    },
    { key: "wish", to: "/wishlist", label: "Wishlist", value: formatNumber(wish.data?.length ?? t.backlog.wishlist), note: onSale == null ? "not owned yet" : onSale > 0 ? `${onSale} on sale now` : "none on sale", spark: null },
  ];
  return (
    <section className="pn hub-pn kp" aria-label="Key numbers">
      <div className="kp-grid">
        {tiles.map((x) => (
          <Link key={x.key} to={x.to} className="kp-tile" data-kpi={x.key}>
            <span className="kp-label">{x.label}</span>
            <span className="kp-value">{x.value}</span>
            <span className="kp-foot">
              <span className="kp-note">{x.note}</span>
              {x.spark ? <Spark values={x.spark.values} label={x.spark.label} /> : null}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/* ── Achievements and up next ── */

const CELLS = 64;

/** `upNext`: also list what to play next, unless that has a panel of its own on the page. */
export function AchievementsPanel({ today, upNext }: { today: string; upNext: boolean }) {
  const { items, q } = useContinue();
  const stats = useStats();
  const drawer = useGameDrawer();
  const main = items?.main;
  const detail = useGame(main?.row.gameId ?? null);
  const ach = detail.data?.achievements ?? [];
  const loading = q.isPending || (main != null && detail.isPending);

  const unlockedList = ach.filter((a) => a.status === "Unlocked");
  const unlocked = unlockedList.length;
  const total = ach.length;
  const filled = total > CELLS ? Math.round((unlocked / total) * CELLS) : unlocked;
  const cells = Math.min(total, CELLS);
  const latest = unlockedList.map((a) => a.unlockedOn).filter((d): d is string => !!d).sort().at(-1);
  const rarest = unlockedList.map((a) => a.rarityPct).filter((n): n is number => n != null).sort((a, b) => a - b)[0];
  const quickMin = (stats.data?.tiles.quickWins.underHours ?? 0) * 60;

  return (
    <section className="pn hub-pn ac" aria-labelledby="h-ach">
      <div className="hub-head">
        <span className="hub-ico" aria-hidden="true"><Icon icon={AchievementsIcon} size={16} /></span>
        <h2 id="h-ach">Achievements</h2>
        {main ? <span className="hub-sub" title={main.row.title}>{main.row.title}</span> : null}
      </div>
      {loading ? (
        <div className="ac-top" aria-busy="true"><Skel h={110} r={12} /></div>
      ) : !main ? (
        <p className="ac-none">Start a game to see its achievements here.</p>
      ) : total === 0 ? (
        <p className="ac-none">No achievements are tracked for {main.row.title} yet.</p>
      ) : (
        <div className="ac-top">
          <div className="ac-fig">
            <div className="ac-big"><b>{unlocked}</b><span> / {total}</span></div>
            <div className="ac-cap">unlocked</div>
            <dl className="ac-facts">
              <div><dt>Latest</dt><dd>{latest ? agoWords(latest, today) : "—"}</dd></div>
              {rarest != null ? <div><dt>Rarest</dt><dd>{rarest < 10 ? rarest.toFixed(1) : Math.round(rarest)}%</dd></div> : null}
              <div><dt>Complete</dt><dd>{Math.round((unlocked / total) * 100)}%</dd></div>
            </dl>
          </div>
          <div className="ac-cells" role="img" aria-label={`${unlocked} of ${total} achievements unlocked`}>
            {Array.from({ length: cells }, (_, i) => <i key={i} className={i < filled ? "on" : undefined} />)}
          </div>
        </div>
      )}
      {upNext ? <table className="ac-next">
                <thead><tr><th>Up next</th><th>Length</th><th className="r">Status</th></tr></thead>
        <tbody>
          {stats.data
            ? stats.data.upNext.slice(0, 4).map((g) => {
                const quick = g.hltbMainMin != null && quickMin > 0 && g.hltbMainMin <= quickMin;
                return (
                  <tr key={g.gameId}>
                    <td><button type="button" className="rowlink" title={g.title} onClick={() => drawer.open(g.gameId)}>{g.title}</button>{g.reason ? <small className="ac-why">{g.reason}</small> : null}</td>
                    <td>{g.hltbMainMin != null ? dur(g.hltbMainMin) : "Unknown"}</td>
                    <td className="r"><span className={`ac-dot${quick ? " q" : ""}`} aria-hidden="true" />{quick ? "Quick win" : "Backlog"}</td>
                  </tr>
                );
              })
            : [0, 1, 2, 3].map((i) => <tr key={i} aria-hidden="true"><td colSpan={3}><Skel h={20} /></td></tr>)}
        </tbody>
      </table> : null}
    </section>
  );
}

/* ── Wishlist deal ── */

export function DealPanel() {
  const wish = useWishlist();
  const deal = useMemo(() => {
    const on = (wish.data ?? []).filter((w) => (w.price.cutPct ?? 0) > 0 && w.price.currentMinor != null);
    return on.sort((a, b) => (b.price.cutPct ?? 0) - (a.price.cutPct ?? 0) || (a.price.currentMinor ?? 0) - (b.price.currentMinor ?? 0))[0];
  }, [wish.data]);
  if (!deal) return null;
  const p = deal.price;
  return (
    <section className="pn hub-pn dl" aria-label="Wishlist deal">
      <div className="dl-text">
        <b>{deal.title} is {Math.round(p.cutPct ?? 0)}% off</b>
        <span>On your wishlist, {formatMinor(p.currentMinor, p.currency)}{p.store ? ` on ${p.store}` : ""}</span>
      </div>
      <Link to="/wishlist" className="btn primary">See prices</Link>
    </section>
  );
}


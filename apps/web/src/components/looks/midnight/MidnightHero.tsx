import { Ellipsis } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { buildRuns, formatDuration, pluralize, runLength, targetMinutes, yearOf } from "@gt/core";
import { hexToOklch } from "../../../lib/accent.ts";
import { setPinned, usePinned } from "../../../lib/pin.ts";
import { useGame, usePlaying, useSessions, useSettings, useStats } from "../../../lib/queries.ts";
import { useEnrichSources } from "../../../lib/sources.ts";
import { useGameDrawer } from "../../../router.tsx";
import { LogTimeDialog } from "../../actions/LogTimeDialog.tsx";
import { WeekStrip } from "../../dashboard/DashHero.tsx";
import { GameSwitch, type SwitchView } from "../../dashboard/GameSwitch.tsx";
import { steamSynced } from "../../dashboard/leftOff.ts";
import { agoWords, lastWeek } from "../../dashboard/rhythm.ts";
import { useGameSwitch } from "../../dashboard/useGameSwitch.ts";
import { lastPlayedGame } from "../../playing/order.ts";
import { isOngoing, useShowProgress, type PlayingItem } from "../../playing/parts.tsx";
import { PlatformLabel } from "../../platforms/PlatformIcon.tsx";
import { EmptyState, GameArt, Icon, Skel } from "../../ui.tsx";
import { relativeTime } from "../../wishlist/price.ts";
import { sampleMood } from "../../wrapped/mood.ts";
import { summarise } from "./summary.ts";
import { NextGameLink } from "../../playing/NothingOn.tsx";
import { PinIcon, StartIcon, TimeIcon } from "../../icons/OwnIcon.tsx";
import "./hero.css";
import { SyncedMark } from "../../steam/SyncSteam.tsx";

const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const TARGET_WORD: Record<string, string> = { Main: "main story", "Main+Extra": "main and extras", "100%": "to 100%" };

/**
 * Midnight's "hero" panel: the game's art with its colour as a glow, the game switcher (keys 1 to 5) and "This week"
 * beside it. Only the art and the glow follow the game.
 */
export default function MidnightHero({ today, goal }: { today: string; goal?: boolean }) {
  const { loading, day, hero } = useGameSwitch(today);
  return (
    <section className="pn mh" aria-label="This week and the game on the go" aria-busy={loading}>
      <div className="mh-main">
        {loading ? <Skel className="mh-sk" h={420} r={26} /> : hero ? <Card key={hero.playthrough.id} item={hero} today={day} /> : (
          <div className="mh-none"><EmptyState title="Nothing on the go."><NextGameLink /></EmptyState></div>
        )}
        <GameSwitch today={today} draw={(v) => <Switcher {...v} />} />
      </div>
      <WeekStrip today={day} goal={goal} listAch slim />
    </section>
  );
}

function Card({ item, today }: { item: PlayingItem; today: string }) {
  const { row: r, game: g, playthrough: pt } = item;
  const drawer = useGameDrawer();
  const detail = useGame(r.gameId);
  const mine = useSessions({ gameId: r.gameId });
  const settings = useSettings().data;
  const sources = useEnrichSources();
  const showProgress = useShowProgress();
  const pinned = usePinned() === r.gameId;
  const [logging, setLogging] = useState(false);
  const [glow, setGlow] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    // A grey cover glows grey: sampleMood always adds colour, which would turn it red.
    void sampleMood(g).then((m) => live && setGlow(m ? (hexToOklch(m.base).c < 0.03 ? m.base : m.mood) : null));
    return () => { live = false; };
  }, [g]);

  const run = useMemo(() => (detail.data ? buildRuns(detail.data.game, detail.data.playthroughs, detail.data.completions).find((x) => x.playthroughId === pt.id) : undefined), [detail.data, pt.id]);
  const target = detail.data ? targetMinutes(pt, detail.data.game) : r.targetMin;
  const ongoing = isOngoing(item);
  const pct = showProgress && !ongoing && target && target > 0 ? Math.round((r.playedMin / target) * 100) : null;
  const marks = pct === null || !target ? [] : ([
    ["Main", pt.hltbMainMin ?? g.hltbMainMin],
    ["Extra", pt.hltbExtraMin ?? detail.data?.game.hltbExtraMin ?? null],
    ["100%", pt.hltb100Min ?? g.hltb100Min],
  ] as const)
    .flatMap(([label, min]) => (min != null && min > 0 && min <= target * 1.001 ? [{ label, at: Math.min(1, min / target) }] : []))
    .filter((m, i, all) => all.findIndex((o) => Math.abs(o.at - m.at) < 0.06) === i);
  const length = runLength(pt, { ...g, hltbExtraMin: detail.data?.game.hltbExtraMin });

  const sessions = mine.data ?? [];
  const week = lastWeek(sessions, today);
  const lastDayMin = r.lastPlayedOn ? sessions.filter((s) => s.playedOn === r.lastPlayedOn).reduce((a, s) => a + s.minutes, 0) : 0;
  const last = r.lastPlayedOn ? `Last played ${agoWords(r.lastPlayedOn, today).toLowerCase()}${lastDayMin > 0 ? `, ${formatDuration(lastDayMin)}` : ""}.` : "Not played yet.";
  const ach = detail.data?.achievements ?? [];
  const unlocked = ach.filter((a) => a.status === "Unlocked").length;
  const synced = steamSynced({ source: r.playedSource, game: g, mode: settings?.steam.playtimeSync, configured: !!sources.data?.steam });

  const open = () => drawer.open(r.gameId);
  // The game's right-click menu (timer, achievements and the rest), for people who don't long-press or right-click.
  const openMenu = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    e.currentTarget.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left, clientY: b.bottom + 4 }));
  };

  return (
    <div className="mh-card" style={glow ? ({ "--glow": glow } as CSSProperties) : undefined} data-game-id={r.gameId}>
      <GameArt game={g} variant="hero" className="mh-art" />
      <div className="mh-body">
        <p className="mh-kicker">
          <span>{run?.label ?? pt.name ?? "Current run"}</span>
          {g.platform ? <PlatformLabel name={g.platform} size={16} /> : null}
          {g.releaseYear ? <span>{g.releaseYear}</span> : null}
        </p>
        <h2 className={`mh-title${r.title.length > 34 ? " long" : ""}`}><button type="button" onClick={open}>{r.title}</button></h2>
        <p className="mh-last">
          {last}
          {pt.startedOn ? ` Started ${dayMonth(pt.startedOn)}.` : ""}
          {g.steamPlaytimeSyncedAt ? ` Steam time read ${relativeTime(g.steamPlaytimeSyncedAt)}.` : ""}
        </p>
        <dl className="mh-nums">
          <div><dt>Played</dt><dd className="num">{formatDuration(r.playedMin)}</dd><small>{r.playedSource === "steam" ? "from Steam" : "logged"}{r.totalMin > r.playedMin ? `, ${formatDuration(r.totalMin)} in all` : ""}</small></div>
          {pct !== null && r.hoursLeftMin != null ? (
            <div><dt>Left</dt><dd className="num">{formatDuration(r.hoursLeftMin)}</dd><small>{TARGET_WORD[pt.target] ?? pt.target}</small></div>
          ) : ongoing || showProgress ? (
            <div><dt>Target</dt><dd>{ongoing ? "Ongoing" : r.target}</dd><small>{ongoing ? "no end" : "no length known"}</small></div>
          ) : (
            <div><dt>To beat</dt><dd className="num">{length ? formatDuration(length.min) : "Not known"}</dd>{length ? <small>{length.of}</small> : null}</div>
          )}
          <div><dt>Last 7 days</dt><dd className="num">{week.count ? formatDuration(week.minutes) : "None"}</dd>{week.count ? <small>{pluralize(week.count, "day")}</small> : null}</div>
          {ach.length ? <div><dt>Achievements</dt><dd className="num">{unlocked} / {ach.length}</dd><small>{Math.round((unlocked / ach.length) * 100)}% unlocked</small></div> : null}
        </dl>
        {pct !== null && target ? (
          <div className="mh-prog">
            <div className="mh-bar" role="progressbar" aria-label={`Progress on ${r.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, pct)}>
              <i style={{ width: `${Math.max(1, Math.min(100, pct))}%` }} />
            </div>
            {marks.length > 1 ? (
              <div className="mh-marks" aria-hidden="true">
                {marks.map((m) => <span key={m.label} className={m.at > 0.93 ? "end" : undefined} style={m.at > 0.93 ? undefined : { left: `${m.at * 100}%` }}>{m.label}</span>)}
              </div>
            ) : null}
            <p className="mh-of">{pct}% of the {formatDuration(target)} target</p>
          </div>
        ) : null}
        <div className="mh-acts">
          {synced ? (
            <p className="mh-synced"><SyncedMark game={g} /> Synced from Steam</p>
          ) : (
            <button type="button" className="btn mh-log" onClick={() => setLogging(true)}><Icon icon={TimeIcon} small /> Log time</button>
          )}
          {g.steamAppId ? <a className="btn mh-alt" href={`steam://run/${g.steamAppId}`}><Icon icon={StartIcon} small /> Play on Steam</a> : null}
          <button type="button" className="btn mh-alt" onClick={open}>Open game</button>
          <button type="button" className="mh-ico hero-pin" aria-pressed={pinned} aria-label="Pin to top" title={pinned ? "Pinned. Click to unpin." : "Show this game first every time"} onClick={() => setPinned(pinned ? null : r.gameId)}><Icon icon={PinIcon} /></button>
          <button type="button" className="mh-ico" aria-haspopup="menu" aria-label={`More for ${r.title}`} title="Timer and more" onClick={openMenu}><Icon icon={Ellipsis} /></button>
        </div>
      </div>
      {logging ? <LogTimeDialog playthroughId={pt.id} title={r.title} onClose={() => setLogging(false)} /> : null}
    </div>
  );
}

/** Small covers for the games on the go. GameSwitch owns the number keys. */
function Switcher({ hero, choices, choose }: SwitchView) {
  const showProgress = useShowProgress();
  return (
    <div className="mh-sw" role="group" aria-label="Choose the game on the dashboard">
      {choices.map((c, n) => {
        const left = showProgress && !isOngoing(c) && c.row.hoursLeftMin != null;
        return (
          <button key={c.row.gameId} type="button" data-game-id={c.row.gameId} title={c.row.title} aria-pressed={c.row.gameId === hero?.row.gameId} aria-keyshortcuts={String(n + 1)} onClick={() => choose(c.row.gameId)}>
            <GameArt game={c.game} />
            <b>{c.row.title}</b>
            <span className="mh-sub">
              <small>{left ? `${formatDuration(c.row.hoursLeftMin)} left` : c.row.onHold ? "On hold" : `${formatDuration(c.row.playedMin)} played`}</small>
              <kbd aria-hidden="true">{n + 1}</kbd>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** The "headline" panel: one plain sentence about the year. Off unless added, or a dashboard saved before had it. */
export function Headline({ today }: { today: string }) {
  const stats = useStats().data;
  const playing = usePlaying().data;
  const showProgress = useShowProgress();
  const drawer = useGameDrawer();
  if (!stats || !playing) return <p className="mh-say" aria-hidden="true">&nbsp;</p>;
  const rows = playing.rows as PlayingItem[];
  const near = showProgress
    ? rows.filter((i) => !i.row.onHold && !isOngoing(i) && (i.row.hoursLeftMin ?? 0) > 0).sort((a, b) => a.row.hoursLeftMin! - b.row.hoursLeftMin!)[0]
    : undefined;
  const recent = showProgress ? null : lastPlayedGame(rows, today);
  const t = stats.tiles;
  const s = summarise({
    year: yearOf(today),
    goal: stats.statsYear === yearOf(today) ? stats.goal.goal : 0,
    done: stats.statsYear === yearOf(today) ? stats.goal.done : 0,
    closest: near ? { id: near.row.gameId, title: near.row.title, leftMin: near.row.hoursLeftMin! } : null,
    recent,
    playing: rows.length,
    backlog: t.ownedBacklog.value,
    total: t.backlog.value + t.completedAllTime.value,
  });
  return (
    <p className="mh-say">
      {s.before}
      {s.game ? <button type="button" data-game-id={s.game.id} onClick={() => drawer.open(s.game!.id)}>{s.game.title}</button> : null}
      {s.after}
    </p>
  );
}

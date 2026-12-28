import { useEffect, useMemo, useState, type ReactNode } from "react";
import { formatDuration, runLengthText, weekSummary } from "@gt/core";
import { sessionsFrom } from "../../../lib/prefetch.ts";
import { useAchievements, usePlaying, useSessions, useStats } from "../../../lib/queries.ts";
import { usePhone } from "../../../lib/use-media.ts";
import { useGameDrawer } from "../../../router.tsx";
import { LogTimeDialog } from "../../actions/LogTimeDialog.tsx";
import { LeftOffBody } from "../../dashboard/LeftOff.tsx";
import { agoWords } from "../../dashboard/rhythm.ts";
import { useGameSwitch } from "../../dashboard/useGameSwitch.ts";
import { GameArt, type ArtGame } from "../../GameArt.tsx";
import { lastPlayedGame } from "../../playing/order.ts";
import { useShowProgress, type PlayingItem } from "../../playing/parts.tsx";
import { sampleMood } from "../../wrapped/mood.ts";
import { Icon, Skel } from "../../ui.tsx";
import { eveningFrom, heroFacts, usualEvening, verdict } from "./lampData.ts";
import { useSynced } from "./synced.ts";
import { Tonight } from "./Switch.tsx";
import { NextGameLink } from "../../playing/NothingOn.tsx";
import { TimeIcon } from "../../icons/OwnIcon.tsx";
import { SyncedMark } from "../../steam/SyncSteam.tsx";

/** How bright a cover is on average, 0 to 1. */
const lightness = (hex: string) => [1, 3, 5].reduce((sum, at, i) => sum + parseInt(hex.slice(at, at + 2), 16) * [0.2126, 0.7152, 0.0722][i]!, 0) / 255;

/** The game's art behind the hero. A new game's picture fades in over the last one. */
function StageArt({ game }: { game: ArtGame | undefined }) {
  const [layers, setLayers] = useState<ArtGame[]>(game ? [game] : []);
  const [bright, setBright] = useState(false);
  if (game && layers.at(-1)?.id !== game.id) setLayers(matchMedia("(prefers-reduced-motion: reduce)").matches ? [game] : [...layers.slice(-1), game]);
  useEffect(() => {
    if (!game) return;
    let live = true;
    void sampleMood(game).then((m) => live && setBright(!!m && lightness(m.base) > 0.45));
    return () => {
      live = false;
    };
  }, [game]);
  return (
    <div className={`ll-art${bright ? " is-bright" : ""}`} aria-hidden="true">
      {game
        ? layers.map((g, i) => (
            <div key={g.id} className={i ? "ll-art-in" : undefined} onAnimationEnd={() => setLayers([g])}>
              <GameArt game={g} variant="hero" />
            </div>
          ))
        : null}
      <div className="ll-scrim" />
    </div>
  );
}

function Feature({ item, today, merged, children }: { item: PlayingItem; today: string; merged: boolean; children: ReactNode }) {
  const { row: r, game: g, playthrough: pt } = item;
  const drawer = useGameDrawer();
  const achievements = useAchievements(r.gameId);
  const recent = useSessions({ from: eveningFrom(today), to: today });
  const [logging, setLogging] = useState(false);
  const synced = useSynced(item);
  const showProgress = useShowProgress();
  const evening = useMemo(() => usualEvening(recent.data ?? []), [recent.data]);
  const list = achievements.data ?? [];
  const facts = heroFacts({
    area: r.currentArea,
    ago: r.lastPlayedOn ? agoWords(r.lastPlayedOn, today).toLowerCase() : null,
    playedMin: r.playedMin,
    targetMin: showProgress ? r.targetMin : null,
    length: showProgress ? null : runLengthText(pt, g),
    target: r.target,
    ongoing: !!g.ongoing,
    evening,
    unlocked: list.filter((a) => a.status === "Unlocked").length,
    achievements: list.length,
  });
  const frac = showProgress && !g.ongoing && r.targetMin ? Math.min(1, r.playedMin / r.targetMin) : null;
  const pct = frac == null ? 0 : Math.round(frac * 100);
  return (
    <>
      <div className="ll-feature">
        <h2 id="ll-title" className={`ll-title${r.title.length > 18 ? " is-long" : ""}`}>
          <button type="button" onClick={() => drawer.open(r.gameId)}>{r.title}</button>
        </h2>
        <p className="ll-facts">{facts}</p>
        <div className="ll-acts">
          {synced ? (
            <p className="ll-synced"><SyncedMark game={g} size={15} /> Synced from Steam</p>
          ) : (
            <button type="button" className="btn primary" onClick={() => setLogging(true)}><Icon icon={TimeIcon} small /> Log time</button>
          )}
          <button type="button" className="btn" onClick={() => drawer.open(r.gameId)}>Open game</button>
        </div>
        {frac == null ? (
          <p className="ll-meter-text">{formatDuration(r.playedMin)} played</p>
        ) : (
          <div className="ll-progress">
            <div className="ll-meter" role="progressbar" aria-label={`Progress, ${r.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
            <p className="ll-meter-text"><span>{formatDuration(r.playedMin)} of {formatDuration(r.targetMin!)}</span><span>{pct}%</span></p>
          </div>
        )}
      </div>
      {children}
      {merged ? (
        <div className="ll-lo">
          <h3 id="lo-h">Where you left off</h3>
          <LeftOffBody key={pt.id} item={item} today={today} act={false} />
        </div>
      ) : null}
      {logging ? <LogTimeDialog playthroughId={pt.id} title={r.title} onClose={() => setLogging(false)} /> : null}
    </>
  );
}

/**
 * Where the year's goal stands, in one big sentence under the hero. It takes in the week's hours too, unless the goals
 * below have a line for them (`goals`), so the week is said once.
 */
function VerdictLine({ today, goals }: { today: string; goals: boolean }) {
  const stats = useStats().data;
  const playing = usePlaying().data;
  const sessions = useSessions({ from: sessionsFrom(today) }).data;
  const showProgress = useShowProgress();
  const drawer = useGameDrawer();
  if (!stats || !playing || String(stats.statsYear) !== stats.today.slice(0, 4)) return null;
  const near = showProgress
    ? playing.rows
        .map((i) => i.row)
        .filter((r) => !r.onHold && (r.hoursLeftMin ?? 0) > 0)
        .sort((a, b) => a.hoursLeftMin! - b.hoursLeftMin!)[0]
    : undefined;
  const recent = showProgress ? null : lastPlayedGame(playing.rows as PlayingItem[], stats.today);
  const weekLine = goals && stats.extraGoals?.some((g) => g.kind === "weekHours");
  const weekMin = weekLine || !sessions ? 0 : weekSummary(sessions, [], stats.today).thisMin;
  const v = verdict({ weekMin, done: stats.goal.done, goal: stats.goal.goal, year: stats.statsYear, near: near ? { id: near.gameId, title: near.title, left: near.hoursLeftMin! } : null, recent });
  return (
    <p className="ll-verdict">
      {v.before}
      {v.game ? <button type="button" data-game-id={v.game.id} onClick={() => drawer.open(v.game!.id)}>{v.game.title}</button> : null}
      {v.after}
    </p>
  );
}

/**
 * The Lamplight hero: the game's art, what it is, where things stand and Log time. `staged` lets the art run to the edges
 * of the page behind the heading (the hero is first and the dashboard isn't being edited); `merged` puts "Where you left
 * off" inside it.
 */
export function Stage({ today, merged, staged, goals }: { today: string; merged: boolean; staged: boolean; goals: boolean }) {
  const { loading, day, hero } = useGameSwitch(today);
  const phone = usePhone();
  return (
    <>
      <section className={`ll-hero${!loading && !hero ? " card idle" : staged ? " staged" : " card"}`} aria-labelledby={hero ? (merged ? "lo-h" : "ll-title") : "ll-title"} aria-busy={loading} data-game-id={hero?.row.gameId}>
        <StageArt game={hero?.game} />
        {loading ? (
          <div className="ll-feature"><Skel h={230} r={14} /></div>
        ) : hero ? (
          <Feature item={hero} today={day} merged={merged}>{phone ? <Tonight today={today} /> : null}</Feature>
        ) : (
          <div className="ll-feature">
            <h2 id="ll-title" className="ll-title">Nothing on the go</h2>
            <p className="ll-facts"><NextGameLink /></p>
          </div>
        )}
      </section>
      <VerdictLine today={today} goals={goals} />
    </>
  );
}

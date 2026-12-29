import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { formatDuration, weekSummary } from "@gt/core";
import { hexToOklch } from "../../lib/accent.ts";
import { highVars } from "../../lib/highContrast.ts";
import { lookVars, type LookPrefs } from "../../lib/lookColours.ts";
import type { Style } from "../../lib/looks.ts";
import { sessionsFrom } from "../../lib/prefetch.ts";
import { useGameIndex, usePlaying, useSessions, useStats } from "../../lib/queries.ts";
import { CALM_HUE, hueFrom, roomVars, type RoomHue } from "../../lib/room.ts";
import type { Theme } from "../../lib/theme.ts";
import { agoWords, buildRhythm, type RhythmLevel } from "../dashboard/rhythm.ts";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { verdict } from "../looks/lamplight/lampData.ts";
import { tintVar, useTint } from "../looks/handheld/useTint.ts";
import { lastPlayedGame, pickHero, sortPlaying, withSteamPlayed } from "../playing/order.ts";
import type { PlayingItem } from "../playing/parts.tsx";
import { sampleMood } from "../wrapped/mood.ts";
import "../../styles/look-preview.css";

interface Shot {
  game: ArtGame;
  title: string;
}
/** What the pictures on the look cards say: your own games and figures, nothing made up. */
export interface Mine {
  hero: (Shot & { platform: string | null; played: string; ago: string }) | null;
  /** The games on the go, the one you last played first. */
  onTheGo: (Shot & { time: string })[];
  /** Next from the backlog. */
  ideas: Shot[];
  week: string;
  weekMin: number;
  goal: { done: number; goal: number; year: number };
  days: RhythmLevel[];
}

/** The dashboard's own queries. Null until they have answered, so the cards stay plain while loading. */
export function useMine(): Mine | null {
  const playing = usePlaying().data;
  const stats = useStats().data;
  const sessions = useSessions({ from: sessionsFrom(stats?.today ?? new Date().toLocaleDateString("en-CA")) }).data;
  const index = useGameIndex().data;
  return useMemo(() => {
    if (!playing || !stats || !sessions) return null;
    const today = stats.today;
    const rows = (playing.rows as PlayingItem[]).map((i) => withSteamPlayed(i, today));
    const last = lastPlayedGame(rows, today);
    const hero = rows.find((i) => i.row.gameId === last?.id) ?? pickHero(rows, null, today, false);
    const others = sortPlaying(rows, "recent", false).filter((i, n, all) => i.row.gameId !== hero?.row.gameId && all.findIndex((o) => o.row.gameId === i.row.gameId) === n);
    const games = new Map((index ?? []).map((g) => [g.id, g]));
    const weekMin = weekSummary(sessions, [], today).thisMin;
    return {
      hero: hero ? { game: hero.game, title: hero.row.title, platform: hero.row.platform, played: formatDuration(hero.row.playedMin), ago: hero.row.lastPlayedOn ? `Last played ${agoWords(hero.row.lastPlayedOn, today).toLowerCase()}` : "Not played yet" } : null,
      onTheGo: (hero ? [hero, ...others] : others).slice(0, 5).map((i) => ({ game: i.game, title: i.row.title, time: formatDuration(i.row.playedMin) })),
      ideas: stats.upNext.slice(0, 3).map((g) => ({ game: games.get(g.gameId) ?? { id: g.gameId, title: g.title }, title: g.title })),
      week: formatDuration(weekMin),
      weekMin,
      goal: { done: stats.goal.done, goal: stats.goal.goal, year: stats.statsYear },
      days: buildRhythm(sessions, today, 2).days.map((d) => d.level),
    };
  }, [playing, stats, sessions, index]);
}

/** The game's own colour, as Midnight's glow and Lamplight's room use it. */
function useArtColour(game: ArtGame | undefined) {
  const [read, setRead] = useState<{ base: string; mood: string } | null>(null);
  useEffect(() => {
    if (!game) return setRead(null);
    let live = true;
    void sampleMood(game).then((m) => live && setRead(m));
    return () => {
      live = false;
    };
  }, [game?.id, game?.artVersion, game?.artKinds?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return read;
}

/**
 * One small picture of your dashboard in a look. Its colours are the stylesheet's (styles/look-preview.css) with your
 * picks for that look put on top, so it changes as you change them.
 */
export function LookPreview({ look, theme, high, prefs, mine }: { look: Style; theme: Theme; high: boolean; prefs: LookPrefs; mine: Mine }) {
  const art = useArtColour(mine.hero?.game);
  const follows = look === "lamplight" && prefs.mode !== "own";
  const room: RoomHue = art ? hueFrom(art.base) : CALM_HUE;
  const own: Record<string, string> = follows ? roomVars(room, theme) : lookVars(look, prefs, theme);
  const vars = { ...(high ? highVars(look, own, theme) : own) } as Record<string, string>;
  // A grey cover glows grey: the mood colour always adds some, which would turn it red.
  if (look === "midnight" && art) vars["--glow"] = hexToOklch(art.base).c < 0.03 ? art.base : art.mood;
  const Picture = PICTURES[look];
  return (
    <span className={`lv lv-${look}`} data-glow={look === "lamplight" ? (prefs.glow ?? "full") : undefined} style={vars as CSSProperties}>
      <Picture mine={mine} />
    </span>
  );
}

const Side = ({ children }: { children?: ReactNode }) => (
  <span className="lv-side">
    <span className="lv-brand">
      <i />
      <i />
      <i />
      <i />
    </span>
    <i className="lv-nav on" />
    <i className="lv-nav" />
    <i className="lv-nav" />
    <i className="lv-nav" />
    <i className="lv-nav" />
    {children}
  </span>
);
const Art = ({ game, className }: { game: ArtGame; className?: string }) => <GameArt game={game} variant="hero" className={className} />;
const Cover = ({ game }: { game: ArtGame }) => <GameArt game={game} variant="card" />;

function Classic({ mine: { hero, onTheGo, week, goal } }: { mine: Mine }) {
  const others = onTheGo.slice(hero ? 1 : 0, hero ? 5 : 4);
  const slots = Math.max(1, Math.min(goal.goal, 16));
  return (
    <>
      <Side />
      <span className="lv-main">
        <span className="lv-c-head">
          <span className="lv-h">Dashboard</span>
          <span className="lv-c-key">Pick for tonight</span>
        </span>
        <span className="lv-c-row">
          <span className="lv-c-hero">
            {hero ? <Art game={hero.game} className="lv-c-blur" /> : null}
            {hero ? <Art game={hero.game} className="lv-c-art" /> : null}
            {hero ? (
              <span className="lv-c-body">
                <span className="lv-c-kick">{hero.ago}</span>
                <span className="lv-title">{hero.title}</span>
                <span className="lv-sub">{hero.played} played</span>
                <span className="lv-c-key">Log time</span>
              </span>
            ) : (
              <span className="lv-c-body">
                <span className="lv-title">Nothing on the go</span>
              </span>
            )}
          </span>
          <span className="lv-c-week">
            <span className="lv-cap">This week</span>
            <span className="lv-big">{week}</span>
            <span className="lv-rule" />
            <span className="lv-cap">{goal.year} goal</span>
            <span className="lv-c-goal">
              <b>{goal.done}</b> of {goal.goal}
            </span>
            <span className="lv-c-bar">
              {Array.from({ length: slots }, (_, i) => (
                <i key={i} className={i < Math.round((goal.done / Math.max(1, goal.goal)) * slots) ? "done" : undefined} />
              ))}
            </span>
          </span>
        </span>
        {others.length ? (
          <span className="lv-c-more">
            <span className="lv-c-morehead">Also playing</span>
            <span className="lv-covers">
              {others.map((c) => (
                <span key={c.game.id} className="lv-cell">
                  <Cover game={c.game} />
                  <span className="lv-name">{c.title}</span>
                </span>
              ))}
            </span>
          </span>
        ) : null}
      </span>
    </>
  );
}

function Midnight({ mine: { hero, onTheGo, week, goal, days } }: { mine: Mine }) {
  return (
    <>
      <Side />
      <span className="lv-main">
        <span className="lv-h">Dashboard</span>
        <span className="lv-m-row">
          <span className="lv-m-card">
            {hero ? (
              <>
                <Art game={hero.game} className="lv-m-art" />
                <span className="lv-m-body">
                  <span className="lv-m-kick">{hero.platform ?? hero.ago}</span>
                  <span className="lv-title">{hero.title}</span>
                  <span className="lv-m-nums">
                    <span className="lv-cap">Played</span>
                    <span className="lv-num">{hero.played}</span>
                  </span>
                  <span className="lv-m-acts">
                    <span className="lv-m-pill">Log time</span>
                    <span className="lv-m-pin" />
                  </span>
                </span>
              </>
            ) : (
              <span className="lv-m-body">
                <span className="lv-title">Nothing on the go</span>
              </span>
            )}
          </span>
          <span className="lv-m-week">
            <span className="lv-cap">This week</span>
            <span className="lv-big">{week}</span>
            <span className="lv-m-stars">
              {days.map((level, i) => (
                <i key={i} data-l={level} />
              ))}
            </span>
            <span className="lv-m-goal">
              <b>{goal.done}</b> of {goal.goal} games in {goal.year}
            </span>
            <span className="lv-m-line" style={{ "--at": `${Math.min(100, (goal.done / Math.max(1, goal.goal)) * 100)}%` } as CSSProperties} />
          </span>
        </span>
        {onTheGo.length ? (
          <span className="lv-covers lv-m-cells">
            {onTheGo.map((c, i) => (
              <span key={c.game.id} className={`lv-cell${hero && i === 0 ? " on" : ""}`}>
                <Cover game={c.game} />
                <span className="lv-name">{c.title}</span>
              </span>
            ))}
          </span>
        ) : null}
      </span>
    </>
  );
}

function Lamplight({ mine: { hero, onTheGo, ideas, weekMin, goal } }: { mine: Mine }) {
  const say = verdict({ weekMin, done: goal.done, goal: goal.goal, year: goal.year, near: null });
  return (
    <>
      {hero ? <Art game={hero.game} className="lv-l-art" /> : null}
      <Side />
      <span className="lv-main">
        <span className="lv-l-top">
          <span className="lv-h">Dashboard</span>
          {onTheGo.length ? (
            <span className="lv-l-tonight">
              <span>Tonight</span>
              {onTheGo.slice(0, 4).map((c, i) => (
                <span key={c.game.id} className={hero && i === 0 ? "on" : undefined}>
                  <Cover game={c.game} />
                </span>
              ))}
            </span>
          ) : null}
        </span>
        <span className="lv-l-feature">
          <span className="lv-title">{hero ? hero.title : "Nothing on the go"}</span>
          {hero ? <span className="lv-sub">{`${hero.ago}. ${hero.played} played.`}</span> : null}
          {hero ? (
            <span className="lv-l-acts">
              <span className="lv-l-pill">Log time</span>
              <span className="lv-l-ghost">Open game</span>
            </span>
          ) : null}
        </span>
        <span className="lv-l-say">{say.before}{say.after}</span>
        {ideas.length ? (
          <span className="lv-covers lv-l-ideas">
            {ideas.map((c) => (
              <span key={c.game.id} className="lv-cell">
                <Cover game={c.game} />
                <span className="lv-name">{c.title}</span>
              </span>
            ))}
          </span>
        ) : null}
      </span>
    </>
  );
}

/** A cartridge in its cover's plastic colour. */
function Cart({ shot, on }: { shot: Mine["onTheGo"][number]; on: boolean }) {
  const tint = useTint(shot.game);
  return (
    <span className={`lv-h-cart${on ? " on" : ""}`} style={tintVar(tint)}>
      <i />
      <Cover game={shot.game} />
      <span className="lv-name">{shot.time}</span>
    </span>
  );
}

function Handheld({ mine: { hero, onTheGo, week } }: { mine: Mine }) {
  return (
    <>
      <Side />
      <span className="lv-main">
        <span className="lv-h-head">
          <span className="lv-h">You&apos;ve played {week} this week.</span>
          <span className="lv-h-key">Log time</span>
        </span>
        <span className="lv-h-screen">
          {hero ? (
            <>
              <Art game={hero.game} className="lv-h-art" />
              <span className="lv-h-body">
                <span className="lv-title">{hero.title}</span>
                <span className="lv-sub">{[hero.platform, hero.ago].filter(Boolean).join(". ")}</span>
                <span className="lv-h-read">
                  <span className="lv-cap">Played</span>
                  <span className="lv-num">{hero.played}</span>
                </span>
              </span>
            </>
          ) : (
            <span className="lv-h-body">
              <span className="lv-title">Nothing on the go</span>
            </span>
          )}
        </span>
        {onTheGo.length ? (
          <span className="lv-covers lv-h-carts">
            {onTheGo.map((c, i) => (
              <Cart key={c.game.id} shot={c} on={!!hero && i === 0} />
            ))}
          </span>
        ) : null}
        <span className="lv-h-bar">
          <span className="lv-h-shoulder">L</span>
          <span className="on">Last 7 days</span>
          <span>Goals</span>
          <span>12 weeks</span>
          <span className="lv-h-shoulder">R</span>
        </span>
      </span>
    </>
  );
}

const PICTURES: Record<Style, (p: { mine: Mine }) => ReactNode> = { classic: Classic, midnight: Midnight, lamplight: Lamplight, handheld: Handheld };

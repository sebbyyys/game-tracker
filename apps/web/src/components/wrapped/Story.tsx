import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { Pause, Play, X } from "lucide-react";
import { formatDuration, formatNumber } from "@gt/core";
import type { Wrapped } from "@gt/core";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { Icon } from "../ui.tsx";
import { titleHue } from "../../lib/art.ts";
import { hueVars, type Section } from "../../lib/nav.ts";
import { coverSrc, sampleMood, type Mood } from "./mood.ts";
import "../../styles/wrapped-story.css";

const MONTH_LONG = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }));
const dayLong = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const plural = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;
const whole = (n: number) => formatNumber(Math.round(n));
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const AUTO_MS = 7000;
const AUTO_KEY = "gt-wrapped-auto";

const GameOfCtx = createContext<(id: number, title: string) => ArtGame>((id, title) => ({ id, title }));
const useGameOf = () => useContext(GameOfCtx);
function Cover({ id, title, className, style }: { id: number; title: string; className?: string; style?: CSSProperties }) {
  return <GameArt game={useGameOf()(id, title)} className={className} style={style} />;
}

interface FeatureGame { id: number; title: string }
interface Card {
  key: string;
  hue: Section["hue"];
  label: string;
  /** The game whose cover sets this card's colour mood. */
  game: FeatureGame | null;
  body: ReactNode;
}

/** A number that counts up from 0 after `delay`, ease-out. Reduced motion shows the final value at once. */
function Count({ to, format = whole, delay = 380, ms = 900 }: { to: number; format?: (n: number) => string; delay?: number; ms?: number }) {
  const [v, setV] = useState(() => (reduced() ? to : 0));
  useEffect(() => {
    if (reduced()) { setV(to); return; }
    let raf = 0;
    const timer = window.setTimeout(() => {
      const t0 = performance.now();
      const tick = (t: number) => {
        const p = Math.min(1, (t - t0) / ms);
        setV(to * (1 - (1 - p) ** 3));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, delay);
    return () => { clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [to, delay, ms]);
  return <>{format(v)}</>;
}

/** A hero number: gradient-filled, with a huge outlined ghost copy behind it. */
function Num({ to, caption, format = whole, small }: { to: number; caption: ReactNode; format?: (n: number) => string; small?: boolean }) {
  return (
    <div className={`ws-big ws-b${small ? " s" : ""}`}>
      <div className="ws-nw" data-t={format(to)}><b className="ws-num"><Count to={to} format={format} /></b></div>
      <span className="ws-cap">{caption}</span>
    </div>
  );
}

/** A headline whose lines unmask upward, one after the other. */
function Head({ lines, className = "" }: { lines: string[]; className?: string }) {
  return (
    <h2 className={`ws-h ${className}`}>
      {lines.map((t, i) => <span key={i} className="ws-line" style={{ "--i": i } as CSSProperties}><span>{t}</span></span>)}
    </h2>
  );
}

const rankOf = (a: { score: number | null; playedMin: number | null }, b: { score: number | null; playedMin: number | null }) =>
  (b.score ?? -1) - (a.score ?? -1) || (b.playedMin ?? -1) - (a.playedMin ?? -1);

/** A year of day cells, Monday-first columns. The longest streak lights up cell by cell, then pulses once. */
function YearStrip({ w }: { w: Wrapped }) {
  const s = w.sessions;
  const jan1 = Date.UTC(w.year, 0, 1);
  const lead = (new Date(jan1).getUTCDay() + 6) % 7;
  const total = (Date.UTC(w.year + 1, 0, 1) - jan1) / 864e5;
  const st = s.longestStreak;
  const step = st ? Math.max(40, Math.min(160, 1400 / st.days)) : 0;
  const cells = [];
  for (let d = 0; d < total; d++) {
    const iso = new Date(jan1 + d * 864e5).toISOString().slice(0, 10);
    const tracked = s.firstDay !== null && s.lastDay !== null && iso >= s.firstDay && iso <= s.lastDay;
    const inStreak = st !== null && iso >= st.from && iso <= st.to;
    const k = inStreak && st ? Math.round((Date.parse(iso) - Date.parse(st.from)) / 864e5) : 0;
    cells.push(<i key={d} className={`${tracked ? "t" : ""}${inStreak ? " s" : ""}${s.biggestDay?.date === iso ? " big" : ""}`} style={inStreak ? ({ "--k": k } as CSSProperties) : undefined} />);
  }
  return (
    <div className="ws-strip" style={{ "--lead": lead, "--step": `${step}ms`, "--n": st?.days ?? 0 } as CSSProperties} role="img" aria-label={st ? `Your ${w.year} as a strip of days. Your longest streak, ${plural(st.days, "day", "days")}, is lit.` : `Your ${w.year} as a strip of days.`}>
      {cells}
    </div>
  );
}

/** The cards for a year. A card with nothing to say is left out. */
function buildCards(w: Wrapped): Card[] {
  const cards: Card[] = [];
  const s = w.sessions;
  const minutes = w.completedPlayedMin > 0 ? w.completedPlayedMin : s.minutes;
  const hours = Math.round(minutes / 60);
  const fav = w.favourite ?? [...w.completions].sort(rankOf)[0] ?? null;
  const favGame: FeatureGame | null = fav ? { id: fav.gameId, title: fav.title } : null;

  cards.push({
    key: "intro",
    hue: "play",
    label: `Your ${w.year} in games`,
    game: favGame,
    body: (
      <>
        <p className="ws-k ws-a">Your year in games</p>
        <h2 className="ws-year" aria-label={`Your ${w.year} in games`}>
          <span aria-hidden="true">{w.year}</span>
        </h2>
        <div className="ws-row">
          {hours > 0 ? <Num small to={hours} caption={hours === 1 ? "hour played" : "hours played"} /> : null}
          <Num small to={w.uniqueGames} caption={w.uniqueGames === 1 ? "game played" : "games played"} />
        </div>
      </>
    ),
  });

  const timed = w.completions.filter((c) => c.playedMin);
  const top = [...timed].sort((a, b) => b.playedMin! - a.playedMin! || a.title.localeCompare(b.title)).slice(0, 5).map((c) => ({ gameId: c.gameId, title: c.title, minutes: c.playedMin! }));
  const topList = top.length > 0 ? top : s.topGames;
  if (topList.length > 0) {
    cards.push({
      key: "top",
      hue: "goal",
      label: "Top games by hours",
      game: { id: topList[0]!.gameId, title: topList[0]!.title },
      body: <TopCard year={w.year} list={topList} />,
    });
  }

  const useMinutes = w.byMonth.some((m) => m.minutes > 0);
  if (useMinutes || w.byMonth.some((m) => m.completions > 0)) {
    const vals = w.byMonth.map((m) => (useMinutes ? Math.round((m.minutes / 60) * 10) / 10 : m.completions));
    const max = Math.max(...vals, 1);
    // The peak is the tallest bar shown, so the label always sits on the glowing one.
    const best = useMinutes ? vals.indexOf(max) : w.busiestMonth;
    const monthFav = best !== null ? w.completions.filter((c) => Number(c.completedOn.slice(5, 7)) - 1 === best).sort(rankOf)[0] : null;
    cards.push({
      key: "months",
      hue: "done",
      label: "Month by month",
      game: monthFav ? { id: monthFav.gameId, title: monthFav.title } : favGame,
      body: (
        <>
          <p className="ws-k ws-a">{useMinutes ? "Hours by month" : "Games finished by month"}</p>
          {best !== null ? <Head lines={[MONTH_LONG[best]!]} className="ws-word" /> : null}
          {best !== null ? <p className="ws-aside ws-a" style={{ "--i": 2 } as CSSProperties}>{useMinutes ? `Your most logged month of ${w.year}.` : `Your busiest month of ${w.year}.`}</p> : null}
          <ol className="ws-months" aria-label={`${useMinutes ? "Hours logged" : "Games finished"} per month in ${w.year}`}>
            {vals.map((v, i) => (
              <li key={i} className={i === best ? "peak" : ""} style={{ "--i": i, "--v": v / max } as CSSProperties}>
                <span className="ws-mv" aria-hidden="true">{v > 0 && i === best ? `${v} ${useMinutes ? "hours" : v === 1 ? "game" : "games"}` : v > 0 && v === max ? v : ""}</span>
                <span className="ws-bar" title={`${MONTH_LONG[i]}: ${v}${useMinutes ? " hours" : v === 1 ? " game" : " games"}`} />
                <span className="ws-ml">{MONTH_LONG[i]!.slice(0, 3)}</span>
                <span className="sr-only">{v} {useMinutes ? "hours" : v === 1 ? "game" : "games"}</span>
              </li>
            ))}
          </ol>
        </>
      ),
    });
  }

  if (w.completedCount > 0) {
    cards.push({
      key: "finished",
      hue: "done",
      label: "Games finished",
      game: favGame,
      body: (
        <div className="ws-split">
          <div className="ws-split-l">
            <p className="ws-k ws-a">You finished</p>
            <Num to={w.completedCount} caption={w.completedCount === 1 ? "game" : "games"} />
          </div>
          {w.favourite ? (
            <div className="ws-best ws-c">
              <Cover id={w.favourite.gameId} title={w.favourite.title} className="ws-best-art" />
              <p className="ws-k">Best scored</p>
              <p className="ws-best-t">{w.favourite.title}</p>
              {w.favourite.score !== null ? <p className="ws-best-s">{w.favourite.score}<small> out of 10</small></p> : null}
            </div>
          ) : null}
        </div>
      ),
    });
  }

  const r = w.runs;
  if (r.replays > 0 || r.dropped > 0 || r.shelved > 0 || r.longest) {
    const rows: [string, number][] = [["Replays", r.replays], ["Dropped", r.dropped], ["Shelved", r.shelved]];
    const mx = Math.max(...rows.map(([, n]) => n), 1);
    cards.push({
      key: "runs",
      hue: "play",
      label: "Runs",
      game: r.longest ? { id: r.longest.gameId, title: r.longest.title } : favGame,
      body: (
        <>
          <p className="ws-k ws-a">Your runs</p>
          <Head lines={["Round two,", "and the ones", "you set aside"]} />
          <ul className="ws-runs">
            {rows.map(([name, n], i) => (
              <li key={name} style={{ "--i": i, "--v": n / mx } as CSSProperties}>
                <span className="ws-rl">{name}</span>
                <span className="ws-rt"><i /></span>
                <b className="ws-rn">{n}</b>
              </li>
            ))}
          </ul>
          {r.longest ? <p className="ws-aside ws-c">Longest run: <b>{r.longest.title}</b>, {plural(r.longest.days, "day", "days")} from start to finish.</p> : null}
        </>
      ),
    });
  }

  if (w.achievements.unlocked > 0) {
    const a = w.achievements;
    cards.push({
      key: "ach",
      hue: "goal",
      label: "Achievements",
      game: a.rarest ? { id: a.rarest.gameId, title: a.rarest.title } : favGame,
      body: (
        <div className="ws-split">
          <div className="ws-split-l">
            <p className="ws-k ws-a">You unlocked</p>
            <Num to={a.unlocked} caption={a.unlocked === 1 ? "achievement" : "achievements"} />
          </div>
          {a.rarest ? (
            <div className="ws-foil ws-c" tabIndex={0} role="group" aria-label={`Rarest unlock: ${a.rarest.name}, in ${a.rarest.title}. Only ${a.rarest.rarityPct}% of players have it.`}>
              <span className="ws-foil-k">Your rarest</span>
              <b className="ws-foil-n">{a.rarest.name}</b>
              <span className="ws-foil-g">{a.rarest.title}</span>
              <span className="ws-foil-p">{a.rarest.rarityPct}%<small>of players have it</small></span>
            </div>
          ) : null}
        </div>
      ),
    });
  }

  if (s.count > 0) {
    cards.push({
      key: "days",
      hue: "play",
      label: "Busiest day, week and streak",
      game: s.topGames[0] ? { id: s.topGames[0].gameId, title: s.topGames[0].title } : favGame,
      body: (
        <>
          <p className="ws-k ws-a">Logged sessions</p>
          {s.longestStreak ? (
            <Num to={s.longestStreak.days} caption={`${s.longestStreak.days === 1 ? "day" : "days"} in a row, your longest streak`} />
          ) : (
            <Num to={s.daysPlayed} caption={s.daysPlayed === 1 ? "day played" : "days played"} />
          )}
          <YearStrip w={w} />
          <dl className="ws-facts ws-c">
            {s.biggestDay ? <div><dt>Busiest day</dt><dd>{formatDuration(s.biggestDay.minutes)}<small>{dayLong(s.biggestDay.date)}</small></dd></div> : null}
            {w.busiestWeek ? <div><dt>Busiest week</dt><dd>{formatDuration(w.busiestWeek.minutes)}<small>from {dayLong(w.busiestWeek.from)}</small></dd></div> : null}
            {s.longestStreak ? <div><dt>Longest streak</dt><dd>{plural(s.longestStreak.days, "day", "days")}<small>{dayLong(s.longestStreak.from)}{s.longestStreak.days > 1 ? ` to ${dayLong(s.longestStreak.to)}` : ""}</small></dd></div> : null}
          </dl>
        </>
      ),
    });
  }

  if (w.backlog.added > 0 || w.backlog.finishedFromBacklog > 0) {
    cards.push({
      key: "backlog",
      hue: "backlog",
      label: "Backlog",
      game: favGame,
      body: (
        <>
          <p className="ws-k ws-a">The backlog</p>
          <div className="ws-row">
            <Num small to={w.backlog.added} caption={`${w.backlog.added === 1 ? "game" : "games"} added`} />
            <Num small to={w.backlog.finishedFromBacklog} caption={`${w.backlog.finishedFromBacklog === 1 ? "game" : "games"} cleared from it`} />
          </div>
        </>
      ),
    });
  }

  const tiles: [string, string, string?][] = [
    [whole(w.completedCount), "games finished", "lg"],
    [hours > 0 ? `${whole(hours)}h` : "-", "played"],
    [w.avgScore !== null ? w.avgScore.toFixed(1) : "-", "average score"],
    [whole(w.achievements.unlocked), "achievements"],
    [s.longestStreak ? String(s.longestStreak.days) : "-", "day streak"],
    [whole(w.backlog.added), "added to backlog", "w"],
  ];
  cards.push({
    key: "outro",
    hue: "done",
    label: "Summary",
    game: favGame,
    body: (
      <>
        <p className="ws-k ws-a">{w.year} in games</p>
        <ul className="ws-bento">
          {tiles.map(([n, l, c], i) => <li key={l} className={c ?? ""} style={{ "--i": i } as CSSProperties}><b>{n}</b><span>{l}</span></li>)}
          {w.favourite ? <li className="fav w" style={{ "--i": tiles.length } as CSSProperties}><span>Favourite</span><b>{w.favourite.title}</b></li> : null}
        </ul>
      </>
    ),
  });
  return cards;
}

/** Top games: covers fanned in 3D (the first in front), ranks as huge outlined numerals. */
function TopCard({ year, list }: { year: number; list: { gameId: number; title: string; minutes: number }[] }) {
  return (
    <>
      <p className="ws-k ws-a">Most hours in {year}</p>
      <div className="ws-top">
        <div className="ws-fan ws-b" aria-hidden="true">
          {[...list].reverse().map((g, ri) => {
            const o = list.length - 1 - ri;
            return (
              <div key={g.gameId} className="ws-fan-c" style={{ "--o": o, "--n": list.length } as CSSProperties}>
                <Cover id={g.gameId} title={g.title} style={{ width: "100%" }} />
              </div>
            );
          })}
        </div>
        <ol className="ws-rank ws-c" aria-label="Top games by hours">
          {list.map((g, i) => (
            <li key={g.gameId} style={{ "--i": i } as CSSProperties}>
              <span className="ws-rank-n">{i + 1}</span>
              <span className="ws-rank-t">{g.title}</span>
              <span className="ws-rank-s">{formatDuration(g.minutes)}</span>
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}


/** One card's backdrop: the cover blurred and drifting, a mesh of the mood colours, grain and a scrim. */
function Backdrop({ src, out }: { src: string | null; out?: boolean }) {
  return (
    <div className={`ws-bg${out ? " out" : ""}`} aria-hidden="true">
      {src ? <img className="ws-bg-img" src={src} alt="" decoding="async" /> : null}
      <i className="ws-mesh" />
      <i className="ws-grain" />
      <i className="ws-scrim" />
    </div>
  );
}

/** Full-screen story: one card at a time. Keys, left/right halves, swipe; Esc or the close button leaves. */
export function Story({ w, gameOf, onClose }: { w: Wrapped; gameOf: (id: number, title: string) => ArtGame; onClose: () => void }) {
  const cards = useMemo(() => buildCards(w), [w]);
  const [i, setI] = useState(0);
  const [prev, setPrev] = useState<number | null>(null);
  const [auto, setAuto] = useState(() => !reduced() && typeof localStorage !== "undefined" && localStorage.getItem(AUTO_KEY) === "1");
  const [paused, setPaused] = useState(false);
  const [moods, setMoods] = useState<Record<number, Mood>>({});
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const touch = useRef<number | null>(null);
  const hold = useRef<{ timer: number; held: boolean } | null>(null);
  const suppress = useRef(false);
  const last = cards.length - 1;

  const to = useCallback((t: number) => {
    const swap = () => { setPrev(i); setI(t); };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (t === i) return;
    if (doc.startViewTransition && !reduced()) doc.startViewTransition(() => flushSync(swap));
    else swap();
  }, [i]);
  const step = useCallback((d: number) => to(Math.min(last, Math.max(0, i + d))), [to, i, last]);

  useEffect(() => {
    if (prev === null) return;
    const t = window.setTimeout(() => setPrev(null), 900);
    return () => clearTimeout(t);
  }, [prev]);

  useEffect(() => {
    let alive = true;
    for (const c of cards) {
      if (!c.game || moods[c.game.id]) continue;
      const g = gameOf(c.game.id, c.game.title);
      void sampleMood(g).then((m) => { if (alive && m) setMoods((o) => (o[g.id] ? o : { ...o, [g.id]: m })); });
    }
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, gameOf]);

  useEffect(() => {
    root.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prevOverflow; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") { e.preventDefault(); step(1); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); step(-1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, onClose]);

  const toggleAuto = () => {
    setAuto((a) => {
      try { localStorage.setItem(AUTO_KEY, a ? "0" : "1"); } catch { /* storage unavailable */ }
      return !a;
    });
  };

  const card = cards[i]!;
  const prevCard = prev !== null ? cards[prev] : undefined;
  const feat = card.game ? gameOf(card.game.id, card.game.title) : null;
  const mood = card.game ? moods[card.game.id] : undefined;
  const fallback = `var(--h-${titleHue(card.game?.title ?? card.label)})`;
  const running = auto && !reduced() && i < last;
  const rootStyle = {
    ...hueVars(card.hue),
    "--mood": mood?.mood ?? fallback,
    "--mood-deep": mood?.deep ?? `color-mix(in srgb, ${fallback} 30%, #000)`,
  } as CSSProperties;

  const onMove = (e: React.PointerEvent) => {
    const el = root.current;
    if (!el || e.pointerType !== "mouse" || reduced()) return;
    el.dataset.ptr = "1";
    el.style.setProperty("--px", (e.clientX / window.innerWidth).toFixed(3));
    el.style.setProperty("--py", (e.clientY / window.innerHeight).toFixed(3));
  };
  const down = () => {
    if (!running) return;
    hold.current = { timer: window.setTimeout(() => { if (hold.current) { hold.current.held = true; setPaused(true); } }, 220), held: false };
  };
  const up = () => {
    const h = hold.current;
    hold.current = null;
    if (!h) return;
    clearTimeout(h.timer);
    if (h.held) { suppress.current = true; setPaused(false); }
  };
  const tap = (d: number) => {
    if (suppress.current) { suppress.current = false; return; }
    step(d);
  };

  return createPortal(
    <GameOfCtx.Provider value={gameOf}>
      <div
        ref={root}
        className="ws"
        data-theme="dark"
        role="dialog"
        aria-modal="true"
        aria-label={`Your ${w.year} in games`}
        tabIndex={-1}
        style={rootStyle}
        onPointerMove={onMove}
        onPointerLeave={() => { if (root.current) delete root.current.dataset.ptr; }}
        onTouchStart={(e) => { touch.current = e.touches[0]?.clientX ?? null; }}
        onTouchEnd={(e) => {
          const x0 = touch.current;
          touch.current = null;
          const x1 = e.changedTouches[0]?.clientX;
          if (x0 !== null && x1 !== undefined && Math.abs(x1 - x0) > 50) step(x1 < x0 ? 1 : -1);
        }}
      >
        {prevCard && prev !== null ? <Backdrop key={`o${prev}`} out src={prevCard.game ? coverSrc(gameOf(prevCard.game.id, prevCard.game.title)) : null} /> : null}
        <Backdrop key={`b${i}`} src={feat ? coverSrc(feat) : null} />
        <div className="ws-top-bar">
          <ol className="ws-dots" aria-label={`Card ${i + 1} of ${cards.length}`}>
            {cards.map((c, n) => (
              <li key={c.key}>
                <button type="button" className={n === i ? "on" : n < i ? "seen" : ""} aria-label={`Go to ${c.label}`} aria-current={n === i ? "step" : undefined} onClick={() => to(n)}>
                  {n === i && running ? (
                    <i key={i} className="run" style={{ animationDuration: `${AUTO_MS}ms`, animationPlayState: paused ? "paused" : "running" }} onAnimationEnd={() => step(1)} />
                  ) : <i />}
                </button>
              </li>
            ))}
          </ol>
          <button type="button" className="btn ws-btn" aria-pressed={auto} aria-label={auto ? "Pause auto-play" : "Auto-play"} title={auto ? "Pause auto-play" : "Auto-play"} onClick={toggleAuto}>
            <Icon icon={auto ? Pause : Play} />
          </button>
          <button type="button" className="btn ws-btn ws-close" aria-label="See all as one page" onClick={onClose}>
            <Icon icon={X} />
            <span>See all as one page</span>
          </button>
        </div>
        <div
          ref={stage}
          className="ws-stage"
          onPointerEnter={(e) => { if (running && e.pointerType === "mouse") setPaused(true); }}
          onPointerLeave={(e) => { if (e.pointerType === "mouse") setPaused(false); }}
        >
          <button type="button" className="ws-hit l" aria-label="Previous card" tabIndex={-1} disabled={i === 0} onPointerDown={down} onPointerUp={up} onPointerCancel={up} onClick={() => tap(-1)} />
          <button type="button" className="ws-hit r" aria-label="Next card" tabIndex={-1} disabled={i === last} onPointerDown={down} onPointerUp={up} onPointerCancel={up} onClick={() => tap(1)} />
          <section key={card.key} className="ws-card" aria-live="polite" aria-label={card.label} data-card={card.key}>
            {card.body}
          </section>
        </div>
        <p className="ws-hint">Arrow keys or tap the sides. {running ? "Hold to pause. " : ""}Esc to close.</p>
      </div>
    </GameOfCtx.Provider>,
    document.body,
  );
}

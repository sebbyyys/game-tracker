import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { formatDuration, formatNumber } from "@gt/core";
import type { Wrapped } from "@gt/core";
import { MonthBars, type MonthBar } from "../charts/index.ts";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { CountUp, Icon } from "../ui.tsx";
import { hueVars, type Section } from "../../lib/nav.ts";
import "../../styles/wrapped-story.css";

const MONTH_LONG = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2000, i, 1)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }));
const dayLong = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const plural = (n: number, one: string, many: string) => `${formatNumber(n)} ${n === 1 ? one : many}`;
const whole = (n: number) => formatNumber(Math.round(n));

interface Card {
  key: string;
  hue: Section["hue"];
  label: string;
  body: ReactNode;
}

function Num({ to, caption, format }: { to: number; caption: ReactNode; format?: (n: number) => string }) {
  return (
    <div className="ws-big">
      <b className="wr-num"><CountUp to={to} format={format} ms={900} /></b>
      <span className="wr-cap">{caption}</span>
    </div>
  );
}

/** The cards for a year. A card with nothing to say is left out. */
function buildCards(w: Wrapped, gameOf: (id: number, title: string) => ArtGame): Card[] {
  const cards: Card[] = [];
  const s = w.sessions;
  const minutes = w.completedPlayedMin > 0 ? w.completedPlayedMin : s.minutes;
  const hours = Math.round(minutes / 60);
  cards.push({
    key: "intro",
    hue: "play",
    label: `Your ${w.year} in games`,
    body: (
      <>
        <h2 className="ws-year" aria-label={`Your ${w.year} in games`}>
          <span aria-hidden="true">{String(w.year).slice(0, 2)}</span>
          <span aria-hidden="true" className="b">{String(w.year).slice(2)}</span>
        </h2>
        <div className="ws-row">
          {hours > 0 ? <Num to={hours} caption={hours === 1 ? "hour played" : "hours played"} /> : null}
          <Num to={w.uniqueGames} caption={w.uniqueGames === 1 ? "game played" : "games played"} />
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
      body: (
        <>
          <p className="ws-k">Most hours in {w.year}</p>
          <ol className="ws-top">
            {topList.map((g, i) => (
              <li key={g.gameId}>
                <GameArt game={gameOf(g.gameId, g.title)} style={{ width: "100%" }} />
                <span className="ws-top-n">{i + 1}</span>
                <span className="ws-top-t">{g.title}</span>
                <span className="ws-top-s">{formatDuration(g.minutes)}</span>
              </li>
            ))}
          </ol>
        </>
      ),
    });
  }

  const useMinutes = w.byMonth.some((m) => m.minutes > 0);
  if (useMinutes || w.byMonth.some((m) => m.completions > 0)) {
    const best = w.busiestMonth;
    const bars: MonthBar[] = w.byMonth.map((m, i) => ({
      label: MONTH_LONG[i]!.slice(0, 3),
      fullLabel: `${MONTH_LONG[i]} ${w.year}`,
      value: useMinutes ? Math.round((m.minutes / 60) * 10) / 10 : m.completions,
      current: i === best,
      tip: <><b>{MONTH_LONG[i]}</b><br />{useMinutes ? `${m.minutes ? formatDuration(m.minutes) : "No time"} logged` : `${plural(m.completions, "game", "games")} finished`}</>,
    }));
    cards.push({
      key: "months",
      hue: "done",
      label: "Month by month",
      body: (
        <>
          <p className="ws-k">{useMinutes ? "Hours by month" : "Games finished by month"}</p>
          {best !== null ? <b className="wr-word">{MONTH_LONG[best]}</b> : null}
          {best !== null ? <p className="wr-aside">Your busiest month of {w.year}.</p> : null}
          <div className="ws-chart"><MonthBars bars={bars} ariaLabel={`${useMinutes ? "Hours logged" : "Games finished"} per month in ${w.year}`} /></div>
        </>
      ),
    });
  }

  if (w.completedCount > 0) {
    const fav = w.favourite;
    cards.push({
      key: "finished",
      hue: "done",
      label: "Games finished",
      body: (
        <>
          <Num to={w.completedCount} caption={w.completedCount === 1 ? "game finished" : "games finished"} />
          {fav ? (
            <div className="ws-fav">
              <GameArt game={gameOf(fav.gameId, fav.title)} style={{ width: "min(260px, 100%)" }} />
              <div>
                <p className="ws-k">Best scored</p>
                <p className="ws-fav-t">{fav.title}</p>
                {fav.score !== null ? <p className="ws-fav-s">{fav.score}<small> out of 10</small></p> : null}
              </div>
            </div>
          ) : null}
        </>
      ),
    });
  }

  const r = w.runs;
  if (r.replays > 0 || r.dropped > 0 || r.shelved > 0 || r.longest) {
    cards.push({
      key: "runs",
      hue: "play",
      label: "Runs",
      body: (
        <>
          <p className="ws-k">Runs</p>
          <dl className="ws-facts">
            <div><dt>Replays</dt><dd>{r.replays}</dd></div>
            <div><dt>Dropped</dt><dd>{r.dropped}</dd></div>
            <div><dt>Shelved</dt><dd>{r.shelved}</dd></div>
          </dl>
          {r.longest ? <p className="wr-aside">Longest run: <b>{r.longest.title}</b>, {plural(r.longest.days, "day", "days")} from start to finish.</p> : null}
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
      body: (
        <>
          <Num to={a.unlocked} caption={a.unlocked === 1 ? "achievement unlocked" : "achievements unlocked"} />
          {a.rarest ? (
            <div>
              <b className="wr-word">{a.rarest.name}</b>
              <p className="wr-aside">Your rarest, in {a.rarest.title}. Only {a.rarest.rarityPct}% of players have it.</p>
            </div>
          ) : null}
        </>
      ),
    });
  }

  if (s.count > 0) {
    cards.push({
      key: "days",
      hue: "play",
      label: "Busiest day, week and streak",
      body: (
        <>
          <p className="ws-k">Logged sessions</p>
          <dl className="ws-facts">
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
      body: (
        <div className="ws-row">
          <Num to={w.backlog.added} caption={`${w.backlog.added === 1 ? "game" : "games"} added to your backlog`} />
          <Num to={w.backlog.finishedFromBacklog} caption={`${w.backlog.finishedFromBacklog === 1 ? "game" : "games"} cleared from it`} />
        </div>
      ),
    });
  }

  const tiles: [string, string][] = [
    [whole(w.completedCount), "finished"],
    [hours > 0 ? `${whole(hours)}h` : "-", "played"],
    [w.avgScore !== null ? w.avgScore.toFixed(1) : "-", "average score"],
    [whole(w.achievements.unlocked), "achievements"],
    [s.longestStreak ? String(s.longestStreak.days) : "-", "day streak"],
    [whole(w.backlog.added), "added to backlog"],
  ];
  cards.push({
    key: "outro",
    hue: "done",
    label: "Summary",
    body: (
      <>
        <p className="ws-k">{w.year} in games</p>
        <ul className="ws-grid">
          {tiles.map(([n, l]) => <li key={l}><b>{n}</b><span>{l}</span></li>)}
        </ul>
        {w.favourite ? <p className="wr-aside">Favourite: <b>{w.favourite.title}</b></p> : null}
      </>
    ),
  });
  return cards;
}

/** Full-screen story: one card at a time. Keys, left/right halves, swipe; Esc or the close button leaves. */
export function Story({ w, gameOf, onClose }: { w: Wrapped; gameOf: (id: number, title: string) => ArtGame; onClose: () => void }) {
  const cards = useMemo(() => buildCards(w, gameOf), [w, gameOf]);
  const [i, setI] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const touch = useRef<number | null>(null);
  const last = cards.length - 1;
  const go = useCallback((d: number) => setI((n) => Math.min(last, Math.max(0, n + d))), [last]);

  useEffect(() => {
    root.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") { e.preventDefault(); go(1); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); go(-1); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [go, onClose]);

  const card = cards[i]!;
  return createPortal(
    <div
      ref={root}
      className="ws"
      role="dialog"
      aria-modal="true"
      aria-label={`Your ${w.year} in games`}
      tabIndex={-1}
      style={hueVars(card.hue) as CSSProperties}
      onTouchStart={(e) => { touch.current = e.touches[0]?.clientX ?? null; }}
      onTouchEnd={(e) => {
        const x0 = touch.current;
        touch.current = null;
        const x1 = e.changedTouches[0]?.clientX;
        if (x0 !== null && x1 !== undefined && Math.abs(x1 - x0) > 50) go(x1 < x0 ? 1 : -1);
      }}
    >
      <div className="ws-top-bar">
        <ol className="ws-dots" aria-label={`Card ${i + 1} of ${cards.length}`}>
          {cards.map((c, n) => (
            <li key={c.key}>
              <button type="button" className={n === i ? "on" : n < i ? "seen" : ""} aria-label={`Go to ${c.label}`} aria-current={n === i ? "step" : undefined} onClick={() => setI(n)} />
            </li>
          ))}
        </ol>
        <button type="button" className="btn ws-close" aria-label="See all as one page" onClick={onClose}>
          <Icon icon={X} />
          <span>See all as one page</span>
        </button>
      </div>
      <div className="ws-stage">
        <button type="button" className="ws-hit l" aria-label="Previous card" tabIndex={-1} disabled={i === 0} onClick={() => go(-1)} />
        <button type="button" className="ws-hit r" aria-label="Next card" tabIndex={-1} disabled={i === last} onClick={() => go(1)} />
        <section key={card.key} className="ws-card" aria-live="polite" aria-label={card.label} data-card={card.key}>
          {card.body}
        </section>
      </div>
      <p className="ws-hint">Arrow keys or tap the sides. Esc to close.</p>
    </div>,
    document.body,
  );
}

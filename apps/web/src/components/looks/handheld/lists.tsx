import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { daysBetween, formatDuration, pluralize, yearOf } from "@gt/core";
import { shortDate } from "../../../lib/dates.ts";
import { dashboardClear } from "../../../lib/forecast.ts";
import { useUpcoming } from "../../../lib/notifications.ts";
import { useGameIndex, useStats } from "../../../lib/queries.ts";
import { releaseWhere } from "../../../lib/releases.ts";
import { toast } from "../../../lib/undo.ts";
import { useGameDrawer } from "../../../router.tsx";
import { StartPlayingDialog } from "../../actions/StartPlayingDialog.tsx";
import type { DialogGame } from "../../actions/shared.tsx";
import { niceDate } from "../../drawer/shared.tsx";
import { weightedIndex } from "../../pick/case-logic.ts";
import { ErrorState, Icon, Skel } from "../../ui.tsx";
import { Cart } from "./Cart.tsx";
import { Roll } from "./Roll.tsx";
import { useFlick } from "./useFlick.ts";
import { PickIcon } from "../../icons/OwnIcon.tsx";

/* Up next, Just finished, All told and Coming soon. */

export function UpNext() {
  const stats = useStats();
  const index = useGameIndex();
  const drawer = useGameDrawer();
  const [starting, setStarting] = useState<DialogGame | null>(null);
  const { lit, busy, flick } = useFlick();
  const rows = (stats.data?.upNext ?? []).slice(0, 4).map((u) => ({
    u,
    art: index.data?.find((g) => g.id === u.gameId) ?? { id: u.gameId, title: u.title },
  }));
  // The same weighted draw as "Open a case": odds follow each game's pick score.
  const pick = () => {
    const winner = weightedIndex(rows.map((r) => Math.max(1, r.u.score)));
    flick(rows.map((r) => r.u.gameId), winner, () => toast(`Tonight: ${rows[winner]!.u.title}.`));
  };
  return (
    <section className="hh-sec" aria-labelledby="hh-up-h" aria-busy={!stats.data}>
      <div className="hh-head">
        <h2 id="hh-up-h">Up next</h2>
        <span className="hh-grow" />
        {rows.length > 1 ? <button type="button" className="btn sm" disabled={busy} onClick={pick}><Icon icon={PickIcon} small /> Pick for me</button> : null}
      </div>
      {!stats.data ? <Skel h={240} r={12} /> : rows.length ? (
        <ul className="hh-rows">
          {rows.map(({ u, art }) => (
            <li key={u.gameId} data-lit={lit === u.gameId || undefined} data-game-id={u.gameId}>
              <Cart game={art} />
              <div className="hh-row-text">
                <button type="button" title={u.title} onClick={() => drawer.open(u.gameId)}>{u.title}</button>
                <p>{[u.hltbMainMin != null ? formatDuration(u.hltbMainMin) : "No length yet", u.reason.charAt(0).toLowerCase() + u.reason.slice(1)].filter(Boolean).join(", ")}</p>
              </div>
              <button type="button" className="btn sm" aria-label={`Start ${u.title}`} onClick={() => setStarting({ id: u.gameId, title: u.title, platform: u.platform })}>Start</button>
            </li>
          ))}
        </ul>
      ) : <p className="hh-line">Nothing waiting. <Link to="/backlog">Add a game to the backlog.</Link></p>}
      {starting ? <StartPlayingDialog game={starting} onClose={() => setStarting(null)} /> : null}
    </section>
  );
}

export function Recent() {
  const stats = useStats();
  const index = useGameIndex();
  const drawer = useGameDrawer();
  const rows = (stats.data?.recentCompletions ?? []).slice(0, 4);
  const all = stats.data?.tiles.completedAllTime.value ?? 0;
  const today = stats.data?.today ?? "";
  return (
    <section className="hh-sec" aria-labelledby="hh-rec-h" aria-busy={!stats.data}>
      <div className="hh-head">
        <h2 id="hh-rec-h">Just finished</h2>
        <span className="hh-grow" />
        {all ? <Link to="/completed" className="btn sm">All {all}</Link> : null}
      </div>
      {!stats.data ? <Skel h={240} r={12} /> : rows.length ? (
        <ul className="hh-rows">
          {rows.map((r) => (
            <li key={r.completionId} data-game-id={r.gameId}>
              <Cart game={index.data?.find((g) => g.id === r.gameId) ?? { id: r.gameId, title: r.title }} />
              <div className="hh-row-text">
                <button type="button" title={r.title} onClick={() => drawer.open(r.gameId)}>{r.title}</button>
                <p>{[r.completedOn ? shortDate(r.completedOn, today) : "No date", r.playedMin ? formatDuration(r.playedMin) : null].filter(Boolean).join(", ")}</p>
              </div>
              {r.score != null ? <span className="hh-sticker" data-score={r.score >= 10 ? "ten" : r.score >= 9 ? "nine" : undefined}><span className="vh">Score </span>{r.score}</span> : null}
            </li>
          ))}
        </ul>
      ) : <p className="hh-line">Nothing finished yet. Your first one lands here.</p>}
    </section>
  );
}

export function Totals() {
  const stats = useStats();
  if (stats.isError) return <ErrorState error={stats.error} retry={() => void stats.refetch()} />;
  const d = stats.data;
  if (!d) return <section className="hh-sec" aria-busy="true"><div className="hh-head"><h2>All told</h2></div><Skel h={200} r={16} /></section>;
  const { tiles: t, quickFacts, pace } = d;
  const clear = dashboardClear(d).label;
  const ach = quickFacts.achievements;
  const waiting = t.ownedBacklog;
  const weekHours = pace ? Math.round(pace.minPerWeek / 60) : 0;
  return (
    <section className="hh-sec" aria-labelledby="hh-told-h">
      <div className="hh-head"><h2 id="hh-told-h">All told</h2></div>
      <dl className="hh-screen hh-told">
        <div>
          <dt><Link to="/calendar">played in finished and current games</Link></dt>
          <dd><Roll value={`${Math.round(t.hoursLogged.value / 60)}h`} /></dd>
        </div>
        <div>
          <dt><Link to="/completed">{t.avgScore.rated ? `average score from ${pluralize(t.avgScore.rated, "rated finish", "rated finishes")}` : "no scores yet"}</Link></dt>
          <dd>{t.avgScore.value != null && t.avgScore.rated ? <Roll value={t.avgScore.value.toFixed(1)} /> : <>—</>}</dd>
        </div>
        <div>
          <dt><Link to="/achievements">achievements unlocked</Link></dt>
          <dd><Roll value={`${ach.unlocked}/${ach.total}`} /></dd>
        </div>
        <div>
          <dt><Link to="/backlog">waiting on the shelf{clear && weekHours ? `, ${clear.startsWith("about") ? clear : `until ${clear}`} at ${weekHours}h a week` : ""}</Link></dt>
          <dd><Roll value={`${Math.round(waiting.mainMin / 60)}h`} /></dd>
        </div>
      </dl>
    </section>
  );
}

/** `line`: just the soonest one, on a single line. */
export function Soon({ today, line }: { today: string; line?: boolean }) {
  const q = useUpcoming();
  const index = useGameIndex();
  const drawer = useGameDrawer();
  const items = (q.data ?? []).slice(0, 4);
  if (!items.length) return null;
  const first = items[0]!;
  if (line) {
    const days = first.releaseDate ? daysBetween(today, first.releaseDate) : null;
    return (
      <section className="hh-soonline" aria-labelledby="hh-soon-h">
        <h2 id="hh-soon-h">Coming soon</h2>
        <p>
          <button type="button" data-game-id={first.gameId} onClick={() => drawer.open(first.gameId)}>{first.title}</button>
          <span>{first.releaseDate ? niceDate(first.releaseDate) : first.releaseYear ?? "Date not announced"}{days !== null && days >= 0 ? (days === 0 ? ", today" : `, in ${pluralize(days, "day")}`) : ""}</span>
        </p>
        <Link to="/calendar" search={{ show: "releases" }} className="btn sm">All releases</Link>
      </section>
    );
  }
  return (
    <section className="hh-sec" aria-labelledby="hh-soon-h">
      <div className="hh-head">
        <h2 id="hh-soon-h">Coming soon</h2>
        <span className="hh-grow" />
        <Link to="/calendar" search={{ show: "releases" }} className="btn sm">All releases</Link>
      </div>
      <ul className="hh-rows">
        {items.map((r) => {
          const days = r.releaseDate ? daysBetween(today, r.releaseDate) : null;
          return (
            <li key={r.gameId} data-game-id={r.gameId}>
              <Cart game={index.data?.find((g) => g.id === r.gameId) ?? { id: r.gameId, title: r.title }} />
              <div className="hh-row-text">
                <button type="button" title={r.title} onClick={() => drawer.open(r.gameId)}>{r.title}</button>
                <p>{r.releaseDate ? niceDate(r.releaseDate) : r.releaseYear === yearOf(today) ? "This year, exact date unknown" : r.releaseYear ?? "Date not announced"}, {releaseWhere(r).toLowerCase()}</p>
              </div>
              {days !== null && days >= 0 ? (
                <p className="hh-days">{days === 0 ? <b>Today</b> : <><b>{days}</b> {days === 1 ? "day" : "days"}</>}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

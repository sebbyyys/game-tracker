import { ChevronDown, ChevronRight, Minus, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { estimateClear, monthFits, pluralize, shortHours, stepHours, upNextOrder } from "@gt/core";
import { GameArt, Icon } from "../ui.tsx";
import { useStats } from "../../lib/queries.ts";
import { clearPhrase, sentence } from "../../lib/forecast.ts";
import type { ViewGame } from "../../lib/types.ts";
import type { Row } from "./cells.tsx";
import { useShowProgress } from "../playing/parts.tsx";
import { StartIcon } from "../icons/OwnIcon.tsx";
import "../../styles/up-next.css";
import "../../styles/forecast.css";

const KEY = "gt.backlog.forecast";
/** Closed unless you opened it before: the list below is what the page is for. */
const readOpen = () => {
  try {
    return localStorage.getItem(KEY) === "open";
  } catch {
    return false;
  }
};
const dayMonth = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/**
 * When you'd clear the backlog at your recent pace, and what still fits this month. It always covers the owned backlog
 * (the same games as the dashboard's Time to clear), whatever the table below is filtered to.
 */
export function Forecast({ rows, onStart, onOpen }: { rows: Row[]; onStart: (g: ViewGame) => void; onOpen: (g: ViewGame) => void }) {
  const progress = useShowProgress();
  const query = useStats();
  const stats = query.data;
  const [open, setOpen] = useState(readOpen);
  /** Hours a week tried with the stepper, in minutes; null follows your pace. Not saved. */
  const [tried, setTried] = useState<number | null>(null);
  const owned = useMemo(() => rows.filter((r) => r.row.owned && !r.game.ongoing), [rows]);
  const ordered = useMemo(() => upNextOrder(owned, (r) => r.row.whatNext), [owned]);
  const pace = stats?.pace;
  if (owned.length === 0 || query.isError || (stats && !pace)) return null;
  // Holds the card's place while the figures load, so the list below doesn't jump under the pointer.
  if (!stats || !pace) return <div className={`pn fc fc-wait${open ? " open" : ""}`} aria-hidden="true" />;

  const perWeek = tried ?? pace.minPerWeek;
  const backlogMin = stats.tiles.ownedBacklog.mainMin;
  const playingMin = stats.tiles.nowPlaying.hoursLeftMin;
  const clear = estimateClear(backlogMin, playingMin, perWeek, stats.today);
  const month = monthFits(ordered, (r) => r.game.hltbMainMin, playingMin, perWeek, stats.today);
  const noLength = owned.filter((r) => !r.game.hltbMainMin).length;
  const playingNoLength = stats.nowPlaying.filter((r) => !r.onHold && !r.targetMin).length;
  const sized = owned.length - noLength;

  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(KEY, open ? "closed" : "open");
    } catch {
      /* private mode: the choice just lasts for this visit */
    }
  };

  const rate = `${shortHours(perWeek)} a week`;
  const basis =
    tried !== null
      ? `At ${rate}, a what-if.`
      : pace.source === "recent"
        ? `At ${rate}, your average over the last ${pace.weeks} full weeks.`
        : `At ${rate}, your setting under Goals and pace, because less than two weeks of play is logged.`;
  const why = !(backlogMin > 0)
    ? "None of your owned backlog games has a length yet, so there's no date."
    : clear
      ? `${playingMin > 0 ? `${progress ? `${shortHours(playingMin)} left on what you're playing` : "What you're playing"} comes first, then ` : ""}${shortHours(backlogMin)} of main story in ${pluralize(sized, "owned game")}. ${basis}`
      : `${shortHours(backlogMin)} of main story is waiting. ${tried === null ? `No play is logged in the last ${pace.weeks} weeks. ` : ""}Log some play, or try a number of hours below, to get a date.`;

  const end = dayMonth(month.monthEnd);
  const shortest = month.shortest;
  return (
    <section className="pn fc" aria-label="Backlog forecast">
      <div className="fc-head">
        <h2>
          <button type="button" className="fc-toggle" aria-expanded={open} onClick={toggle}>
            <Icon icon={open ? ChevronDown : ChevronRight} />
            Forecast
          </button>
        </h2>
        {open ? null : <span className="fc-sum">{clear ? `You'd clear your backlog ${clearPhrase(clear)}.` : "No clear date yet."}</span>}
      </div>
      {open ? (
        <div className="fc-body">
          <div className="fc-col">
            <h3>When you'd clear it</h3>
            <p className="fc-big" aria-live="polite">
              {clear ? sentence(clear.label) : "No date yet"}
            </p>
            <p className="fc-text">{why}</p>
            {noLength > 0 && backlogMin > 0 ? <p className="fc-note">{noLength === 1 ? "1 game has no length and isn't counted." : `${noLength} games have no length and aren't counted.`}</p> : null}
            {playingNoLength > 0 ? <p className="fc-note">{playingNoLength === 1 ? "1 game you're playing has no length, so it adds no time." : `${playingNoLength} games you're playing have no length, so they add no time.`}</p> : null}
            <div className="fc-step" role="group" aria-label="Try another pace">
              <span className="fc-step-l">Hours a week</span>
              <button type="button" className="ibtn2 bordered" aria-label="Fewer hours a week" disabled={perWeek <= 0} onClick={() => setTried(stepHours(perWeek, -1))}>
                <Icon icon={Minus} />
              </button>
              <output aria-live="polite">{shortHours(perWeek)}</output>
              <button type="button" className="ibtn2 bordered" aria-label="More hours a week" disabled={perWeek >= 168 * 60} onClick={() => setTried(stepHours(perWeek, 1))}>
                <Icon icon={Plus} />
              </button>
              {tried !== null ? (
                <button type="button" className="btn ghost sm" onClick={() => setTried(null)}>
                  Reset
                </button>
              ) : null}
            </div>
          </div>
          <div className="fc-col">
            <h3>What fits this month</h3>
            <p className="fc-text">
              {!(perWeek > 0)
                ? "There's no play time to plan with at 0h a week."
                : sized === 0
                  ? "No owned backlog game has a length yet."
                  : month.fits.length
                    ? `About ${shortHours(month.spareMin)} free before ${end}${playingMin > 0 ? ", after what you're playing" : ""}. Any one of these fits.`
                    : month.spareMin === 0 && playingMin > 0
                      ? `What you're playing ${progress ? `has ${shortHours(playingMin)} left, more` : "would take more"} than the ${shortHours(month.availableMin)} you'd likely play before ${end}.`
                      : `Nothing fits in the ${shortHours(month.spareMin)} free before ${end}.`}
              {shortest && perWeek > 0 ? (
                <>
                  {" "}
                  The shortest in your backlog is{" "}
                  <button type="button" className="fc-link" onClick={() => onOpen(shortest.game)}>
                    {shortest.game.title}
                  </button>
                  , at {shortHours(shortest.game.hltbMainMin!)}.
                </>
              ) : null}
            </p>
            {month.fits.length ? (
              <ul className="fc-fits" aria-label="Games that fit this month">
                {month.fits.map((r) => (
                  <li key={r.game.id} className="upn-item">
                    <GameArt game={r.game} w={44} />
                    <div className="upn-body">
                      <button type="button" className="upn-t" title={r.game.title} onClick={() => onOpen(r.game)}>
                        {r.game.title}
                      </button>
                      <span className="upn-why">{shortHours(r.game.hltbMainMin!)} main</span>
                    </div>
                    <button type="button" className="ibtn2 upn-play" aria-label={`Start playing ${r.game.title}`} title="Start playing" onClick={() => onStart(r.game)}>
                      <Icon icon={StartIcon} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

import { formatDuration, pluralize, showsProgress } from "@gt/core";
import type { PlayingRow } from "@gt/core";
import { useSettings } from "../../lib/queries.ts";
import type { Playthrough, ViewGame } from "../../lib/types.ts";
import { BigDuration } from "../ui.tsx";
import { useTween } from "./motion.tsx";

export interface PlayingItem {
  game: ViewGame;
  playthrough: Playthrough;
  row: PlayingRow;
}

/** After this many days without time logged, the row gets a quiet orange note. */
export const QUIET_AFTER_DAYS = 30;

/** Pace in words, e.g. "3h 20m a week". */
export const paceText = (r: PlayingRow) => (r.paceMinPerWeek == null ? "—" : `${formatDuration(Math.round(r.paceMinPerWeek))} a week`);

/** Why there's no estimated finish. */
export function noEstimateReason(r: PlayingRow): string {
  if (r.targetMin == null) return "no target time";
  if (r.daysActive == null) return "no start date";
  if (r.daysActive <= 0) return "started today";
  return r.playedMin > 0 ? "nothing logged since the start" : "nothing logged yet";
}

/**
 * The "not played for a while" note, or null. Counts from the most recent of the last played date (sessions or Steam,
 * see `withSteamPlayed`) and the start date; with neither known there is no note.
 */
export function quietNote(r: PlayingRow, ongoing = false): string | null {
  if (r.onHold || ongoing) return null;
  const known = [r.daysSincePlayed, r.daysActive].filter((d): d is number => d != null);
  if (!known.length) return null;
  const days = Math.min(...known);
  return days < QUIET_AFTER_DAYS ? null : `Not played in ${pluralize(days, "day")}`;
}

/** Ongoing games (Overwatch and the like) have no end: no target, time left, progress or estimated finish. */
export const isOngoing = (i: PlayingItem) => i.game.ongoing;

/**
 * "Progress towards game length" (Settings): % done, time left, progress bars and estimated finishes. The one place
 * the web app decides it. Off until settings have loaded, so nothing flashes up and then goes.
 */
export function useShowProgress(): boolean {
  return showsProgress(useSettings().data);
}

/** The big "time left" number: rolls to the new value when a session is added. */
export function TimeLeft({ minutes }: { minutes: number | null }) {
  const v = useTween(minutes);
  return <b>{v == null ? "—" : <BigDuration minutes={Math.round(v)} />}</b>;
}

export function Pct({ pct }: { pct: number }) {
  const v = useTween(pct);
  return <b>{Math.round(v ?? pct)}%</b>;
}

/** Progress track: the fill scales from the left (transform only) and a glowing head rides its end. */
export function Bar({ title, frac, pct, enter = false, head = true, plain = false }: { title: string; frac: number; pct: number; enter?: boolean; head?: boolean; plain?: boolean }) {
  const p = Math.max(0.012, Math.min(1, frac));
  return (
    <div className={`pbar${enter ? " enter" : ""}`} {...(plain ? { "aria-hidden": true } : { role: "progressbar", "aria-label": `Progress on ${title}`, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct })}>
      <span className="pbar-clip">
        <i className="pbar-fill" style={{ ["--p" as string]: p }} />
      </span>
      {head ? <b className="pbar-head" style={{ ["--p" as string]: p }} /> : null}
    </div>
  );
}

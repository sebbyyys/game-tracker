import type { Achievement, Game, Settings } from "../../lib/types.ts";
import { sortTargets } from "../achievements/targets.ts";
import { oneFacts } from "../achievements/achOne.ts";

/** Pure helpers for "Where you left off" (LeftOff.tsx). */

/** The last day the game was played, and for how long when it was logged. `lastPlayedOn` may be newer (Steam's date). */
export function lastSession(sessions: readonly { playedOn: string; minutes: number }[], lastPlayedOn: string | null): { on: string; minutes: number | null } | null {
  const logged = sessions.reduce<string | null>((m, s) => (!m || s.playedOn > m ? s.playedOn : m), null);
  if (lastPlayedOn && (!logged || lastPlayedOn > logged)) return { on: lastPlayedOn, minutes: null };
  if (!logged) return null;
  const minutes = sessions.filter((s) => s.playedOn === logged).reduce((sum, s) => sum + s.minutes, 0);
  return { on: logged, minutes: minutes > 0 ? minutes : null };
}

export type NextAchievement =
  | { kind: "next"; a: Achievement; going: boolean }
  /** The game has no achievements here. */
  | { kind: "none" }
  /** All unlocked. */
  | { kind: "done" }
  /** Only hidden ones are left, which are never suggested. */
  | { kind: "hidden"; left: number };

/** Your first locked target, else the locked one most players have. A hidden one is never suggested. */
export function nextAchievement(list: readonly Achievement[]): NextAchievement {
  if (!list.length) return { kind: "none" };
  const going = sortTargets(list).find((a) => a.status !== "Unlocked");
  if (going) return { kind: "next", a: going, going: true };
  const locked = list.filter((a) => a.status !== "Unlocked");
  if (!locked.length) return { kind: "done" };
  const open = locked.filter((a) => !a.hidden);
  if (!open.length) return { kind: "hidden", left: locked.length };
  return { kind: "next", a: oneFacts(open).easiestLeft ?? open[0]!, going: false };
}

/** True when Steam keeps this game's time up to date, so there is nothing to type. */
export function steamSynced(
  o: { source: "steam" | "logged"; game: Pick<Game, "steamAppId" | "steamPlaytimeSyncedAt">; mode: Settings["steam"]["playtimeSync"] | undefined; configured: boolean },
): boolean {
  if (!o.configured || o.mode === "off" || o.game.steamAppId == null) return false;
  return o.source === "steam" || o.game.steamPlaytimeSyncedAt != null;
}

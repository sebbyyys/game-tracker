/** Genres across your library. A game counts once under each genre the store lists for it, and under your own. */
import type { Game, TrackerData } from "../types.ts";
import { isWishlist } from "./backlog.ts";

/** Store labels (lower case) that are not really genres; used only when a game has nothing else. */
export const WEAK_GENRES: ReadonlySet<string> = new Set(["indie", "free to play", "early access", "massively multiplayer", "pinball", "utilities", "design & illustration", "animation & modeling", "audio production", "video production", "web publishing", "game development", "photo editing", "software training", "education", "accounting", "movie", "documentary", "episodic", "short", "360 video"]);

export interface GenreSpreadRow {
  name: string;
  owned: number;
  started: number;
  finished: number;
}

export interface GenreSpread {
  /** Most owned first, then by name. */
  rows: GenreSpreadRow[];
  /** Library games with at least one genre, and with none at all. */
  known: number;
  unknown: number;
}

/** The names one game counts under, by lower-case key. */
function namesOf(game: Pick<Game, "genre" | "genres">): [string, string][] {
  const names = new Map<string, string>();
  for (const raw of [...(game.genres ?? []), game.genre]) {
    const name = raw?.trim();
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  const all = [...names];
  const real = all.filter(([key]) => !WEAK_GENRES.has(key));
  return real.length ? real : all;
}

/**
 * Owned, started and finished games per genre. The library is backlog, now playing and completed: wishlist games are
 * left out (deleted ones never reach here). Started: any run (session time sits on a run) or completion. Finished: at
 * least one completion. Spellings that differ only in case are one genre, shown as first seen.
 */
export function genreSpread(data: Pick<TrackerData, "games" | "playthroughs" | "completions">): GenreSpread {
  const finished = new Set(data.completions.map((c) => c.gameId));
  const started = new Set([...finished, ...data.playthroughs.map((p) => p.gameId)]);
  const rows = new Map<string, GenreSpreadRow>();
  let known = 0;
  let unknown = 0;
  for (const game of data.games) {
    if (isWishlist(game)) continue;
    const names = namesOf(game);
    if (names.length) known++;
    else unknown++;
    for (const [key, name] of names) {
      const row = rows.get(key) ?? { name, owned: 0, started: 0, finished: 0 };
      rows.set(key, row);
      row.owned++;
      if (started.has(game.id)) row.started++;
      if (finished.has(game.id)) row.finished++;
    }
  }
  return { rows: [...rows.values()].sort((a, b) => b.owned - a.owned || a.name.localeCompare(b.name)), known, unknown };
}

/** A genre with fewer games than this says too little about how often you finish it. */
export const SENTENCE_MIN_OWNED = 5;

/**
 * "You finish Adventure games most often: 6 of 14. Strategy games wait the most: 1 of 12 finished."
 * Null while nothing is finished. The second half needs a genre with a lower share than the first.
 */
export function genreSentence({ rows }: Pick<GenreSpread, "rows">): string | null {
  const share = (r: GenreSpreadRow) => r.finished / r.owned;
  // "Card & Board Game" reads as "Card & Board games".
  const games = (r: GenreSpreadRow) => `${r.name.replace(/\s+games?$/i, "")} games`;
  // `rows` comes most owned first, so a tie goes to the bigger genre.
  const enough = rows.filter((r) => r.owned >= SENTENCE_MIN_OWNED);
  const best = enough.reduce<GenreSpreadRow | undefined>((a, r) => (!a || share(r) > share(a) ? r : a), undefined);
  if (!best?.finished) return null;
  const worst = enough.reduce((a, r) => (share(r) < share(a) ? r : a), best);
  const first = `You finish ${games(best)} most often: ${best.finished} of ${best.owned}.`;
  return share(worst) < share(best) ? `${first} ${games(worst)} wait the most: ${worst.finished} of ${worst.owned} finished.` : first;
}

import { isFirstRun, playingRow, type Settings, type TrackerData } from "@gt/core";

/** Descending ISO-date compare with nulls last (same order as the dashboard's Now Playing list). */
const dateDescNullsLast = (a: string | null, b: string | null) =>
  a === null ? (b === null ? 0 : 1) : b === null ? -1 : b.localeCompare(a);

/** The Now Playing rows: the active run of every game in progress, most recently played first. */
export function playingRows(data: TrackerData, settings: Settings, today: string) {
  const gameById = new Map(data.games.map((g) => [g.id, g]));
  return data.playthroughs
    .flatMap((playthrough) => {
      const game = gameById.get(playthrough.gameId);
      return playthrough.active && game?.status === "playing"
        ? [{ game, playthrough, row: playingRow(playthrough, game, settings, today, isFirstRun(playthrough, data.playthroughs, data.completions), data.sessions?.filter((s) => s.playthroughId === playthrough.id)) }]
        : [];
    })
    .sort(
      (a, b) =>
        dateDescNullsLast(a.row.lastPlayedOn, b.row.lastPlayedOn) ||
        dateDescNullsLast(a.row.startedOn, b.row.startedOn) ||
        a.row.playthroughId - b.row.playthroughId,
    );
}

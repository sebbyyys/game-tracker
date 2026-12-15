import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { invalidateData, optimisticAddSession, optimisticUpdateGame, SKIP } from "./optimistic.ts";
import { sessionsFrom } from "./prefetch.ts";
import { keys } from "./queries.ts";
import type { BacklogView, Dashboard, PlayingView } from "./types.ts";

const playing = (): PlayingView =>
  ({
    today: "2026-12-12",
    rows: [
      {
        game: { id: 1, title: "Hades" },
        playthrough: { id: 10, gameId: 1, playedMin: 60, lastPlayedOn: "2026-12-01" },
        row: { playthroughId: 10, gameId: 1, title: "Hades", onHold: false, targetMin: 600, playedMin: 60, progress: 0.1, hoursLeftMin: 540, lastPlayedOn: "2026-12-01", daysSincePlayed: 11, stale: false },
      },
    ],
  }) as never;

describe("invalidateData", () => {
  it("refetches everything unless told a part is untouched", async () => {
    const qc = new QueryClient();
    const all = [keys.backlog, keys.playing, keys.counts, keys.settings, keys.stats(), keys.game(1), keys.games(), keys.gameIndex];
    for (const k of all) qc.setQueryData(k, 1);
    await invalidateData(qc, SKIP.session);
    const stale = (k: readonly unknown[]) => qc.getQueryState(k)!.isInvalidated;
    expect(stale(keys.playing)).toBe(true);
    expect(stale(keys.stats())).toBe(true);
    expect(stale(keys.game(1))).toBe(true);
    for (const k of [keys.backlog, keys.counts, keys.settings, keys.games(), keys.gameIndex]) expect(stale(k)).toBe(false);
    await invalidateData(qc);
    for (const k of all) expect(stale(k)).toBe(true);
  });

  it("a lifecycle change still refreshes the counts, the game index and every view", async () => {
    const qc = new QueryClient();
    const touched = [keys.backlog, keys.playing, keys.completed, keys.counts, keys.gameIndex, keys.stats()];
    for (const k of [...touched, keys.settings]) qc.setQueryData(k, 1);
    await invalidateData(qc, SKIP.lifecycle);
    for (const k of touched) expect(qc.getQueryState(k)!.isInvalidated).toBe(true);
    expect(qc.getQueryState(keys.settings)!.isInvalidated).toBe(false);
  });
});

describe("optimistic updates", () => {
  it("add time ignores other cached stats responses that have no now-playing list", async () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.playing, playing());
    qc.setQueryData(["data", "stats", "charts", "2026"], { cells: [] });
    await expect(optimisticAddSession(10, 30)(qc)).resolves.toBeTypeOf("function");
    expect(qc.getQueryData(["data", "stats", "charts", "2026"])).toEqual({ cells: [] });
  });

  it("add time leaves a game on hold out of the dashboard's time-left total", async () => {
    const qc = new QueryClient();
    const pv = playing();
    const held = { ...pv.rows[0]!, playthrough: { ...pv.rows[0]!.playthrough, id: 11, onHold: true }, row: { ...pv.rows[0]!.row, playthroughId: 11, onHold: true, hoursLeftMin: 1000 } };
    qc.setQueryData(keys.playing, { ...pv, rows: [...pv.rows, held] });
    qc.setQueryData(keys.stats(), {
      today: "2026-12-12",
      nowPlaying: [pv.rows[0]!.row, held.row],
      tiles: { hoursLogged: { value: 1000, avgPerFinishedMin: null }, nowPlaying: { value: 2, hoursLeftMin: 540 } },
    } as never);
    await optimisticAddSession(10, 30)(qc);
    expect((qc.getQueryData(keys.stats()) as Dashboard).tiles.nowPlaying.hoursLeftMin).toBe(510);
  });

  it("add time updates the playing view and the dashboard, and rolls back", async () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.playing, playing());
    qc.setQueryData(keys.stats(), {
      today: "2026-12-12",
      nowPlaying: [playing().rows[0]!.row],
      tiles: { hoursLogged: { value: 1000, avgPerFinishedMin: null }, nowPlaying: { value: 1, hoursLeftMin: 540 } },
    } as never);
    const rollback = await optimisticAddSession(10, 30)(qc);
    const v = qc.getQueryData<PlayingView>(keys.playing)!.rows[0]!;
    expect(v.row).toMatchObject({ playedMin: 90, progress: 0.15, hoursLeftMin: 510, lastPlayedOn: "2026-12-12", daysSincePlayed: 0 });
    expect(v.playthrough.playedMin).toBe(90);
    const s = qc.getQueryData<Dashboard>(keys.stats())!;
    expect(s.tiles.hoursLogged.value).toBe(1030);
    expect(s.tiles.nowPlaying.hoursLeftMin).toBe(510);
    rollback();
    expect(qc.getQueryData<PlayingView>(keys.playing)!.rows[0]!.row.playedMin).toBe(60);
    expect(qc.getQueryData<Dashboard>(keys.stats())!.tiles.hoursLogged.value).toBe(1000);
  });

  it("a priority edit shows in the backlog row at once, and rolls back", async () => {
    const qc = new QueryClient();
    const view = {
      today: "2026-12-12",
      rows: [
        { game: { id: 1, priority: null, owned: true }, row: { gameId: 1, owned: true, wishlist: false } },
        { game: { id: 2, priority: "Low", owned: false }, row: { gameId: 2, owned: false, wishlist: true } },
      ],
    } as never as BacklogView;
    qc.setQueryData(keys.backlog, view);
    const rollback = await optimisticUpdateGame(1, { priority: "High" })(qc);
    const rows = qc.getQueryData<BacklogView>(keys.backlog)!.rows;
    expect(rows[0]!.game.priority).toBe("High");
    expect(rows[1]).toBe(view.rows[1]); // untouched rows keep their identity, so memoized rows don't re-render
    const r2 = await optimisticUpdateGame(2, { owned: true })(qc);
    expect(qc.getQueryData<BacklogView>(keys.backlog)!.rows[1]!.row).toMatchObject({ owned: true, wishlist: false });
    r2();
    rollback();
    expect(qc.getQueryData<BacklogView>(keys.backlog)).toEqual(view);
  });
});

describe("sessionsFrom", () => {
  it("is the Monday 11 weeks before this week's Monday", () => {
    expect(sessionsFrom("2026-12-12")).toBe("2026-09-21"); // 2026-12-12 is a Saturday; its Monday is 12-07
  });
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { planSeedImport } from "@gt/core/server";
import { applyImportPlan } from "../src/import/write.ts";
import { testApp } from "./app-helpers.ts";

const seed = JSON.parse(readFileSync(fileURLToPath(new URL("../../../fixtures/seed-data.json", import.meta.url)), "utf8"));

// Loose JSON access for assertions.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;
const body = async (r: Response): Promise<J> => r.json();

describe("games API", () => {
  it("walks a game through backlog → playing → completed and the views/stats follow", async () => {
    const t = await testApp();
    try {
      const created = await t.api("/api/games", {
        method: "POST",
        json: { title: "Hollow Knight", platform: "PC", owned: true, priority: "High", hltbMain: 1500 },
      });
      expect(created.status).toBe(201);
      const c = await body(created);
      expect(c.activityId).toBeTypeOf("number");
      expect(c.result).toMatchObject({ title: "Hollow Knight", status: "backlog", hltbMainMin: 1500, origin: "backlog" });
      const id = c.result.id as number;

      const detail = await body(await t.api(`/api/games/${id}`));
      expect(detail).toMatchObject({ game: { id, title: "Hollow Knight" }, playthroughs: [], completions: [], achievements: [] });

      const patched = await t.api(`/api/games/${id}`, {
        method: "PATCH",
        json: { hltbMain: "23h 50m", hltbExtraMin: "40h", hltb100: 3600, genre: "Metroidvania" },
      });
      expect(patched.status).toBe(200);
      expect((await body(patched)).result).toMatchObject({
        hltbMainMin: 1430,
        hltbExtraMin: 2400,
        hltb100Min: 3600,
        genre: "Metroidvania",
      });

      const list = await body(await t.api("/api/games?status=backlog&q=hollow"));
      expect(list.map((g: J) => g.id)).toEqual([id]);
      expect(await body(await t.api("/api/games?status=playing"))).toEqual([]);

      const started = await t.api(`/api/games/${id}/start`, {
        method: "POST",
        json: { target: "Main", startedOn: "2026-12-01", clockStart: "1h" },
      });
      expect(started.status).toBe(200);
      const s = (await body(started)).result;
      expect(s.game.status).toBe("playing");
      expect(s.playthrough).toMatchObject({ active: true, target: "Main", clockStartMin: 60, playedMin: 60 });
      const ptId = s.playthrough.id as number;

      const again = await t.api(`/api/games/${id}/start`, { method: "POST", json: { target: "Main" } });
      expect(again.status).toBe(409);
      expect((await body(again)).error.code).toBe("conflict");

      const sess = await t.api(`/api/playthroughs/${ptId}/sessions`, { method: "POST", json: { duration: "1h 30m", note: "Crossroads" } });
      expect(sess.status).toBe(200);
      const sr = (await body(sess)).result;
      expect(sr.session).toMatchObject({ minutes: 90, playedOn: "2026-12-12", note: "Crossroads" });
      expect(sr.playthrough).toMatchObject({ playedMin: 150, lastPlayedOn: "2026-12-12" });

      // `minutes` alias, then delete that session again.
      const alias = (await body(await t.api(`/api/playthroughs/${ptId}/sessions`, { method: "POST", json: { minutes: 30 } }))).result;
      expect(alias.playthrough.playedMin).toBe(180);
      const del = await body(await t.api(`/api/sessions/${alias.session.id}`, { method: "DELETE" }));
      expect(del.result.playedMin).toBe(150);

      const ptPatch = await t.api(`/api/playthroughs/${ptId}`, { method: "PATCH", json: { currentArea: "Greenpath" } });
      expect((await body(ptPatch)).result.currentArea).toBe("Greenpath");

      const playing = await body(await t.api("/api/views/playing"));
      expect(playing.today).toBe("2026-12-12");
      expect(playing.rows).toHaveLength(1);
      expect(playing.rows[0].game.id).toBe(id);
      expect(playing.rows[0].playthrough.id).toBe(ptId);
      expect(playing.rows[0].row).toMatchObject({
        targetMin: 1430,
        playedMin: 90, // this run: 150 on the clock minus the 60 it started with
        totalMin: 150,
        hoursLeftMin: 1340,
        currentArea: "Greenpath",
        daysActive: 11,
        daysSincePlayed: 0,
      });
      expect(playing.rows[0].row.progress).toBeCloseTo(90 / 1430);

      const done = await t.api(`/api/games/${id}/complete`, { method: "POST", json: { score: 9, recommend: "Yes" } });
      expect(done.status).toBe(200);
      const d = (await body(done)).result;
      expect(d.game.status).toBe("completed");
      expect(d.completion).toMatchObject({ completedOn: "2026-12-12", playedMin: 90, score: 9, playthroughId: ptId });
      expect(d.playthrough.active).toBe(false);

      const completed = await body(await t.api("/api/views/completed"));
      expect(completed.rows).toHaveLength(1);
      expect(completed.rows[0].completion.id).toBe(d.completion.id);
      expect(completed.rows[0].row).toMatchObject({ stars: 5, ratingLabel: "Great", score: 9, daysAgo: 0, playedMin: 90 });
      expect((await body(await t.api("/api/views/playing"))).rows).toEqual([]);

      const comps = await body(await t.api("/api/completions"));
      expect(comps).toHaveLength(1);
      expect(comps[0].gameId).toBe(id);
      const cp = await t.api(`/api/completions/${d.completion.id}`, { method: "PATCH", json: { played: "3h", notes: "Loved it" } });
      expect((await body(cp)).result).toMatchObject({ playedMin: 180, notes: "Loved it" });

      const stats = await body(await t.api("/api/stats"));
      expect(stats.tiles.completedAllTime.value).toBe(1);
      expect(stats.tiles.doneInStatsYear.value).toBe(1);
      expect(stats.tiles.avgScore).toMatchObject({ value: 9, rated: 1, nineOrMore: 1 });
      expect(stats.tiles.hoursLogged.value).toBe(180);
      expect(stats.recentCompletions[0]).toMatchObject({ gameId: id, stars: 5 });

      // Back to the backlog; completion record stays, the game no longer appears in the completed-only filter.
      const back = await t.api(`/api/games/${id}/backlog`, { method: "POST" });
      expect(back.status).toBe(200);
      expect((await body(back)).result.game.status).toBe("backlog");
    } finally {
      await t.close();
    }
  });

  it("returns plain validation errors, 404s and supports delete", async () => {
    const t = await testApp();
    try {
      const bad = await t.api("/api/games", { method: "POST", json: { title: "X", hltbMain: "abc" } });
      expect(bad.status).toBe(400);
      const e = await body(bad);
      expect(e.error.code).toBe("validation");
      expect(e.error.message).toBeTypeOf("string");
      expect(e.error.message).toMatch(/^hltbMain/);
      expect(e.error.message).toMatch(/23h 50m/);
      expect(e.error.message).not.toMatch(/\.\.$/);

      const noTitle = await body(await t.api("/api/games", { method: "POST", json: { platform: "PC" } }));
      expect(noTitle.error).toMatchObject({ code: "validation", message: "title is missing." });

      const badEnum = await t.api("/api/games", { method: "POST", json: { title: "X", priority: "Urgent" } });
      expect(badEnum.status).toBe(400);

      const notJson = await t.api("/api/games", { method: "POST", body: "{nope", headers: { "content-type": "application/json" } });
      expect(notJson.status).toBe(400);

      const missing = await t.api("/api/games/9999");
      expect(missing.status).toBe(404);
      expect((await body(missing)).error.code).toBe("not_found");
      expect((await t.api("/api/games/9999", { method: "PATCH", json: { title: "Y" } })).status).toBe(404);
      expect((await t.api("/api/games/9999/start", { method: "POST", json: { target: "Main" } })).status).toBe(404);
      expect((await t.api("/api/playthroughs/9999/sessions", { method: "POST", json: { duration: 30 } })).status).toBe(404);
      expect((await t.api("/api/games/abc")).status).toBe(400);

      const g = (await body(await t.api("/api/games", { method: "POST", json: { title: "Celeste", status: "playing" } }))).result;
      const pt = (await body(await t.api(`/api/games/${g.id}`))).playthroughs[0];
      const zero = await body(await t.api(`/api/playthroughs/${pt.id}/sessions`, { method: "POST", json: { duration: 0 } }));
      expect(zero.error.code).toBe("validation");
      const none = await body(await t.api(`/api/playthroughs/${pt.id}/sessions`, { method: "POST", json: {} }));
      expect(none.error).toMatchObject({ code: "validation", message: "duration is missing." });
      expect((await t.api(`/api/playthroughs/${pt.id}`, { method: "DELETE" })).status).toBe(409);

      const del = await t.api(`/api/games/${g.id}`, { method: "DELETE" });
      expect(del.status).toBe(200);
      expect((await body(del)).activityId).toBeTypeOf("number");
      expect((await t.api(`/api/games/${g.id}`)).status).toBe(404);
      expect(await body(await t.api("/api/games"))).toEqual([]);
    } finally {
      await t.close();
    }
  });

  it("bulk-updates several games", async () => {
    const t = await testApp();
    try {
      const ids: number[] = [];
      for (const title of ["A", "B", "C", "D"]) {
        ids.push((await body(await t.api("/api/games", { method: "POST", json: { title } }))).result.id);
      }
      const r = await t.api("/api/games/bulk", { method: "POST", json: { ids: ids.slice(0, 3), patch: { priority: "Low" } } });
      expect(r.status).toBe(200);
      const b = await body(r);
      expect(b.result).toHaveLength(3);
      expect(b.result.every((g: J) => g.priority === "Low")).toBe(true);
      const all = await body(await t.api("/api/games"));
      expect(all.map((g: J) => g.priority)).toEqual(["Low", "Low", "Low", null]);

      expect((await t.api("/api/games/bulk", { method: "POST", json: { ids: [], patch: { priority: "Low" } } })).status).toBe(400);
      expect((await t.api("/api/games/bulk", { method: "POST", json: { ids, patch: {} } })).status).toBe(400);
      expect((await t.api("/api/games/bulk", { method: "POST", json: { ids: [...ids, 9999], patch: { owned: true } } })).status).toBe(404);
    } finally {
      await t.close();
    }
  });

  it("lists the full seed backlog with pick ranks", async () => {
    const t = await testApp();
    try {
      await applyImportPlan(t.db, planSeedImport(seed), { mode: "replace", includeSettings: true });
      const r = await t.api("/api/views/backlog");
      expect(r.status).toBe(200);
      const v = await body(r);
      expect(v.today).toBe("2026-12-12");
      expect(v.rows).toHaveLength(111);
      const ranked = v.rows.filter((x: J) => x.row.pickRank !== null);
      expect(ranked.length).toBe(97);
      expect(v.rows[0].row.pickRank).toBe(1);
      // Ranked rows come first, in non-decreasing rank order; wishlist rows (unranked) after.
      const ranks = v.rows.map((x: J) => x.row.pickRank ?? Infinity);
      expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
      expect(v.rows.every((x: J) => x.game.id === x.row.gameId && x.game.status === "backlog")).toBe(true);
    } finally {
      await t.close();
    }
  });

  it("documents the routes in the OpenAPI spec", async () => {
    const t = await testApp();
    try {
      const doc = (t.app as J).getOpenAPI31Document({ openapi: "3.1.0", info: { title: "t", version: "1" } });
      for (const p of ["/api/games", "/api/games/{id}", "/api/games/bulk", "/api/playthroughs/{id}/sessions", "/api/views/backlog", "/api/stats"]) {
        expect(doc.paths[p]).toBeDefined();
      }
      expect(doc.components.schemas.Dashboard).toBeDefined();
    } finally {
      await t.close();
    }
  });
});

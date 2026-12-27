import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { undo } from "../src/activity.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { DetailsBusyError, DetailsFiller, DetailsOffError, genreList, nameList, parseSteamDate, primaryGenre, registerDetails, steamExtras } from "../src/enrich/details.ts";
import type { FetchLike } from "../src/enrich/sources.ts";
import { games, activity } from "../src/db/schema.ts";
import { SteamImporter } from "../src/import/steam.ts";
import { saveSettings } from "../src/services/index.ts";
import { listCalendarReleases, notifyReleases } from "../src/notify/releases.ts";
import type { Notifier } from "../src/notify/notifier.ts";
import { IgdbClient, toRichGame } from "../src/wishlist/igdb.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";
import { connectPglite, migrationsFolder, type Db, type DbHandle } from "../src/db/client.ts";
import { titleKey } from "@gt/core";

interface RawIgdb {
  id: number;
  name: string;
  date?: string; // yyyy-mm-dd
  genres?: string[];
  type?: number;
  steam?: number;
  devs?: string[];
  publishers?: string[];
  collections?: string[];
  franchises?: string[];
  critics?: [rating: number, count: number];
  /** How IGDB writes the release date ("2027", "Q3 2027", "Jun 04, 2027"). */
  human?: string;
}
interface Web {
  igdb: RawIgdb[];
  /** Search text → IGDB ids, in result order. */
  search: Record<string, number[]>;
  times: Record<number, { hastily?: number; normally?: number; completely?: number }>;
  store: Record<number, unknown>;
  /** Make a host answer with this status. */
  fail?: { host: string; status: number };
  requests: string[];
}
const web = (w: Partial<Web> = {}): Web => ({ igdb: [], search: {}, times: {}, store: {}, requests: [], ...w });

const rawOf = (g: RawIgdb) => ({
  id: g.id,
  name: g.name,
  first_release_date: g.date ? Date.parse(`${g.date}T00:00:00Z`) / 1000 : undefined,
  genres: (g.genres ?? []).map((name) => ({ name })),
  game_type: g.type ?? 0,
  external_games: g.steam ? [{ category: 1, uid: String(g.steam) }] : [],
  involved_companies: [...(g.devs ?? []).map((name) => ({ developer: true, company: { name } })), ...(g.publishers ?? []).map((name) => ({ developer: false, company: { name } }))],
  collections: g.collections?.map((name) => ({ name })),
  franchises: g.franchises?.map((name) => ({ name })),
  aggregated_rating: g.critics?.[0],
  aggregated_rating_count: g.critics?.[1],
  release_dates: g.date && g.human ? [{ date: Date.parse(`${g.date}T00:00:00Z`) / 1000, human: g.human }] : undefined,
});

function fetcher(w: Web): FetchLike {
  return async (url, init) => {
    w.requests.push(url);
    const u = new URL(url);
    if (w.fail && u.hostname === w.fail.host) return new Response("no", { status: w.fail.status });
    if (u.hostname === "id.twitch.tv") return Response.json({ access_token: "t", expires_in: 3600 });
    if (u.hostname === "api.igdb.com") {
      const body = String(init?.body ?? "");
      const endpoint = u.pathname.replace("/v4/", "");
      if (endpoint === "games") {
        const s = /^search "(.*)";/.exec(body);
        if (s) return Response.json((w.search[s[1]!] ?? []).map((id) => rawOf(w.igdb.find((g) => g.id === id)!)));
        const id = /where id = (\d+)/.exec(body);
        return Response.json(id ? w.igdb.filter((g) => g.id === Number(id[1])).map(rawOf) : []);
      }
      if (endpoint === "external_games") {
        const uid = /uid = "(\d+)"/.exec(body)![1]!;
        return Response.json(w.igdb.filter((g) => String(g.steam) === uid).map((g) => ({ game: g.id })));
      }
      if (endpoint === "game_time_to_beats") {
        const ids = /\(([\d,]+)\)/.exec(body)![1]!.split(",").map(Number);
        return Response.json(ids.filter((i) => w.times[i]).map((i) => ({ game_id: i, ...w.times[i] })));
      }
    }
    if (u.hostname === "store.steampowered.com" && u.pathname === "/api/appdetails") {
      const id = Number(u.searchParams.get("appids"));
      return Response.json({ [id]: w.store[id] ?? { success: false } });
    }
    return new Response("?", { status: 404 });
  };
}

const steamEntry = (o: { date?: string; soon?: boolean; genres?: string[]; type?: string; genreIds?: number[]; categories?: number[]; developers?: string[]; metacritic?: number }) => ({
  success: true,
  data: {
    type: o.type ?? "game",
    release_date: { coming_soon: o.soon ?? false, date: o.date ?? "" },
    genres: (o.genres ?? []).map((description, i) => ({ id: String(o.genreIds?.[i] ?? 1), description })),
    categories: (o.categories ?? []).map((id) => ({ id, description: "x" })),
    ...(o.developers ? { developers: o.developers } : {}),
    ...(o.metacritic != null ? { metacritic: { score: o.metacritic, url: "x" } } : {}),
  },
});

const handles: DbHandle[] = [];
afterEach(async () => {
  for (const h of handles.splice(0)) await h.close();
});

async function setup(w: Web, o: { igdb?: boolean; now?: Date; enabled?: boolean } = {}) {
  const h = await testDb();
  handles.push(h);
  const f = fetcher(w);
  const filler = new DetailsFiller(h.db, {
    enabled: o.enabled,
    igdb: o.igdb ? new IgdbClient({ clientId: "id", clientSecret: "secret" }, { fetch: f, gaps: { "*": 0 } }) : null,
    fetch: f,
    gaps: { "*": 0 },
    now: o.now ? () => o.now! : undefined,
    timeZone: "UTC",
  });
  return { db: h.db, filler };
}

async function add(db: Db, g: Partial<typeof games.$inferInsert> & { title: string }) {
  const [r] = await db.insert(games).values({ titleKey: titleKey(g.title), ...g }).returning();
  return r!;
}
const json = async (r: Response) => (await r.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
const get = async (db: Db, id: number) => (await db.select().from(games).where(eq(games.id, id)))[0]!;

describe("parsing", () => {
  it("reads Steam release dates", () => {
    expect(parseSteamDate("12 Mar, 2021")).toEqual({ year: 2021, date: "2021-03-12" });
    expect(parseSteamDate("Mar 12, 2021")).toEqual({ year: 2021, date: "2021-03-12" });
    expect(parseSteamDate("Mar 2021")).toEqual({ year: 2021, date: null });
    expect(parseSteamDate("2021")).toEqual({ year: 2021, date: null });
    expect(parseSteamDate("Coming soon")).toBeNull();
    expect(parseSteamDate("Q3 2026")).toBeNull();
    expect(parseSteamDate("31 Feb, 2021")).toBeNull();
  });
  it("picks one short genre", () => {
    expect(primaryGenre(["Indie", "Role-playing (RPG)"])).toBe("RPG");
    expect(primaryGenre(["Action", "Adventure"])).toBe("Action");
    expect(primaryGenre(["Indie"])).toBe("Indie");
    expect(primaryGenre([])).toBeNull();
  });
});

describe("DetailsFiller.fillOne", () => {
  it("fills year, date, genre, lengths and ids from IGDB, and never overwrites", async () => {
    const w = web({
      igdb: [{ id: 10, name: "Hades", date: "2020-09-17", genres: ["Role-playing (RPG)", "Indie"], steam: 1145360 }],
      search: { Hades: [10] },
      times: { 10: { hastily: 1200, normally: 3000, completely: 6000 } },
    });
    const { db, filler } = await setup(w, { igdb: true });
    const g = await add(db, { title: "Hades", genre: "My genre", hltbMainMin: 777 });
    const r = await filler.fillOne(g.id);
    expect(r.filled.sort()).toEqual(["hltb100Min", "hltbExtraMin", "igdbId", "releaseDate", "releaseYear", "steamAppId"].sort());
    expect(r.activityId).not.toBeNull();
    const row = await get(db, g.id);
    expect(row).toMatchObject({ genre: "My genre", hltbMainMin: 777, hltbExtraMin: 50, hltb100Min: 100, releaseYear: 2020, releaseDate: "2020-09-17", igdbId: 10, steamAppId: 1145360, type: "Game" });
    expect(row.detailsCheckedAt).toBeInstanceOf(Date);
    // A second lookup has nothing left to fill: no new activity.
    const again = await filler.fillOne(g.id);
    expect(again.filled).toEqual([]);
    expect(again.activityId).toBeNull();
    expect((await db.select().from(activity)).filter((a) => a.action === "details.fill")).toHaveLength(1);
  });

  it("uses IGDB first, then the Steam store for what is still empty, and marks DLC", async () => {
    const w = web({
      igdb: [{ id: 11, name: "Hades", date: "2020-09-17", steam: 1145360 }],
      times: {},
      store: { 1145360: steamEntry({ date: "17 Sep, 2020", genres: ["Free To Play", "Action", "Indie"], type: "dlc" }) },
    });
    const { db, filler } = await setup(w, { igdb: true });
    const g = await add(db, { title: "Hades", igdbId: 11 });
    const r = await filler.fillOne(g.id);
    expect(r.filled).toEqual(expect.arrayContaining(["releaseYear", "releaseDate", "genre", "steamAppId", "type"]));
    const row = await get(db, g.id);
    expect(row).toMatchObject({ genre: "Action", type: "DLC", releaseDate: "2020-09-17" });
    expect(w.requests.some((u) => u.includes("appids=1145360") && u.includes("cc=GB") && u.includes("l=english"))).toBe(true);
    expect(w.requests.every((u) => !/howlongtobeat/i.test(u))).toBe(true);
  });

  it("skips the Steam store when IGDB filled what Steam would", async () => {
    const w = web({ igdb: [{ id: 12, name: "Celeste", date: "2018-01-25", genres: ["Platform"], steam: 504230 }] });
    const { db, filler } = await setup(w, { igdb: true });
    const g = await add(db, { title: "Celeste", steamAppId: 504230, steamExtrasCheckedAt: new Date("2026-01-01T00:00:00Z"), genres: ["Platform"], developers: [] });
    await filler.fillOne(g.id);
    expect(w.requests.some((u) => u.includes("appdetails"))).toBe(false);
    expect((await get(db, g.id)).genre).toBe("Platform");
  });

  it("works from the Steam store alone when there are no IGDB keys", async () => {
    const w = web({ store: { 5: steamEntry({ date: "Mar 2021", genres: ["RPG"] }) } });
    const { db, filler } = await setup(w);
    const g = await add(db, { title: "Some RPG", steamAppId: 5 });
    const r = await filler.fillOne(g.id);
    expect(r.filled.sort()).toEqual(["genre", "releaseYear"]);
    expect(w.requests.every((u) => new URL(u).hostname === "store.steampowered.com")).toBe(true);
    expect((await get(db, g.id)).releaseDate).toBeNull();
  });

  it("leaves a coming-soon game without a date empty", async () => {
    const w = web({ store: { 6: steamEntry({ date: "Q4 2027", soon: true, genres: ["Action"] }) } });
    const { db, filler } = await setup(w);
    const g = await add(db, { title: "Future", steamAppId: 6 });
    const r = await filler.fillOne(g.id);
    expect(r.filled).toEqual(["genre"]);
    expect((await get(db, g.id)).releaseYear).toBeNull();
  });

  it("matches by title carefully: abbreviations expand, a different year is no match", async () => {
    const w = web({
      igdb: [
        { id: 20, name: "Grand Theft Auto V", date: "2013-09-17", genres: ["Shooter"] },
        { id: 21, name: "Doom", date: "1993-12-10", genres: ["Shooter"] },
        { id: 22, name: "Doom", date: "2016-05-13", genres: ["Shooter"] },
      ],
      search: { "Grand Theft Auto V": [20], Doom: [21, 22], Nothing: [] },
    });
    const { db, filler } = await setup(w, { igdb: true });
    const gta = await add(db, { title: "GTA V" });
    await filler.fillOne(gta.id);
    expect(await get(db, gta.id)).toMatchObject({ igdbId: 20, releaseYear: 2013 });
    // With a known year the candidate for that year wins.
    const doom = await add(db, { title: "Doom", releaseYear: 2016 });
    await filler.fillOne(doom.id);
    expect((await get(db, doom.id)).igdbId).toBe(22);
    // A lone candidate whose year is far from the game's year is not trusted.
    const w2 = web({ igdb: [{ id: 23, name: "Remake", date: "2005-01-01", genres: ["Action"] }], search: { Remake: [23] } });
    const s2 = await setup(w2, { igdb: true });
    const rm = await add(s2.db, { title: "Remake", releaseYear: 2021 });
    const r = await s2.filler.fillOne(rm.id);
    expect(r.filled).toEqual([]);
    expect((await get(s2.db, rm.id)).igdbId).toBeNull();
  });

  it("finds the IGDB game from the Steam app id", async () => {
    const w = web({ igdb: [{ id: 30, name: "Totally Different Name", date: "2019-05-01", genres: ["Puzzle"], steam: 999 }] });
    const { db, filler } = await setup(w, { igdb: true });
    const g = await add(db, { title: "Weird Title", steamAppId: 999 });
    await filler.fillOne(g.id);
    expect(await get(db, g.id)).toMatchObject({ igdbId: 30, genre: "Puzzle", releaseYear: 2019 });
  });

  it("fills platform only for Steam games, with the most common Steam platform", async () => {
    const w = web({ store: { 1: steamEntry({ date: "2020", genres: ["Action"] }), 2: steamEntry({ date: "2020", genres: ["Action"] }) } });
    const { db, filler } = await setup(w);
    await add(db, { title: "A", platform: "Linux", steamAppId: 100 });
    await add(db, { title: "B", platform: "Linux", steamAppId: 101 });
    await add(db, { title: "C", platform: "Windows", steamAppId: 102 });
    for (const t of ["D", "E", "F", "G"]) await add(db, { title: t, platform: "PS2" }); // more common overall, but not Steam
    const steamGame = await add(db, { title: "New", steamAppId: 1 });
    const plain = await add(db, { title: "Plain" });
    const userSet = await add(db, { title: "Set", steamAppId: 2, platform: "Emulator" });
    expect((await filler.fillOne(steamGame.id)).filled).toContain("platform");
    expect((await get(db, steamGame.id)).platform).toBe("Linux");
    expect((await filler.fillOne(plain.id)).filled).not.toContain("platform");
    expect((await get(db, plain.id)).platform).toBeNull();
    await filler.fillOne(userSet.id);
    expect((await get(db, userSet.id)).platform).toBe("Emulator");
  });

  it("falls back to the most common platform overall when no Steam game has one", async () => {
    const w = web({ store: { 1: steamEntry({ date: "2020", genres: ["Action"] }) } });
    const { db, filler } = await setup(w);
    for (const t of ["D", "E"]) await add(db, { title: t, platform: "PS2" });
    const g = await add(db, { title: "New", steamAppId: 1 });
    await filler.fillOne(g.id);
    expect((await get(db, g.id)).platform).toBe("PS2");
  });

  it("writes one activity that undo reverts to the previous nulls", async () => {
    const w = web({ store: { 1: steamEntry({ date: "12 Mar, 2021", genres: ["Action"] }) } });
    const t = await testApp();
    handles.push({ db: t.db, close: t.close } as DbHandle);
    const filler = new DetailsFiller(t.db, { fetch: fetcher(w), gaps: { "*": 0 } });
    const g = await add(t.db, { title: "Undo me", steamAppId: 1, genre: "" });
    const r = await filler.fillOne(g.id, "ui");
    expect(r.activityId).not.toBeNull();
    const [a] = await t.db.select().from(activity).where(eq(activity.id, r.activityId!));
    expect(a).toMatchObject({ action: "details.fill", source: "ui" });
    await undo(t.db, r.activityId!, "ui");
    expect(await get(t.db, g.id)).toMatchObject({ releaseYear: null, releaseDate: null, genre: "" });
  });

  it("throws when lookups are off and 404 for unknown or deleted games", async () => {
    const off = await setup(web(), { enabled: false });
    const g = await add(off.db, { title: "X" });
    await expect(off.filler.fillOne(g.id)).rejects.toBeInstanceOf(DetailsOffError);
    expect(await off.filler.run()).toMatchObject({ checked: 0, stoppedBecause: expect.stringMatching(/ENRICH=off/) });
    const on = await setup(web());
    await expect(on.filler.fillOne(999)).rejects.toThrow(/doesn't exist/);
  });

  it("a busy source writes nothing and leaves the lookup time alone", async () => {
    const w = web({ store: {}, fail: { host: "store.steampowered.com", status: 429 } });
    const { db, filler } = await setup(w);
    const g = await add(db, { title: "Busy", steamAppId: 3 });
    await expect(filler.fillOne(g.id)).rejects.toBeInstanceOf(DetailsBusyError);
    expect((await get(db, g.id)).detailsCheckedAt).toBeNull();
  });
});

describe("DetailsFiller.run and recheck windows", () => {
  const NOW = new Date("2026-12-15T12:00:00Z");
  const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

  it("picks never-checked games, stale incomplete ones, and unreleased ones", async () => {
    const { db, filler } = await setup(web(), { now: NOW });
    const full = { releaseYear: 2020, releaseDate: "2020-01-01", genre: "Action", hltbMainMin: 60 };
    const never = await add(db, { title: "never", ...full });
    const doneRecent = await add(db, { title: "done recent", ...full, detailsCheckedAt: ago(1) });
    const doneOld = await add(db, { title: "done old", ...full, detailsCheckedAt: ago(30) });
    const missingRecent = await add(db, { title: "missing recent", releaseYear: 2020, releaseDate: "2020-01-01", genre: "Action", detailsCheckedAt: ago(3) });
    const missingOld = await add(db, { title: "missing old", releaseYear: 2020, releaseDate: "2020-01-01", genre: "Action", detailsCheckedAt: ago(8) });
    const futureRecent = await add(db, { title: "future recent", ...full, releaseDate: "2027-05-01", detailsCheckedAt: ago(0.5) });
    const futureOld = await add(db, { title: "future old", ...full, releaseDate: "2027-05-01", detailsCheckedAt: ago(2) });
    const unknownOld = await add(db, { title: "unknown old", genre: "Action", hltbMainMin: 60, detailsCheckedAt: ago(2) });
    const deleted = await add(db, { title: "deleted", deletedAt: ago(1) });
    const due = await filler.due();
    expect(due.sort()).toEqual([never.id, missingOld.id, futureOld.id, unknownOld.id].sort());
    for (const id of [doneRecent.id, doneOld.id, missingRecent.id, futureRecent.id, deleted.id]) expect(due).not.toContain(id);
  });

  it("rechecks a game once after its art lookup if details are still missing", async () => {
    const { db, filler } = await setup(web(), { now: NOW });
    const g = await add(db, { title: "art", detailsCheckedAt: ago(0.1), enrichedAt: ago(0.05), releaseYear: 2020, releaseDate: "2020-01-01" });
    expect(await filler.due()).toContain(g.id);
  });

  it("run processes due games, honours the settings toggle, and stops on a busy source", async () => {
    const w = web({ store: { 1: steamEntry({ date: "12 Mar, 2021", genres: ["Action"] }), 2: steamEntry({ date: "2020", genres: ["RPG"] }) } });
    const { db, filler } = await setup(w, { now: NOW });
    const a = await add(db, { title: "A", steamAppId: 1 });
    await add(db, { title: "B", steamAppId: 2 });
    await saveSettings(db, { details: { autoFill: false } }, "ui");
    expect(await filler.run()).toMatchObject({ checked: 0, stoppedBecause: expect.stringMatching(/off in Settings/) });
    expect((await get(db, a.id)).detailsCheckedAt).toBeNull();
    await saveSettings(db, { details: { autoFill: true } }, "ui");
    const res = await filler.run();
    expect(res).toMatchObject({ checked: 2, filled: 2, stoppedBecause: null });
    expect((await get(db, a.id)).releaseDate).toBe("2021-03-12");

    const w2 = web({ fail: { host: "store.steampowered.com", status: 503 } });
    const s2 = await setup(w2, { now: NOW });
    const x = await add(s2.db, { title: "X", steamAppId: 1 });
    const y = await add(s2.db, { title: "Y", steamAppId: 2 });
    const r2 = await s2.filler.run();
    expect(r2.checked).toBe(0);
    expect(r2.stoppedBecause).toMatch(/busy/);
    expect((await get(s2.db, x.id)).detailsCheckedAt).toBeNull();
    expect((await get(s2.db, y.id)).detailsCheckedAt).toBeNull();
  });

  it("old settings documents without details still parse and default to on", async () => {
    const { db } = await setup(web());
    await db.execute(sql`insert into settings (id, data) values (1, '{"yearlyGoal": 12}'::jsonb)`);
    const { getSettings } = await import("../src/services/settings.ts");
    expect((await getSettings(db)).details).toEqual({ autoFill: true });
  });
});

describe("POST /api/games/{id}/details", () => {
  it("fills now, answers filled fields, 404 and 409 when off", async () => {
    const w = web({ store: { 7: steamEntry({ date: "12 Mar, 2021", genres: ["Action"] }) } });
    const t = await testApp();
    handles.push({ db: t.db, close: t.close } as DbHandle);
    const hdr = { "x-gt-client": "1" };
    const created = (await json(await t.api("/api/games", { method: "POST", json: { title: "Route game" }, headers: hdr }))).result;
    // Nothing registered: lookups are off.
    const off = await t.api(`/api/games/${created.id}/details`, { method: "POST", headers: hdr });
    expect(off.status).toBe(409);
    registerDetails(t.db, new DetailsFiller(t.db, { fetch: fetcher(w), gaps: { "*": 0 } }));
    await t.db.update(games).set({ steamAppId: 7 }).where(eq(games.id, created.id));
    const res = await t.api(`/api/games/${created.id}/details`, { method: "POST", headers: hdr });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.filled.sort()).toEqual(["genre", "releaseDate", "releaseYear"]);
    expect(body.result).toMatchObject({ releaseYear: 2021, releaseDate: "2021-03-12", genre: "Action", steamPlaytimeMin: null });
    expect(typeof body.result.detailsCheckedAt).toBe("string");
    expect(typeof body.activityId).toBe("number");
    const again = await json(await t.api(`/api/games/${created.id}/details`, { method: "POST", headers: hdr }));
    expect(again).toMatchObject({ filled: [], activityId: null });
    expect((await t.api("/api/games/9999/details", { method: "POST", headers: hdr })).status).toBe(404);
    // The Game model carries the new fields.
    const list = await json(await t.api("/api/games"));
    expect(list[0]).toMatchObject({ igdbId: null, releaseDate: "2021-03-12", steamPlaytimeMin: null, steamLastPlayedOn: null, steamPlaytimeSyncedAt: null });
  });
});

describe("backup and migration", () => {
  it("round-trips the new columns, and restores backups that lack them", async () => {
    const h = await testDb();
    handles.push(h);
    await add(h.db, {
      title: "Round trip",
      releaseDate: "2020-09-17",
      detailsCheckedAt: new Date("2026-12-01T10:00:00Z"),
      steamPlaytimeMin: 1234,
      steamLastPlayedOn: "2026-11-30",
      steamPlaytimeSyncedAt: new Date("2026-12-02T10:00:00Z"),
    });
    const backup = JSON.parse(JSON.stringify(await exportBackup(h.db)));
    expect(backup.games[0]).toMatchObject({ releaseDate: "2020-09-17", steamPlaytimeMin: 1234, steamLastPlayedOn: "2026-11-30" });
    const target = await testDb();
    handles.push(target);
    await restoreBackup(target.db, backup, "ui");
    const back = (await exportBackup(target.db)).games[0]!;
    expect(back).toMatchObject({ releaseDate: "2020-09-17", detailsCheckedAt: "2026-12-01T10:00:00.000Z", steamPlaytimeMin: 1234, steamLastPlayedOn: "2026-11-30", steamPlaytimeSyncedAt: "2026-12-02T10:00:00.000Z" });

    const old = JSON.parse(JSON.stringify(backup));
    for (const g of old.games) for (const k of ["releaseDate", "detailsCheckedAt", "steamPlaytimeMin", "steamLastPlayedOn", "steamPlaytimeSyncedAt"]) delete g[k];
    const third = await testDb();
    handles.push(third);
    await restoreBackup(third.db, old, "ui");
    expect((await exportBackup(third.db)).games[0]).toMatchObject({ releaseDate: null, detailsCheckedAt: null, steamPlaytimeMin: null, steamLastPlayedOn: null, steamPlaytimeSyncedAt: null });
  });

  it("the migration adds the five columns", async () => {
    const h = await testDb();
    handles.push(h);
    const r = (await h.db.execute(sql`select column_name from information_schema.columns where table_name = 'games'`)) as unknown as { rows: { column_name: string }[] };
    expect(r.rows.map((x) => x.column_name)).toEqual(expect.arrayContaining(["release_date", "details_checked_at", "steam_playtime_min", "steam_last_played_on", "steam_playtime_synced_at"]));
  });
});

describe("Steam import stores play time", () => {
  it("writes play time and last played for added, linked and already tracked games", async () => {
    const ts = (iso: string) => Math.floor(Date.parse(`${iso}T12:00:00Z`) / 1000);
    const steamFetch: FetchLike = async (url) => {
      const u = new URL(url);
      if (u.pathname === "/IPlayerService/GetOwnedGames/v1/") {
        return Response.json({
          response: {
            games: [
              { appid: 504230, name: "Celeste", playtime_forever: 90, rtime_last_played: ts("2026-12-01") },
              { appid: 1145350, name: "Hades II", playtime_forever: 600, rtime_last_played: ts("2026-11-20") },
              { appid: 367520, name: "Hollow Knight", playtime_forever: 1500 },
            ],
          },
        });
      }
      return Response.json({ playerstats: { success: false } }, { status: 400 });
    };
    const t = await testApp({}, { steam: (db) => new SteamImporter(db, { apiKey: "K", steamId: "76561190000000001", timeZone: "Europe/London", fetch: steamFetch, gaps: { "*": 0 } }) });
    handles.push({ db: t.db, close: t.close } as DbHandle);
    const hdr = { "x-gt-client": "1" };
    const hades = (await json(await t.api("/api/games", { method: "POST", json: { title: "Hades II" }, headers: hdr }))).result;
    const hk = (await json(await t.api("/api/games", { method: "POST", json: { title: "Hollow Knight" }, headers: hdr }))).result;
    await t.db.update(games).set({ steamAppId: 367520 }).where(eq(games.id, hk.id));
    const job = await t.steam!.previewNow();
    const res = await t.api("/api/import/steam/apply", { method: "POST", headers: hdr, json: { previewId: job.id, add: [504230], link: [hades.id], achievements: [] } });
    expect(res.status).toBe(200);
    const rows = await t.db.select().from(games);
    const by = (title: string) => rows.find((r) => r.title === title)!;
    expect(by("Celeste")).toMatchObject({ steamPlaytimeMin: 90, steamLastPlayedOn: "2026-12-01", steamAppId: 504230 });
    expect(by("Hades II")).toMatchObject({ steamPlaytimeMin: 600, steamLastPlayedOn: "2026-11-20", steamAppId: 1145350 });
    expect(by("Hollow Knight")).toMatchObject({ steamPlaytimeMin: 1500, steamLastPlayedOn: null });
    expect(by("Hollow Knight").steamPlaytimeSyncedAt).toBeInstanceOf(Date);
    // Status is untouched and no playthroughs were created.
    expect(rows.every((r) => r.status === "backlog")).toBe(true);
    expect(((await t.db.execute(sql`select count(*)::int as n from playthroughs`)) as unknown as { rows: { n: number }[] }).rows[0]!.n).toBe(0);
  });
});

describe("details_skip", () => {
  const store = { 1: steamEntry({ date: "12 Mar, 2021", genres: ["Action"] }) };

  it("undoing a fill keeps the loop from refilling; a manual fill does and clears the mark", async () => {
    let now = new Date("2026-12-01T12:00:00Z");
    const h = await testDb();
    handles.push(h);
    const filler = new DetailsFiller(h.db, { fetch: fetcher(web({ store })), gaps: { "*": 0 }, now: () => now, timeZone: "UTC" });
    const g = await add(h.db, { title: "Skip me", steamAppId: 1 });
    const r = await filler.fillOne(g.id, "system");
    await undo(h.db, r.activityId!, "ui");
    const after = await get(h.db, g.id);
    expect(after.genre).toBeNull();
    expect(after.detailsSkip.sort()).toEqual(["genre", "releaseDate", "releaseYear"]);
    now = new Date("2026-12-09T12:00:00Z"); // 8 days later: the weekly recheck is due
    expect(await filler.due()).toContain(g.id);
    const run = await filler.run();
    expect(run.checked).toBe(1);
    expect(run.filled).toBe(0);
    expect((await get(h.db, g.id)).genre).toBeNull();
    const manual = await filler.fillOne(g.id, "ui", { manual: true });
    expect(manual.filled.sort()).toEqual(["genre", "releaseDate", "releaseYear"]);
    expect((await get(h.db, g.id)).detailsSkip).toEqual([]);
  });

  it("clearing a filled field by edit adds it to the skip list; setting a value does not", async () => {
    const t = await testApp();
    handles.push({ db: t.db, close: t.close } as DbHandle);
    const hdr = { "x-gt-client": "1" };
    const g = (await json(await t.api("/api/games", { method: "POST", json: { title: "Edit me", genre: "RPG", releaseYear: 2020, platform: "Linux" }, headers: hdr }))).result;
    await t.api(`/api/games/${g.id}`, { method: "PATCH", json: { genre: null, platform: "Windows" }, headers: hdr });
    expect((await get(t.db, g.id)).detailsSkip).toEqual(["genre"]);
    const other = (await json(await t.api("/api/games", { method: "POST", json: { title: "Bulk", platform: "Linux" }, headers: hdr }))).result;
    await t.api("/api/games/bulk", { method: "POST", json: { ids: [other.id], patch: { platform: null } }, headers: hdr });
    expect((await get(t.db, other.id)).detailsSkip).toEqual(["platform"]);
    const body = await json(await t.api(`/api/games/${g.id}`));
    expect(body.game.detailsSkip).toEqual(["genre"]);
  });

  it("round-trips through backup, and old backups restore as empty", async () => {
    const h = await testDb();
    handles.push(h);
    await add(h.db, { title: "B", detailsSkip: ["genre", "platform"] });
    const backup = JSON.parse(JSON.stringify(await exportBackup(h.db)));
    const t2 = await testDb();
    handles.push(t2);
    await restoreBackup(t2.db, backup, "ui");
    expect((await exportBackup(t2.db)).games[0]!.detailsSkip).toEqual(["genre", "platform"]);
    for (const g of backup.games) delete g.detailsSkip;
    const t3 = await testDb();
    handles.push(t3);
    await restoreBackup(t3.db, backup, "ui");
    expect((await exportBackup(t3.db)).games[0]!.detailsSkip).toEqual([]);
  });
});

describe("ongoing hint, early access and release note", () => {
  const hint = (genres: [string, number][], categories: number[]) =>
    steamExtras({ genres: genres.map(([description, id]) => ({ id: String(id), description })), categories: categories.map((id) => ({ id })) }).ongoingHint;

  it("suggests ongoing for MMOs, online-only multiplayer and free-to-play multiplayer, never for single-player games", () => {
    expect(hint([["Massively Multiplayer", 29]], [1])).toBe("Massively multiplayer");
    expect(hint([["Action", 1]], [1, 36])).toBe("Online PvP");
    expect(hint([["Action", 1]], [49, 38])).toBe("PvP, Online co-op");
    expect(hint([["Action", 1]], [20])).toBe("Massively multiplayer");
    expect(hint([["Action", 1]], [2, 1, 36])).toBeNull(); // has a single-player mode
    expect(hint([["Free to Play", 37]], [2, 1, 9])).toBe("Free to play"); // F2P + multiplayer
    expect(hint([["Free to Play", 37]], [2])).toBeNull();
    expect(hint([["Action", 1]], [1, 9])).toBeNull(); // plain co-op
    expect(hint([["Free to Play", 37], ["Action", 1]], [1, 36])).toBe("Free to play, Online PvP");
  });

  it("detects Early Access and keeps Steam's text when there is no exact day", () => {
    expect(steamExtras({ genres: [{ id: "70", description: "Early Access" }] }).earlyAccess).toBe(true);
    expect(steamExtras({ genres: [{ id: "1", description: "Action" }] }).earlyAccess).toBe(false);
    expect(steamExtras({ release_date: { date: "Q2 2027" } }).releaseNote).toBe("Q2 2027");
    expect(steamExtras({ release_date: { date: "Coming soon", coming_soon: true } }).releaseNote).toBe("Coming soon");
    expect(steamExtras({ release_date: { date: "12 Mar, 2021" } })).toMatchObject({ releaseNote: null, exactDate: "2021-03-12" });
  });

  it("stores the extras once per Steam game, never sets ongoing, and clears the note when the date is known", async () => {
    const w = web({
      store: {
        7: steamEntry({ date: "Q2 2027", soon: true, genres: ["Action", "Early Access", "Free To Play"], genreIds: [1, 70, 37], categories: [1, 36] }),
      },
    });
    const { db, filler } = await setup(w);
    const g = await add(db, { title: "Arena", steamAppId: 7, releaseYear: 2020, genre: "Action", hltbMainMin: 60, releaseDate: null });
    expect(await filler.due()).toContain(g.id); // never checked: backfilled
    const r = await filler.fillOne(g.id);
    expect(r.activityId).toBeNull(); // the extras are not an undoable edit
    expect(await get(db, g.id)).toMatchObject({ earlyAccess: true, releaseNote: "Q2 2027", ongoingHint: "Free to play, Online PvP", ongoing: false, ongoingReviewed: false });
    expect((await get(db, g.id)).steamExtrasCheckedAt).not.toBeNull();
    // Steam now gives the day: the note goes
    w.store[7] = steamEntry({ date: "5 Jun, 2027", genres: ["Action"], categories: [1, 36] });
    await db.update(games).set({ steamExtrasCheckedAt: null }).where(eq(games.id, g.id));
    await filler.fillOne(g.id);
    expect(await get(db, g.id)).toMatchObject({ releaseNote: null, earlyAccess: false, releaseDate: "2027-06-05" });
  });

  it("keeps a reviewed hint and does not look again at a released game that was checked", async () => {
    const w = web({ store: { 8: steamEntry({ date: "1 Jan, 2020", genres: ["Action"], categories: [1, 36] }) } });
    const { db, filler } = await setup(w);
    const g = await add(db, { title: "Old", steamAppId: 8, releaseYear: 2020, releaseDate: "2020-01-01", genre: "Action", hltbMainMin: 60, ongoingHint: "mine", ongoingReviewed: true });
    await filler.fillOne(g.id);
    expect((await get(db, g.id)).ongoingHint).toBe("mine");
    const n = w.requests.length;
    await filler.fillOne(g.id);
    expect(w.requests.length).toBe(n);
    expect(await filler.due()).not.toContain(g.id);
  });
});

describe("every genre the store lists", () => {
  const NOW = new Date("2026-12-15T12:00:00Z");
  const SEEN = new Date("2026-12-14T12:00:00Z");
  /** A released game with nothing left to fill, already looked up (an install from before genres were kept). */
  const done = { releaseYear: 2020, releaseDate: "2020-01-01", genre: "My genre", hltbMainMin: 60, hltbExtraMin: 90, hltb100Min: 120, detailsCheckedAt: SEEN, steamExtrasCheckedAt: SEEN };
  const entry = (genres: string[]) => steamEntry({ date: "1 Jan, 2020", genres });

  it("leaves a type set back to Game alone once Steam has answered, unless asked by hand", async () => {
    const w = web({ store: { 1: steamEntry({ date: "1 Jan, 2020", genres: ["Action"], type: "dlc" }) } });
    const { db, filler } = await setup(w);
    const g = await add(db, { title: "Zz add-on", steamAppId: 1, ...done, type: "Game" });
    await filler.run();
    expect(await get(db, g.id)).toMatchObject({ type: "Game", genres: ["Action"] });
    await db.update(games).set({ steamExtrasCheckedAt: null }).where(eq(games.id, g.id));
    await filler.run();
    expect((await get(db, g.id)).type).toBe("DLC");
  });

  it("shortens names, drops blanks and repeats, and caps the list", () => {
    expect(genreList([" Action ", "", "action", "Indie", "Free To Play", "Role-playing (RPG)", "RPG", "Real Time Strategy (RTS)", "Turn-based strategy (TBS)"])).toEqual(["Action", "Indie", "Free To Play", "RPG", "Strategy"]);
    const many = genreList(Array.from({ length: 30 }, (_, i) => `G${i} ${"x".repeat(80)}`));
    expect(many).toHaveLength(20);
    expect(many[0]).toHaveLength(64);
    expect(genreList([])).toEqual([]);
  });

  it("is due once for a Steam game, keeps every name quietly and leaves genre alone", async () => {
    const w = web({ store: { 1: entry(["Action", "Adventure", "RPG", "Indie"]) } });
    const { db, filler } = await setup(w, { now: NOW });
    const g = await add(db, { title: "Zz full", steamAppId: 1, ...done });
    expect(await filler.due()).toEqual([g.id]);
    expect(await filler.run()).toMatchObject({ checked: 1, filled: 0 });
    const row = await get(db, g.id);
    expect(row.genres).toEqual(["Action", "Adventure", "RPG", "Indie"]);
    expect(row.genre).toBe("My genre");
    expect(await db.select().from(activity)).toEqual([]);
    expect(await filler.due()).toEqual([]);
  });

  it("is refreshed whenever a lookup brings a list, and not asked for otherwise", async () => {
    const w = web({ store: { 1: entry(["Action"]) } });
    const { db, filler } = await setup(w, { now: NOW });
    const g = await add(db, { title: "Zz refresh", steamAppId: 1, ...done });
    await filler.fillOne(g.id);
    w.store[1] = entry(["Puzzle", "Casual"]);
    const asked = w.requests.length;
    await filler.fillOne(g.id);
    expect(w.requests.length).toBe(asked);
    await db.update(games).set({ releaseDate: null }).where(eq(games.id, g.id)); // something to look up again
    await filler.fillOne(g.id);
    expect((await get(db, g.id)).genres).toEqual(["Puzzle", "Casual"]);
    // An answer without a list keeps the one there is.
    w.store[1] = entry([]);
    await db.update(games).set({ releaseDate: null }).where(eq(games.id, g.id));
    await filler.fillOne(g.id);
    expect((await get(db, g.id)).genres).toEqual(["Puzzle", "Casual"]);
  });

  it("takes Steam's list over IGDB's, and IGDB's when Steam has none", async () => {
    const w = web({
      igdb: [
        { id: 1, name: "Zz both", genres: ["Shooter"], steam: 1 },
        { id: 2, name: "Zz no steam list", genres: ["Role-playing (RPG)", "Indie"], steam: 2 },
      ],
      store: { 1: entry(["Action", "Adventure"]), 2: entry([]) },
    });
    const { db, filler } = await setup(w, { igdb: true, now: NOW });
    const fresh = { releaseYear: 2020, genre: "My genre" }; // lengths missing: both sources are asked
    const both = await add(db, { title: "Zz both", steamAppId: 1, ...fresh });
    const igdbList = await add(db, { title: "Zz no steam list", steamAppId: 2, ...fresh });
    await filler.fillOne(both.id);
    await filler.fillOne(igdbList.id);
    expect((await get(db, both.id)).genres).toEqual(["Action", "Adventure"]);
    expect((await get(db, igdbList.id)).genres).toEqual(["RPG", "Indie"]);
    // Next time only IGDB is asked (Steam has nothing left to give): its list must not replace Steam's.
    const store = w.requests.filter((u) => u.includes("appdetails")).length;
    await filler.fillOne(both.id);
    expect(w.requests.filter((u) => u.includes("appdetails")).length).toBe(store);
    expect((await get(db, both.id)).genres).toEqual(["Action", "Adventure"]);
  });

  it("works from IGDB alone for a game without a Steam app, and never becomes due for it", async () => {
    const w = web({
      igdb: [
        { id: 1, name: "Zz console", genres: ["Platform", "Adventure"] },
        { id: 2, name: "Zz unlisted" },
      ],
      search: { "Zz console": [1], "Zz unlisted": [2], "Zz nowhere": [] },
    });
    const { db, filler } = await setup(w, { igdb: true, now: NOW });
    const console_ = await add(db, { title: "Zz console" });
    const unlisted = await add(db, { title: "Zz unlisted" });
    const nowhere = await add(db, { title: "Zz nowhere" });
    for (const g of [console_, unlisted, nowhere]) await filler.fillOne(g.id);
    expect((await get(db, console_.id)).genres).toEqual(["Platform", "Adventure"]);
    expect((await get(db, unlisted.id)).genres).toEqual([]);
    expect((await get(db, nowhere.id)).genres).toBeNull();
    // Complete games with no genres and no Steam app are left alone.
    await db.update(games).set({ ...done, detailsCheckedAt: NOW, genres: null }).where(eq(games.id, nowhere.id));
    expect(await filler.due()).not.toContain(nowhere.id);
  });

  it("marks a game Steam no longer has as none listed, keeps a list it has, and leaves transient trouble alone", async () => {
    const w = web({ store: {} });
    const { db, filler } = await setup(w, { now: NOW });
    const gone = await add(db, { title: "Zz gone", steamAppId: 1, ...done });
    const had = await add(db, { title: "Zz had", steamAppId: 2, ...done, genres: ["Action"], steamExtrasCheckedAt: null });
    await filler.run();
    expect((await get(db, gone.id)).genres).toEqual([]);
    expect((await get(db, had.id)).genres).toEqual(["Action"]);
    expect(await filler.due()).toEqual([]);

    for (const status of [429, 503]) {
      const s = await setup(web({ fail: { host: "store.steampowered.com", status } }), { now: NOW });
      const g = await add(s.db, { title: "Zz busy", steamAppId: 3, ...done });
      await expect(s.filler.fillOne(g.id)).rejects.toBeInstanceOf(DetailsBusyError);
      expect(await get(s.db, g.id)).toMatchObject({ genres: null, detailsCheckedAt: SEEN });
      expect(await s.filler.due()).toEqual([g.id]);
    }
  });

  it("looks nothing up when automatic details are off", async () => {
    const w = web({ store: { 1: entry(["Action"]) } });
    const off = await setup(w, { enabled: false, now: NOW });
    await add(off.db, { title: "Zz off", steamAppId: 1, ...done });
    await off.filler.run();
    const on = await setup(w, { now: NOW });
    await add(on.db, { title: "Zz setting off", steamAppId: 1, ...done });
    await saveSettings(on.db, { details: { autoFill: false } }, "ui");
    await on.filler.run();
    expect(w.requests).toEqual([]);
  });

  it("can't be set by hand, survives undoing other changes, and stays out of the table views", async () => {
    const t = await testApp();
    handles.push({ db: t.db, close: t.close } as DbHandle);
    const hdr = { "x-gt-client": "1" };
    const made = await json(await t.api("/api/games", { method: "POST", json: { title: "Zz by hand", genre: "Cozy", genres: ["Mine"] }, headers: hdr }));
    const id = made.result.id as number;
    expect(made.result.genres).toBeNull();
    const edit = await json(await t.api(`/api/games/${id}`, { method: "PATCH", json: { notes: "x", genres: ["Mine"] }, headers: hdr }));
    expect(edit.result.genres).toBeNull();
    await t.db.update(games).set({ steamAppId: 1 }).where(eq(games.id, id));
    const filler = new DetailsFiller(t.db, { fetch: fetcher(web({ store: { 1: entry(["Action", "RPG"]) } })), gaps: { "*": 0 } });
    const fill = await filler.fillOne(id, "ui");
    expect(fill.result.genres).toEqual(["Action", "RPG"]);
    expect((await json(await t.api(`/api/games/${id}`))).game.genres).toEqual(["Action", "RPG"]);
    await undo(t.db, fill.activityId!, "ui"); // the fill itself (year, date)
    await undo(t.db, edit.activityId, "ui"); // and an edit from before genres were known
    expect(await get(t.db, id)).toMatchObject({ genres: ["Action", "RPG"], genre: "Cozy", notes: null, releaseYear: null });
    const view = await json(await t.api("/api/views/backlog"));
    expect(view.rows[0].game).not.toHaveProperty("genres");
  });

  it("round-trips through backup, and old backups restore as never looked up", async () => {
    const h = await testDb();
    handles.push(h);
    await add(h.db, { title: "Zz a", genres: ["Action", "RPG"] });
    await add(h.db, { title: "Zz b", genres: [] });
    await add(h.db, { title: "Zz c" });
    const backup = JSON.parse(JSON.stringify(await exportBackup(h.db)));
    const t2 = await testDb();
    handles.push(t2);
    await restoreBackup(t2.db, backup, "ui");
    expect((await exportBackup(t2.db)).games.map((g) => g.genres)).toEqual([["Action", "RPG"], [], null]);
    for (const g of backup.games) delete g.genres;
    const t3 = await testDb();
    handles.push(t3);
    await restoreBackup(t3.db, backup, "ui");
    expect((await exportBackup(t3.db)).games.map((g) => g.genres)).toEqual([null, null, null]);
  });

  it("the migration adds a nullable column to a database that already has games", async () => {
    const full = migrationsFolder();
    const dir = await mkdtemp(path.join(tmpdir(), "gt-migrate-"));
    try {
      await cp(full, dir, { recursive: true });
      const file = path.join(dir, "meta/_journal.json");
      const journal = JSON.parse(await readFile(file, "utf8")) as { entries: { tag: string }[] };
      const before = journal.entries.slice(0, journal.entries.findIndex((e) => e.tag === "0027_genres"));
      expect(before.at(-1)!.tag).toBe("0026_art_slots");
      await writeFile(file, JSON.stringify({ ...journal, entries: before }));
      const env = process.env.MIGRATIONS_DIR;
      process.env.MIGRATIONS_DIR = dir;
      const h = await connectPglite().finally(() => {
        if (env === undefined) delete process.env.MIGRATIONS_DIR;
        else process.env.MIGRATIONS_DIR = env;
      });
      handles.push(h);
      await h.db.execute(sql`insert into games (title, title_key, genre) values ('Zz old', 'zz old', 'Puzzle')`);
      await migrate(h.db as never, { migrationsFolder: full });
      expect((await h.db.select().from(games))[0]).toMatchObject({ title: "Zz old", genre: "Puzzle", genres: null });
      const col = (await h.db.execute(sql`select is_nullable, column_default from information_schema.columns where table_name = 'games' and column_name = 'genres'`)) as unknown as { rows: unknown[] };
      expect(col.rows).toEqual([{ is_nullable: "YES", column_default: null }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("developers, series and critic score", () => {
  const NOW = new Date("2026-12-15T12:00:00Z");
  const SEEN = new Date("2026-12-14T12:00:00Z");
  /** A released game with nothing left to fill, already looked up (an install from before these were kept). */
  const done = { releaseYear: 2020, releaseDate: "2020-01-01", genre: "My genre", genres: ["Action"], hltbMainMin: 60, hltbExtraMin: 90, hltb100Min: 120, detailsCheckedAt: SEEN, steamExtrasCheckedAt: SEEN };
  const entry = (o: { developers?: string[]; metacritic?: number } = {}) => steamEntry({ date: "1 Jan, 2020", genres: ["Action"], ...o });
  const facts = async (db: Db, id: number) => {
    const g = await get(db, id);
    return { developers: g.developers, series: g.series, criticScore: g.criticScore, criticSource: g.criticSource };
  };
  const NONE = { developers: null, series: null, criticScore: null, criticSource: null };
  const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
  const calls = (w: Web, host: string) => w.requests.filter((u) => u.includes(host)).length;

  it("cleans names: trimmed, no blanks or repeats, at most ten of a hundred characters", () => {
    expect(nameList([" Zz One ", "", "  ", "zz one", "Zz Two", 7, null])).toEqual(["Zz One", "Zz Two"]);
    const many = nameList(Array.from({ length: 14 }, (_, i) => `N${i} ${"x".repeat(150)}`));
    expect(many).toHaveLength(10);
    expect(many[0]).toHaveLength(100);
    expect(nameList(undefined)).toEqual([]);
    expect(nameList("Zz")).toEqual([]);
  });

  it("reads IGDB's developers, series and a critic score from at least three reviews", () => {
    const raw = rawOf({ id: 1, name: "Zz", devs: ["Zz Studio"], publishers: ["Zz Publisher"], collections: ["Zz Saga"], franchises: ["Zz World"], critics: [87.6, 3] });
    expect(toRichGame(raw)).toMatchObject({ developers: ["Zz Studio"], series: ["Zz Saga", "Zz World"], criticScore: 88 });
    expect(toRichGame(rawOf({ id: 2, name: "Zz", critics: [87.6, 2] })).criticScore).toBeNull();
    expect(toRichGame({ id: 3 })).toMatchObject({ developers: [], series: [], criticScore: null });
  });

  it("asks IGDB for them only in the rich query", async () => {
    const bodies: string[] = [];
    const client = new IgdbClient({ clientId: "id", clientSecret: "secret" }, { gaps: { "*": 0 }, fetch: async (url, init) => (url.includes("twitch") ? Response.json({ access_token: "t" }) : (bodies.push(String(init?.body)), Response.json([]))) });
    await client.search("Zz");
    await client.richById(1);
    expect(bodies[0]).not.toContain("involved_companies");
    for (const field of ["involved_companies.developer", "involved_companies.company.name", "collections.name", "franchises.name", "aggregated_rating", "aggregated_rating_count"]) expect(bodies[1]).toContain(field);
  });

  it("is due once for a Steam game, and keeps what the store says quietly", async () => {
    const w = web({ store: { 1: entry({ developers: ["Zz Studio", " zz studio ", ""], metacritic: 93 }) } });
    const { db, filler } = await setup(w, { now: NOW });
    const g = await add(db, { title: "Zz full", steamAppId: 1, ...done });
    expect(await filler.due()).toEqual([g.id]);
    expect(await filler.run()).toMatchObject({ checked: 1, filled: 0 });
    expect(await facts(db, g.id)).toEqual({ developers: ["Zz Studio"], series: null, criticScore: 93, criticSource: "metacritic" });
    expect((await get(db, g.id)).genre).toBe("My genre");
    expect(await db.select().from(activity)).toEqual([]);
    expect(await filler.due()).toEqual([]);
  });

  it("takes Steam's developers and Metacritic over IGDB's, and the series from IGDB", async () => {
    const w = web({
      igdb: [
        { id: 1, name: "Zz both", steam: 1, devs: ["Zz IGDB Studio"], collections: ["Zz Saga"], critics: [70, 9] },
        { id: 2, name: "Zz quiet", steam: 2, devs: ["Zz IGDB Studio"], critics: [71.4, 9] },
      ],
      store: { 1: entry({ developers: ["Zz Steam Studio"], metacritic: 90 }), 2: entry() },
    });
    const { db, filler } = await setup(w, { igdb: true, now: NOW });
    const both = await add(db, { title: "Zz both", steamAppId: 1, ...done });
    const quiet = await add(db, { title: "Zz quiet", steamAppId: 2, ...done });
    await filler.run();
    expect(await facts(db, both.id)).toEqual({ developers: ["Zz Steam Studio"], series: ["Zz Saga"], criticScore: 90, criticSource: "metacritic" });
    expect(await facts(db, quiet.id)).toEqual({ developers: ["Zz IGDB Studio"], series: [], criticScore: 71, criticSource: "igdb" });
    // Only IGDB is asked next time (something to fill): Steam's answers stay, IGDB's score is refreshed.
    w.igdb[0]!.critics = [10, 30];
    w.igdb[1]!.critics = [75, 12];
    await db.update(games).set({ hltbMainMin: null });
    const store = calls(w, "appdetails");
    await filler.fillOne(both.id);
    await filler.fillOne(quiet.id);
    expect(calls(w, "appdetails")).toBe(store);
    expect(await facts(db, both.id)).toMatchObject({ developers: ["Zz Steam Studio"], criticScore: 90, criticSource: "metacritic" });
    expect(await facts(db, quiet.id)).toMatchObject({ developers: ["Zz IGDB Studio"], criticScore: 75, criticSource: "igdb" });
    expect((await db.select().from(activity)).filter((a) => /developer|series|critic/i.test(a.summary))).toEqual([]);
  });

  it("replaces old values with fresh answers, and empties what a source lists no longer", async () => {
    const w = web({
      igdb: [{ id: 1, name: "Zz console", devs: ["Zz One"], collections: ["Zz Saga"], critics: [80, 5] }],
      store: { 2: entry({ developers: ["Zz Old"], metacritic: 60 }) },
    });
    const { db, filler } = await setup(w, { igdb: true, now: NOW });
    const console_ = await add(db, { title: "Zz console", igdbId: 1, notOnSteam: true });
    const pc = await add(db, { title: "Zz pc", steamAppId: 2, releaseYear: 2020 });
    await filler.fillOne(console_.id);
    await filler.fillOne(pc.id);
    expect(await facts(db, console_.id)).toEqual({ developers: ["Zz One"], series: ["Zz Saga"], criticScore: 80, criticSource: "igdb" });
    expect(await facts(db, pc.id)).toMatchObject({ developers: ["Zz Old"], criticScore: 60, criticSource: "metacritic" });

    w.igdb[0] = { id: 1, name: "Zz console" };
    w.store[2] = entry();
    await db.update(games).set({ releaseYear: null, releaseDate: null, series: null });
    await filler.fillOne(console_.id);
    await filler.fillOne(pc.id);
    expect(await facts(db, console_.id)).toEqual({ developers: [], series: [], criticScore: null, criticSource: null });
    // Steam now has no score: the old Metacritic one goes. Its empty developer list can't be told from IGDB's say, so that stays.
    expect(await facts(db, pc.id)).toMatchObject({ developers: ["Zz Old"], criticScore: null, criticSource: null });
  });

  it("changes nothing without an answer, and keeps an IGDB score when IGDB was not asked", async () => {
    const before = { developers: ["Zz Kept"], series: ["Zz Saga"], criticScore: 77, criticSource: "igdb" as const };
    const w = web({ fail: { host: "store.steampowered.com", status: 503 } });
    const { db, filler } = await setup(w, { now: NOW });
    const g = await add(db, { title: "Zz busy", steamAppId: 1, ...done, ...before, steamExtrasCheckedAt: null });
    await expect(filler.fillOne(g.id)).rejects.toBeInstanceOf(DetailsBusyError);
    expect(await facts(db, g.id)).toEqual(before);
    w.fail = undefined; // the store no longer has it
    await filler.fillOne(g.id);
    expect(await facts(db, g.id)).toEqual(before);
    w.store[1] = entry(); // it answers, with no score and no developers
    await db.update(games).set({ steamExtrasCheckedAt: null });
    await filler.fillOne(g.id);
    expect(await facts(db, g.id)).toEqual(before);
  });

  it("never stays due: Steam gone, no match, and games that are not on Steam", async () => {
    const w = web({ igdb: [{ id: 1, name: "Zz console", devs: ["Zz One"] }], search: { "Zz console": [1], "Zz nowhere": [] } });
    const { db, filler } = await setup(w, { igdb: true, now: NOW });
    const gone = await add(db, { title: "Zz gone", steamAppId: 9, ...done });
    const nowhere = await add(db, { title: "Zz nowhere", notOnSteam: true, ...done });
    const console_ = await add(db, { title: "Zz console", notOnSteam: true, ...done });
    const missingId = await add(db, { title: "Zz deleted at IGDB", igdbId: 44, notOnSteam: true, ...done });
    expect(await filler.due()).toHaveLength(4);
    await filler.run();
    expect(await facts(db, gone.id)).toEqual({ ...NONE, developers: [], series: [] });
    expect(await facts(db, nowhere.id)).toEqual({ ...NONE, series: [] });
    expect(await facts(db, console_.id)).toEqual({ ...NONE, developers: ["Zz One"], series: [] });
    expect(await facts(db, missingId.id)).toEqual({ ...NONE, series: [] });
    expect(await filler.due()).toEqual([]);
    const asked = w.requests.length;
    for (const days of [2, 30]) {
      const next = new DetailsFiller(db, { igdb: new IgdbClient({ clientId: "id", clientSecret: "secret" }, { fetch: fetcher(w), gaps: { "*": 0 } }), fetch: fetcher(w), gaps: { "*": 0 }, now: () => later(days) });
      expect(await next.due()).toEqual([]);
    }
    expect(w.requests.length).toBe(asked);
  });

  it("waits for a series only while IGDB is set up and its keys work", async () => {
    // No keys: not due.
    const off = await setup(web(), { now: NOW });
    await add(off.db, { title: "Zz no keys", notOnSteam: true, ...done });
    expect(await off.filler.due()).toEqual([]);

    // Keys Twitch refuses: tried once, then left alone for every game.
    const w = web({ fail: { host: "id.twitch.tv", status: 401 }, store: { 1: entry({ developers: ["Zz"] }) } });
    const broken = await setup(w, { igdb: true, now: NOW });
    const a = await add(broken.db, { title: "Zz one", notOnSteam: true, ...done });
    const b = await add(broken.db, { title: "Zz two", steamAppId: 1, ...done });
    expect((await broken.filler.due()).sort()).toEqual([a.id, b.id].sort());
    expect(await broken.filler.run()).toMatchObject({ checked: 2, stoppedBecause: null });
    expect(calls(w, "twitch")).toBe(1);
    expect(await broken.filler.due()).toEqual([]);
    expect(await facts(broken.db, a.id)).toEqual(NONE);
    expect(await facts(broken.db, b.id)).toMatchObject({ developers: ["Zz"], series: null });
    // New keys: due again.
    broken.filler.setIgdb(new IgdbClient({ clientId: "id", clientSecret: "new" }, { fetch: fetcher(web()), gaps: { "*": 0 } }));
    expect((await broken.filler.due()).sort()).toEqual([a.id, b.id].sort());
  });

  it("does not ask again and again for a game IGDB fails on", async () => {
    const w = web({ fail: { host: "api.igdb.com", status: 400 } });
    const { db, filler } = await setup(w, { igdb: true, now: NOW });
    await add(db, { title: "Zz odd", notOnSteam: true, ...done });
    expect(await filler.run()).toMatchObject({ checked: 1 });
    expect(await filler.due()).toEqual([]);
  });

  it("looks nothing up when lookups are off", async () => {
    const w = web({ store: { 1: entry({ developers: ["Zz"] }) } });
    const off = await setup(w, { igdb: true, enabled: false, now: NOW });
    await add(off.db, { title: "Zz off", steamAppId: 1, ...done });
    await off.filler.run();
    const on = await setup(w, { igdb: true, now: NOW });
    await add(on.db, { title: "Zz setting off", steamAppId: 1, ...done });
    await saveSettings(on.db, { details: { autoFill: false } }, "ui");
    await on.filler.run();
    expect(w.requests).toEqual([]);
  });

  it("can't be set by hand and stays out of the table views", async () => {
    const t = await testApp();
    handles.push({ db: t.db, close: t.close } as DbHandle);
    const hdr = { "x-gt-client": "1" };
    const sent = { developers: ["Mine"], series: ["Mine"], criticScore: 100, criticSource: "igdb" };
    const made = await json(await t.api("/api/games", { method: "POST", json: { title: "Zz by hand", ...sent }, headers: hdr }));
    expect(made.result).toMatchObject(NONE);
    const id = made.result.id as number;
    const edit = await json(await t.api(`/api/games/${id}`, { method: "PATCH", json: { notes: "x", ...sent }, headers: hdr }));
    expect(edit.result).toMatchObject(NONE);
    await t.db.update(games).set({ developers: ["Zz Studio"], series: ["Zz Saga"], criticScore: 93, criticSource: "metacritic" }).where(eq(games.id, id));
    expect((await json(await t.api(`/api/games/${id}`))).game).toMatchObject({ developers: ["Zz Studio"], series: ["Zz Saga"], criticScore: 93, criticSource: "metacritic" });
    await undo(t.db, edit.activityId, "ui");
    expect(await get(t.db, id)).toMatchObject({ developers: ["Zz Studio"], criticScore: 93 });
    const view = await json(await t.api("/api/views/backlog"));
    for (const key of Object.keys(NONE)) expect(view.rows[0].game).not.toHaveProperty(key);
  });

  it("round-trips through backup, old backups load, and the database refuses other values", async () => {
    const h = await testDb();
    handles.push(h);
    await add(h.db, { title: "Zz a", developers: ["Zz Studio"], series: ["Zz Saga"], criticScore: 93, criticSource: "metacritic" });
    await add(h.db, { title: "Zz b", developers: [], series: [] });
    await add(h.db, { title: "Zz c" });
    const backup = JSON.parse(JSON.stringify(await exportBackup(h.db)));
    const read = async (db: Db) => (await exportBackup(db)).games.map((g) => [g.developers, g.series, g.criticScore, g.criticSource]);
    const t2 = await testDb();
    handles.push(t2);
    await restoreBackup(t2.db, backup, "ui");
    expect(await read(t2.db)).toEqual([[["Zz Studio"], ["Zz Saga"], 93, "metacritic"], [[], [], null, null], [null, null, null, null]]);
    for (const g of backup.games) for (const key of Object.keys(NONE)) delete g[key];
    const t3 = await testDb();
    handles.push(t3);
    await restoreBackup(t3.db, backup, "ui");
    expect(await read(t3.db)).toEqual(Array(3).fill([null, null, null, null]));
    await expect(add(h.db, { title: "Zz high", criticScore: 101 })).rejects.toThrow();
    await expect(add(h.db, { title: "Zz source", criticSource: "other" as "igdb" })).rejects.toThrow();
  });

  it("the migration adds four nullable columns to a database that already has games", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "gt-migrate-"));
    try {
      await cp(migrationsFolder(), dir, { recursive: true });
      const file = path.join(dir, "meta/_journal.json");
      const journal = JSON.parse(await readFile(file, "utf8")) as { entries: { tag: string }[] };
      const before = journal.entries.slice(0, journal.entries.findIndex((e) => e.tag === "0029_related_critic"));
      expect(before.at(-1)!.tag).toBe("0028_run_notes");
      await writeFile(file, JSON.stringify({ ...journal, entries: before }));
      const env = process.env.MIGRATIONS_DIR;
      process.env.MIGRATIONS_DIR = dir;
      const h = await connectPglite().finally(() => {
        if (env === undefined) delete process.env.MIGRATIONS_DIR;
        else process.env.MIGRATIONS_DIR = env;
      });
      handles.push(h);
      await h.db.execute(sql`insert into games (title, title_key, genre, genres) values ('Zz old', 'zz old', 'Puzzle', '{Puzzle}')`);
      await migrate(h.db as unknown as Parameters<typeof migrate>[0], { migrationsFolder: migrationsFolder() });
      const [row] = await h.db.select().from(games);
      expect(row).toMatchObject({ title: "Zz old", genre: "Puzzle", genres: ["Puzzle"], ...NONE });
      const columns = await h.db.execute(sql`select column_name, is_nullable, column_default from information_schema.columns where table_name = 'games' and column_name in ('developers', 'series', 'critic_score', 'critic_source')`);
      const rows = (columns as unknown as { rows: { is_nullable: string; column_default: string | null }[] }).rows;
      expect(rows).toHaveLength(4);
      for (const c of rows) expect(c).toMatchObject({ is_nullable: "YES", column_default: null });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("a release date that moves", () => {
  const NOW = new Date("2026-12-15T12:00:00Z");
  const day = (date: string) => steamEntry({ date, soon: true, genres: ["Action"] });
  const lines = async (db: Db) => (await db.select().from(activity).orderBy(asc(activity.id))).map((a) => a.summary);
  /** An upcoming game as its first lookup left it. */
  const coming = (db: Db, over: Partial<typeof games.$inferInsert> = {}) =>
    add(db, { title: "Zz coming", steamAppId: 5, releaseYear: 2027, releaseDate: "2027-03-12", genre: "Action", hltbMainMin: 60, steamExtrasCheckedAt: NOW, detailsCheckedAt: NOW, ...over });

  it("follows the store to a new day, year and all, with one line that can be undone", async () => {
    const w = web({ store: { 5: day("4 Jun, 2027") } });
    const { db, filler } = await setup(w, { now: NOW });
    const g = await coming(db, { releaseNotifiedAt: NOW });
    const r = await filler.fillOne(g.id);
    expect(r.filled).toEqual(["releaseDate"]);
    expect(await get(db, g.id)).toMatchObject({ releaseDate: "2027-06-04", releaseYear: 2027, releaseNotifiedAt: null });
    expect(await lines(db)).toEqual(["Release date of Zz coming moved from 12 Mar 2027 to 4 Jun 2027"]);
    // Nothing more while the date stays
    expect((await filler.fillOne(g.id)).activityId).toBeNull();

    w.store[5] = day("3 Feb, 2028");
    const again = await filler.fillOne(g.id);
    expect(await get(db, g.id)).toMatchObject({ releaseDate: "2028-02-03", releaseYear: 2028 });
    // Undo means "not this": the date goes back and stays.
    await undo(db, again.activityId!, "ui");
    expect(await get(db, g.id)).toMatchObject({ releaseDate: "2027-06-04", releaseYear: 2027 });
    expect((await get(db, g.id)).detailsSkip.sort()).toEqual(["releaseDate", "releaseYear"]);
    await filler.fillOne(g.id, "ui", { manual: true });
    expect((await get(db, g.id)).releaseDate).toBe("2027-06-04");
  });

  it("is due again a day later, and tells the calendar and the launch day about the new date only", async () => {
    let now = NOW;
    const h = await testDb();
    handles.push(h);
    const filler = new DetailsFiller(h.db, { fetch: fetcher(web({ store: { 5: day("4 Jun, 2027") } })), gaps: { "*": 0 }, now: () => now, timeZone: "UTC" });
    const g = await coming(h.db, { genres: [], developers: [] });
    now = new Date("2026-12-17T12:00:00Z");
    expect(await filler.due()).toEqual([g.id]);
    expect(await filler.run()).toMatchObject({ checked: 1, filled: 1 });
    expect((await listCalendarReleases(h.db, "2026-12-17")).map((r) => r.releaseDate)).toEqual(["2027-06-04"]);
    const sent: unknown[] = [];
    const notifier = { notify: async (n: unknown) => void sent.push(n) } as unknown as Notifier;
    expect(await notifyReleases(h.db, notifier, "2027-03-12")).toBe(0);
    expect(await notifyReleases(h.db, notifier, "2027-06-04")).toBe(1);
    expect(sent).toMatchObject([{ title: "Zz coming is out today" }]);
  });

  it("keeps the date it has for anything vaguer, out already, or marked to be left alone", async () => {
    const cases: [string, Partial<typeof games.$inferInsert>, string][] = [
      ["a quarter", {}, "Q3 2027"],
      ["a month", {}, "Jun 2027"],
      ["a year", {}, "2028"],
      ["no date yet", {}, "Coming soon"],
      ["out already", { releaseDate: "2025-03-12", releaseYear: 2025, steamExtrasCheckedAt: null }, "4 Jun, 2027"],
      ["out today", { releaseDate: "2026-12-15", releaseYear: 2026 }, "4 Jun, 2027"],
      ["left alone", { detailsSkip: ["releaseDate"] }, "4 Jun, 2027"],
    ];
    for (const [name, over, said] of cases) {
      const { db, filler } = await setup(web({ store: { 5: day(said) } }), { now: NOW });
      const g = await coming(db, over);
      await filler.fillOne(g.id, "ui", { manual: true });
      expect([name, (await get(db, g.id)).releaseDate]).toEqual([name, g.releaseDate]);
      expect([name, await lines(db)]).toEqual([name, []]);
    }
  });

  it("moves only the date when the year was cleared, and names what else it filled", async () => {
    const { db, filler } = await setup(web({ store: { 5: day("3 Feb, 2028") } }), { now: NOW });
    const g = await coming(db, { releaseYear: null, detailsSkip: ["releaseYear"], genre: null });
    await filler.fillOne(g.id);
    expect(await get(db, g.id)).toMatchObject({ releaseDate: "2028-02-03", releaseYear: null, genre: "Action" });
    expect(await lines(db)).toEqual(["Release date of Zz coming moved from 12 Mar 2027 to 3 Feb 2028; filled in genre"]);
  });

  it("keeps a year that said something else than the date did", async () => {
    const { db, filler } = await setup(web({ store: { 5: day("3 Feb, 2028") } }), { now: NOW });
    const g = await coming(db, { releaseYear: 2029 });
    await filler.fillOne(g.id);
    expect(await get(db, g.id)).toMatchObject({ releaseDate: "2028-02-03", releaseYear: 2029 });
  });

  it("takes IGDB's day before Steam's, but not a date of IGDB's that only stands for a year or a quarter", async () => {
    const after = async (igdb: Partial<RawIgdb>, said: string) => {
      const w = web({ igdb: [{ id: 9, name: "Zz coming", ...igdb }], store: { 5: day(said) } });
      const { db, filler } = await setup(w, { igdb: true, now: NOW });
      // Every field filled: IGDB is asked all the same, as the date can still move.
      const g = await coming(db, { igdbId: 9, series: [], hltbExtraMin: 60, hltb100Min: 60 });
      await filler.fillOne(g.id);
      return (await get(db, g.id)).releaseDate;
    };
    expect(await after({ date: "2027-07-01" }, "4 Jun, 2027")).toBe("2027-07-01");
    expect(await after({ date: "2027-07-01", human: "Jul 01, 2027" }, "Coming soon")).toBe("2027-07-01");
    expect(await after({ date: "2027-12-31", human: "2027" }, "4 Jun, 2027")).toBe("2027-06-04");
    expect(await after({ date: "2027-12-31", human: "2027" }, "2027")).toBe("2027-03-12");
    expect(await after({ date: "2027-09-30", human: "Q3 2027" }, "Coming soon")).toBe("2027-03-12");
    expect(await after({}, "4 Jun, 2027")).toBe("2027-06-04");
  });

  it("does not let Steam's date take over while IGDB, which knows the game, cannot be asked", async () => {
    const w = web({ store: { 5: day("4 Jun, 2027") }, fail: { host: "api.igdb.com", status: 400 } });
    const { db, filler } = await setup(w, { igdb: true, now: NOW });
    const g = await coming(db, { igdbId: 9 });
    await filler.fillOne(g.id);
    expect((await get(db, g.id)).releaseDate).toBe("2027-03-12");
  });

  it("leaves the date alone after you type another year", async () => {
    const t = await testApp();
    handles.push({ db: t.db, close: t.close } as DbHandle);
    const patch = async (releaseYear: number) => {
      const g = (await json(await t.api("/api/games", { method: "POST", json: { title: `Zz typed ${releaseYear}` } }))).result;
      await t.db.update(games).set({ releaseYear: 2027, releaseDate: "2027-03-12" }).where(eq(games.id, g.id));
      await t.api(`/api/games/${g.id}`, { method: "PATCH", json: { releaseYear } });
      return (await get(t.db, g.id)).detailsSkip;
    };
    expect(await patch(2028)).toEqual(["releaseDate"]);
    expect(await patch(2027)).toEqual([]);
  });
});

describe("leaving early access", () => {
  const NOW = new Date("2026-12-15T12:00:00Z");
  const early = (on: boolean) => steamEntry({ date: "1 Mar, 2025", genres: on ? ["Action", "Early Access"] : ["Action"], genreIds: on ? [1, 70] : [1] });
  /** A released early access game, looked up `days` ago. */
  const inEarlyAccess = (db: Db, days: number, over: Partial<typeof games.$inferInsert> = {}) => {
    const then = new Date(NOW.getTime() - days * 86_400_000);
    return add(db, { title: "Zz early", steamAppId: 6, releaseYear: 2025, releaseDate: "2025-03-01", genre: "Action", hltbMainMin: 60, genres: ["Action"], developers: [], earlyAccess: true, steamExtrasCheckedAt: then, detailsCheckedAt: then, ...over });
  };
  const lines = async (db: Db) => (await db.select().from(activity)).map((a) => [a.action, a.summary, a.undo]);

  it("is read again weekly, and the flag clears with one line", async () => {
    const w = web({ store: { 6: early(true) } });
    const { db, filler } = await setup(w, { now: NOW });
    const fresh = await inEarlyAccess(db, 6, { title: "Zz recent" });
    await filler.fillOne(fresh.id);
    expect(w.requests).toEqual([]); // under a week: not read
    const g = await inEarlyAccess(db, 8);
    expect(await filler.due()).toEqual([g.id]);
    // Still in early access: nothing to say, and not due again for a week.
    expect(await filler.run()).toMatchObject({ checked: 1, filled: 0 });
    expect(await get(db, g.id)).toMatchObject({ earlyAccess: true, steamExtrasCheckedAt: NOW });
    expect(await filler.due()).toEqual([]);

    w.store[6] = early(false);
    await db.update(games).set({ steamExtrasCheckedAt: new Date("2026-12-07T12:00:00Z") }).where(eq(games.id, g.id));
    expect(await filler.due()).toEqual([g.id]);
    await filler.run();
    expect((await get(db, g.id)).earlyAccess).toBe(false);
    expect(await lines(db)).toEqual([["details.earlyAccess", "Zz early left early access", null]]);
    await filler.fillOne(g.id);
    expect(await lines(db)).toHaveLength(1);
    expect(await filler.due()).toEqual([]);
  });

  it("keeps the flag when the store no longer answers about the game", async () => {
    const { db, filler } = await setup(web(), { now: NOW });
    const g = await inEarlyAccess(db, 8);
    await filler.fillOne(g.id);
    expect((await get(db, g.id)).earlyAccess).toBe(true);
    expect(await lines(db)).toEqual([]);
    expect(await filler.due()).toEqual([]);
  });
});

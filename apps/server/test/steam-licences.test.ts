/** Purchase dates from Steam's licences page. Made-up games and pages only; "today" is 2026-12-12. */
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, completions, games, playSessions, playthroughs, steamWishlistItems } from "../src/db/schema.ts";
import { LicenceIndex } from "../src/import/steam-licences.ts";
import { testApp } from "./app-helpers.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
type T = Awaited<ReturnType<typeof testApp>>;
const body = async <B = any>(r: Response) => (await r.json()) as B;

const index = (...list: (string | { title: string; releaseYear?: number; steamAppId?: number; platform?: string })[]) =>
  new LicenceIndex(list.map((g, i) => ({ id: i + 1, releaseYear: null, steamAppId: null, platform: null, ...(typeof g === "string" ? { title: g } : g) })));

describe("matching a licence to a tracked game", () => {
  it("takes exact and edition matches, ignoring marks and box wording", () => {
    const i = index("Harbour II", "Orchard: The Lost Keys");
    expect(i.find("Harbour 2")).toEqual({ gameId: 1, how: "exact" });
    expect(i.find("Harbour II® - Ultimate Edition")).toEqual({ gameId: 1, how: "edition" });
    expect(i.find("Orchard: The Lost Keys - Retail - [Digital] (RoW)")).toEqual({ gameId: 2, how: "exact" });
    expect(i.find("Orchard - The Lost Keys Steam Store and Retail Key")).toEqual({ gameId: 2, how: "exact" });
    expect(i.find("Harbour 2 - Day 1 Steelbook Edition - [Physical] (RoW)")).toEqual({ gameId: 1, how: "exact" });
  });

  it("never matches one numbered game to another", () => {
    const i = index("Harbour", "Harbour 2", "Harbour 3");
    expect(i.find("Harbour 2")).toEqual({ gameId: 2, how: "exact" });
    expect(i.find("Harbour™ 3")).toEqual({ gameId: 3, how: "exact" });
    expect(i.find("Harbour 4")).toEqual({ reason: "none" });
    expect(index("Harbour").find("Harbour 2: Legacy Edition")).toEqual({ reason: "none" });
    expect(index("Harbour 2").find("Harbour: Legacy Edition")).toEqual({ reason: "none" });
  });

  it("never matches a remake to the original", () => {
    expect(index("Sunken Vale VII").find("SUNKEN VALE VII REMAKE")).toEqual({ reason: "none" });
    expect(index("Sunken Vale VII").find("Sunken Vale VII - Remake")).toEqual({ reason: "none" });
    expect(index("Sunken Vale VII Remake").find("SUNKEN VALE VII")).toEqual({ reason: "none" });
    expect(index({ title: "Dead Harbour", releaseYear: 2023 }).find("Dead Harbour (2008)")).toEqual({ reason: "none" });
    expect(index({ title: "Dead Harbour (2008)" }, { title: "Dead Harbour (2023)" }).find("Dead Harbour (2008)")).toEqual({ gameId: 1, how: "exact" });
  });

  it("does not let the platform choose between an original and a remake of one name", () => {
    const i = index({ title: "Dead Harbour", releaseYear: 2008, steamAppId: 5, platform: "PC" }, { title: "Dead Harbour", releaseYear: 2023, platform: "PC" });
    expect(i.find("Dead Harbour")).toEqual({ gameId: 1, how: "weak" });
    expect(i.find("Dead Harbour: Legacy Edition")).toEqual({ gameId: 1, how: "weak" });
    expect(i.find("Dead Harbour (2023)")).toEqual({ gameId: 2, how: "exact" });
  });

  it("preselects an edition match only when one tracked title fits", () => {
    const i = index("Harbour", "Harbour Remastered");
    expect(i.find("Harbour: Legacy Edition")).toEqual({ gameId: 1, how: "weak" });
    expect(index("Harbour").find("Harbour: Legacy Edition")).toEqual({ gameId: 1, how: "edition" });
    expect(index("Harbour Remastered").find("Harbour")).toEqual({ gameId: 1, how: "edition" });
  });

  it("leaves add-ons and bundles unmatched, and marks a subtitle as weak", () => {
    const i = index("Harbour 3", "Orchard");
    expect(i.find("Harbour 3 - Season Pass")).toEqual({ reason: "add-on" });
    expect(i.find("Harbour 3 Soundtrack")).toEqual({ reason: "add-on" });
    expect(i.find("Harbour 3 & Dark Docks")).toEqual({ reason: "none" });
    expect(i.find("Orchard Complete Collection")).toEqual({ reason: "none" });
    expect(i.find("Harbour 3: Night Tide")).toEqual({ gameId: 1, how: "weak" });
  });

  it("picks the Steam or PC copy of a title tracked twice", () => {
    expect(index({ title: "Orchard", platform: "Switch" }, { title: "Orchard", platform: "PC" }).find("Orchard")).toEqual({ gameId: 2, how: "exact" });
    expect(index({ title: "Orchard", platform: "PC" }, { title: "Orchard", platform: "PC", steamAppId: 5 }).find("Orchard")).toEqual({ gameId: 2, how: "exact" });
    expect(index({ title: "Orchard", platform: "Switch" }, { title: "Orchard", platform: "PS5" }).find("Orchard")).toEqual({ gameId: 1, how: "weak" });
  });
});

describe("preview and apply", () => {
  let t: T;
  const ids: Record<string, number> = {};
  const add = async (title: string, extra: object = {}) => (ids[title] = (await body(await t.api("/api/games", { method: "POST", json: { title, ...extra } }))).result.id);
  const preview = async (text: string, dateOrder?: string) => body(await t.api("/api/import/steam-licences/preview", { method: "POST", json: { text, dateOrder } }));
  const apply = (items: object[]) => t.api("/api/import/steam-licences/apply", { method: "POST", json: { items } });
  const snapshot = async () => ({
    games: await t.db.select().from(games).orderBy(asc(games.id)),
    runs: await t.db.select().from(playthroughs).orderBy(asc(playthroughs.id)),
    sessions: await t.db.select().from(playSessions).orderBy(asc(playSessions.id)),
    log: await t.db.select().from(activity).orderBy(asc(activity.id)),
  });
  const addedOn = async () => Object.fromEntries((await t.db.select().from(games)).map((g) => [g.title, g.addedOn]));

  const PAGE = [
    "Date\tItem\tSteamDB\tAcquisition Method",
    "5 Dec, 2026\tClockwork Orchard - Deluxe Edition\tSearch\tSteam Store",
    "3 Mar, 2024\tHarbour Lights\tSearch\tRetail",
    "2 Feb, 2024\tHarbour Lights - Season Pass\tSearch\tSteam Store",
    "1 Jan, 2024\tHarbour Lights: Legacy Edition\tSearch\tSteam Store",
    "4 Apr, 2025\tPocket Forge\tSearch\tSteam Store",
    "6 Jun, 2025\tRemoveMoss Garden\t55\tComplimentary",
    "7 Jul, 2025\tRemoveMoss Garden Demo\t56\tComplimentary",
    "8 Aug, 2025\tNobody Tracks This\tSearch\tSteam Store",
  ].join("\n");

  beforeAll(async () => {
    t = await testApp();
    await add("Clockwork Orchard", { addedOn: "2026-01-01" });
    await add("Harbour Lights", { addedOn: "2025-05-05", platform: "PC" });
    await add("Pocket Forge");
    await add("Moss Garden", { addedOn: "2026-02-02", owned: false });
    // Played before the licence date: not ticked, even though the current date is later.
    await t.api(`/api/games/${ids["Moss Garden"]}/start`, { method: "POST", json: { target: "Main", startedOn: "2025-03-03" } });
  });
  afterAll(async () => t.close());

  it("previews without writing anything", async () => {
    const before = await snapshot();
    const p = await preview(PAGE);
    expect(await snapshot()).toEqual(before);
    expect(p).toMatchObject({ needsDateOrder: null, read: 8, ignoredLines: 0 });
    const by = Object.fromEntries(p.matches.map((m: any) => [p.games.find((g: any) => g.id === m.gameId).title, m]));
    // The earliest licence that isn't an add-on.
    expect(by["Harbour Lights"]).toMatchObject({ date: "2024-01-01", how: "edition", others: 1, check: "ok", selected: true });
    expect(by["Clockwork Orchard"]).toMatchObject({ date: "2026-12-05", how: "edition", check: "after-added", selected: false });
    expect(by["Pocket Forge"]).toMatchObject({ date: "2025-04-04", how: "exact", check: "ok", selected: true });
    expect(by["Moss Garden"]).toMatchObject({ date: "2025-06-06", how: "exact", check: "after-play", selected: false });
    expect(p.games.find((g: any) => g.title === "Moss Garden")).toMatchObject({ owned: false, addedOn: "2026-02-02", firstPlayedOn: "2025-03-03" });
    expect(p.unmatched).toEqual([
      { name: "Harbour Lights - Season Pass", date: "2024-02-02", reason: "add-on" },
      { name: "Nobody Tracks This", date: "2025-08-08", reason: "none" },
    ]);
    expect(p.skipped).toEqual([{ name: "Moss Garden Demo", date: "2025-07-07", why: "demo" }]);
  });

  it("asks for the order of numeric dates", async () => {
    const text = "03/04/2025\tPocket Forge\tSteam Store";
    expect(await preview(text)).toMatchObject({ needsDateOrder: "03/04/2025", matches: [] });
    expect((await preview(text, "dmy")).matches[0]).toMatchObject({ date: "2025-04-03" });
    expect((await preview(text, "mdy")).matches[0]).toMatchObject({ date: "2025-03-04" });
  });

  it("changes only the date, as one change with one Undo, and keeps no pasted text", async () => {
    const before = await snapshot();
    const r = await body(await apply([{ gameId: ids["Harbour Lights"], date: "2024-01-01" }, { gameId: ids["Pocket Forge"], date: "2025-04-04" }]));
    expect(r).toEqual({ result: { updated: 2, unchanged: 0, added: [] }, activityId: expect.any(Number) });
    const after = await snapshot();
    expect(await addedOn()).toMatchObject({ "Harbour Lights": "2024-01-01", "Pocket Forge": "2025-04-04", "Clockwork Orchard": "2026-01-01" });
    const strip = (list: any[]) => list.map(({ addedOn: _a, updatedAt: _u, ...g }) => g);
    expect(strip(after.games)).toEqual(strip(before.games));
    expect(after.runs).toEqual(before.runs);
    expect(after.sessions).toEqual(before.sessions);

    expect(after.log).toHaveLength(before.log.length + 1);
    const entry = after.log.at(-1)!;
    expect(entry.action).toBe("game.purchaseDates");
    expect(entry.summary).toBe('Set "Got it on" from Steam purchase dates for 2 games');
    const ops = (entry.undo as { ops: any[] }).ops;
    expect(ops).toEqual([
      { op: "update", table: "games", id: ids["Harbour Lights"], values: { addedOn: "2025-05-05" } },
      { op: "update", table: "games", id: ids["Pocket Forge"], values: { addedOn: null } },
    ]);
    expect(JSON.stringify(after.log)).not.toContain("Legacy Edition");

    // Pasting again: already set, and applying those rows records nothing.
    const again = await preview(PAGE);
    expect(again.matches.filter((m: any) => m.check === "already").map((m: any) => m.selected)).toEqual([false, false]);
    expect(await body(await apply([{ gameId: ids["Pocket Forge"], date: "2025-04-04" }]))).toEqual({ result: { updated: 0, unchanged: 1, added: [] }, activityId: null });

    expect((await t.api(`/api/activity/${r.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await addedOn()).toMatchObject({ "Harbour Lights": "2025-05-05", "Pocket Forge": null });
  });

  it("does not let Undo overwrite a date edited afterwards", async () => {
    const r = await body(await apply([{ gameId: ids["Harbour Lights"], date: "2024-01-01" }, { gameId: ids["Pocket Forge"], date: "2025-04-04" }]));
    await t.api(`/api/games/${ids["Pocket Forge"]}`, { method: "PATCH", json: { addedOn: "2023-09-09" } });
    const undo = await t.api(`/api/activity/${r.activityId}/undo`, { method: "POST" });
    expect(undo.status).toBe(409);
    expect((await body(undo)).error.message).toContain("later change");
    expect(await addedOn()).toMatchObject({ "Harbour Lights": "2024-01-01", "Pocket Forge": "2023-09-09" });
  });

  it("checks every item and changes nothing when one is wrong", async () => {
    const ok = { gameId: ids["Clockwork Orchard"], date: "2020-01-01" };
    const before = await snapshot();
    for (const [items, status] of [
      [[ok, { gameId: ids["Pocket Forge"], date: "2026-12-13" }], 400],
      [[ok, { gameId: ids["Pocket Forge"], date: "2026-02-30" }], 400],
      [[ok, { ...ok, date: "2019-01-01" }], 400],
      [[ok, { gameId: 999_999, date: "2020-01-01" }], 404],
      [[ok, { gameId: 9_999_999_999, date: "2020-01-01" }], 400],
      [[], 400],
    ] as const) {
      expect((await apply([...items])).status, JSON.stringify(items)).toBe(status);
    }
    expect(await snapshot()).toEqual(before);
  });

  it("refuses text that is too large or has no licences", async () => {
    const send = (text: string) => t.api("/api/import/steam-licences/preview", { method: "POST", json: { text } });
    expect((await send("x".repeat(1_000_001))).status).toBe(400);
    expect((await send("é".repeat(600_000))).status).toBe(400);
    expect((await send("\t".repeat(3_100_000))).status).toBe(413);
    const none = await send("Store\tCommunity\nAbout Steam");
    expect(none.status).toBe(400);
    expect((await body(none)).error.message).toContain("No licences found");
  });
});

describe("the wishlist, and games you don't track", () => {
  let t: T;
  const ids: Record<string, number> = {};
  const add = async (title: string, extra: object = {}) => (ids[title] = (await body(await t.api("/api/games", { method: "POST", json: { title, ...extra } }))).result.id);
  const count = async () => (await t.db.select().from(games)).length;
  const PAGE = [
    "1 Mar, 2026\tZz Wished\tSteam Store",
    "1 Mar, 2026\tZz Synced\tSteam Store",
    "1 Mar, 2026\tZz Edited\tSteam Store",
    "1 Mar, 2026\tZz Nobody Tracks\tSteam Store",
  ].join("\n");

  beforeAll(async () => {
    t = await testApp();
    await add("Zz Wished", { addedOn: "2026-01-01", owned: false });
    // Both came from the Steam wishlist on 1 Jan 2026 and are owned now; one had its date changed since.
    for (const [title, appId, addedOn] of [["Zz Synced", 71, "2026-01-01"], ["Zz Edited", 72, "2026-02-02"]] as const) {
      await add(title, { addedOn });
      await t.db.update(games).set({ steamAppId: appId }).where(eq(games.id, ids[title]!));
      await t.db.insert(steamWishlistItems).values({ appId, title, addedOn: "2026-01-01", state: "added" });
    }
  });
  afterAll(async () => t.close());

  it("unticks a wishlist game and ticks a later date over a wishlist one", async () => {
    const p = await body(await t.api("/api/import/steam-licences/preview", { method: "POST", json: { text: PAGE } }));
    const by = Object.fromEntries(p.matches.map((m: any) => [p.games.find((g: any) => g.id === m.gameId).title, m]));
    expect(by["Zz Wished"]).toMatchObject({ check: "wishlist", selected: false });
    expect(by["Zz Synced"]).toMatchObject({ check: "ok", selected: true });
    expect(by["Zz Edited"]).toMatchObject({ check: "after-added", selected: false });
  });

  it("adds no game when none is chosen: a licence for one you don't track is only listed as not matched", async () => {
    const before = await count();
    const p = await body(await t.api("/api/import/steam-licences/preview", { method: "POST", json: { text: PAGE } }));
    expect(p.unmatched).toEqual([{ name: "Zz Nobody Tracks", date: "2026-03-01", reason: "none" }]);
    expect(await count()).toBe(before);
    const all = p.matches.map((m: any) => ({ gameId: m.gameId, date: m.date }));
    expect((await t.api("/api/import/steam-licences/apply", { method: "POST", json: { items: all } })).status).toBe(200);
    expect(await count()).toBe(before);
  });
});

describe("adding games from the list", () => {
  let t: T;
  let tracked: number;
  const apply = (items: object[], add?: object[]) => t.api("/api/import/steam-licences/apply", { method: "POST", json: { items, add } });
  const undo = (id: number) => t.api(`/api/activity/${id}/undo`, { method: "POST" });
  const snapshot = async () => ({
    games: await t.db.select().from(games).orderBy(asc(games.id)),
    runs: await t.db.select().from(playthroughs).orderBy(asc(playthroughs.id)),
    done: await t.db.select().from(completions).orderBy(asc(completions.id)),
    log: await t.db.select().from(activity).orderBy(asc(activity.id)),
  });
  const byId = async (id: number) => (await t.db.select().from(games).where(eq(games.id, id)))[0]!;
  const later = { title: "Zz Later", date: "2024-03-03", status: "backlog" };
  const now = { title: "Zz Current", date: "2024-04-04", status: "playing", startedOn: "2023-01-01" };
  const done = { title: "Zz Done", date: "2024-05-05", status: "completed", completedOn: "2024-06-06", score: 8, playedMin: "12h 30m" };

  beforeAll(async () => {
    t = await testApp();
    expect((await t.api("/api/settings", { method: "PUT", json: { platforms: ["PC"], defaultPlatform: "PC" } })).status).toBe(200);
    tracked = (await body(await t.api("/api/games", { method: "POST", json: { title: "Zz Tracked", addedOn: "2026-01-01" } }))).result.id;
  });
  afterAll(async () => t.close());

  it("adds to each status with the licence date, the default platform and owned", async () => {
    const r = await body(await apply([], [later, now, done]));
    expect(r).toEqual({ result: { updated: 0, unchanged: 0, added: [expect.any(Number), expect.any(Number), expect.any(Number)] }, activityId: expect.any(Number) });
    const [a, b, c] = r.result.added as [number, number, number];
    const common = { owned: true, platform: "PC", type: "Game", steamAppId: null, origin: "backlog" };
    expect(await byId(a)).toMatchObject({ ...common, title: "Zz Later", status: "backlog", addedOn: "2024-03-03" });
    expect(await byId(b)).toMatchObject({ ...common, title: "Zz Current", status: "playing", addedOn: "2024-04-04" });
    expect(await byId(c)).toMatchObject({ ...common, title: "Zz Done", status: "completed", addedOn: "2024-05-05" });
    const { runs, done: comps, log } = await snapshot();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ gameId: b, active: true, target: "Main", startedOn: "2023-01-01", playedMin: 0 });
    expect(comps).toHaveLength(1);
    expect(comps[0]).toMatchObject({ gameId: c, startedOn: null, completedOn: "2024-06-06", score: 8, playedMin: 750, playthroughId: null });
    expect(log.at(-1)!.summary).toBe("Added 3 games from your Steam licences");

    expect((await undo(r.activityId)).status).toBe(200);
    const after = await snapshot();
    expect(after.games.map((g) => g.id)).toEqual([tracked]);
    expect(after.runs).toEqual([]);
    expect(after.done).toEqual([]);
  });

  it("names one added game, and starts it today when no day is given", async () => {
    for (const [add, words] of [
      [later, "Added Zz Later to your backlog from your Steam licences"],
      [{ ...now, startedOn: undefined }, "Added Zz Current to Now playing from your Steam licences"],
      [done, "Added Zz Done to Completed from your Steam licences"],
    ] as const) {
      const r = await body(await apply([], [add]));
      const s = await snapshot();
      expect(s.log.at(-1)!.summary).toBe(words);
      if (add.status === "playing") expect(s.runs.at(-1)!.startedOn).toBe("2026-12-12");
      expect((await undo(r.activityId)).status).toBe(200);
    }
  });

  it("does dates and additions as one change with one Undo", async () => {
    const before = await snapshot();
    const r = await body(await apply([{ gameId: tracked, date: "2020-02-02" }], [later, done]));
    expect(r.result).toMatchObject({ updated: 1, unchanged: 0 });
    const after = await snapshot();
    expect(after.log).toHaveLength(before.log.length + 1);
    expect(after.log.at(-1)).toMatchObject({ action: "game.purchaseDates", summary: 'Added 2 games from your Steam licences and set "Got it on" for 1 game' });
    expect((await byId(tracked)).addedOn).toBe("2020-02-02");

    expect((await undo(r.activityId)).status).toBe(200);
    const back = await snapshot();
    expect(back.games.map((g) => g.id)).toEqual([tracked]);
    expect(back.done).toEqual([]);
    expect((await byId(tracked)).addedOn).toBe("2026-01-01");
  });

  it("refuses the whole list when one game to add is wrong", async () => {
    const before = await snapshot();
    const date = { gameId: tracked, date: "2020-02-02" };
    for (const [bad, status, words] of [
      [{ ...later, title: "  zz  TRACKED\u00ae " }, 409, "You already track"],
      [{ ...later, title: "ZZ done" }, 400, "twice"],
      [{ ...later, title: "   " }, 400, "needs a title"],
      [{ ...later, date: "2026-12-13" }, 400, "future"],
      [{ ...later, date: "2024-02-30" }, 400, "date"],
      [{ ...now, startedOn: "2026-12-13" }, 400, "future"],
      [{ ...done, title: "Zz Other", completedOn: undefined }, 400, "when you finished"],
      [{ ...done, title: "Zz Other", completedOn: "2026-12-13" }, 400, "future"],
      [{ ...done, title: "Zz Other", startedOn: "2024-07-07" }, 400, "after the finish date"],
      [{ ...done, title: "Zz Other", score: 11 }, 400, ""],
      [{ ...later, status: "wishlist" }, 400, ""],
    ] as const) {
      // The good ones come first, so anything written before the refusal would show.
      const res = await apply([date], [later, done, bad]);
      expect(res.status, JSON.stringify(bad)).toBe(status);
      expect((await body(res)).error.message).toContain(words);
    }
    expect((await apply([], [])).status).toBe(400);
    expect((await apply([])).status).toBe(400);
    expect(await snapshot()).toEqual(before);
  });
});

describe("Steam's console licence list", () => {
  let t: T;
  const ids: Record<string, number> = {};
  const add = async (title: string, extra: object = {}) => (ids[title] = (await body(await t.api("/api/games", { method: "POST", json: { title, platform: "PC", ...extra } }))).result.id);
  const send = (json: object) => t.api("/api/import/steam-licences/preview", { method: "POST", json });
  const app = (appId: number, date: string, active = true) => ({ appId, date, active });
  const snapshot = async () => ({ games: await t.db.select().from(games).orderBy(asc(games.id)), log: await t.db.select().from(activity).orderBy(asc(activity.id)) });
  const byTitle = (p: any) => Object.fromEntries(p.matches.map((m: any) => [p.games.find((g: any) => g.id === m.gameId).title, m]));
  const APPS = [
    app(9100010, "2024-01-01"),
    app(9100020, "2024-02-02"),
    app(9100030, "2024-03-03"),
    app(9100040, "2024-04-04"),
    app(9100050, "2024-05-05", false),
    app(9100070, "2024-07-07"),
    app(9100999, "2024-09-09"),
  ];

  beforeAll(async () => {
    t = await testApp();
    await add("Zz Alder", { steamAppId: 9100010, addedOn: "2026-01-01" });
    // A console game: its Steam app is there for the artwork.
    await add("Zz Birch", { steamAppId: 9100020, platform: "PS5" });
    // One app, two copies: the PC one is the pick.
    await add("Zz Cedar", { steamAppId: 9100030 });
    await add("Zz Cedar Handheld", { steamAppId: 9100030, platform: "Switch" });
    // One app, two that can't be told apart.
    await add("Zz Elm", { steamAppId: 9100040 });
    await add("Zz Elm Again", { steamAppId: 9100040 });
    await add("Zz Fir", { steamAppId: 9100050 });
    await add("Zz Gorse", { steamAppId: 9100060 });
    await add("Zz Holly", { steamAppId: 9100070, platform: "Steam" });
    await add("Zz Ivy");
  });
  afterAll(async () => t.close());

  it("matches by Steam app, leaves doubtful ones unticked and writes nothing", async () => {
    const before = await snapshot();
    const p = await body(await send({ apps: APPS }));
    expect(await snapshot()).toEqual(before);
    expect(p).toMatchObject({ needsDateOrder: null, read: 7, ignoredLines: 0, unmatched: [], skipped: [], notInList: 1, otherApps: 1 });
    const by = byTitle(p);
    expect(Object.keys(by).sort()).toEqual(["Zz Alder", "Zz Birch", "Zz Cedar", "Zz Elm", "Zz Fir", "Zz Holly"]);
    expect(by["Zz Alder"]).toEqual({ gameId: ids["Zz Alder"], date: "2024-01-01", name: null, appId: 9100010, how: "app", others: 0, check: "ok", selected: true });
    expect(by["Zz Birch"]).toMatchObject({ how: "weak", selected: false });
    expect(by["Zz Cedar"]).toMatchObject({ how: "app", selected: true });
    expect(by["Zz Elm"]).toMatchObject({ how: "weak", selected: false });
    expect(by["Zz Fir"]).toMatchObject({ how: "app", inactive: true, check: "ok", selected: false });
    expect(by["Zz Holly"]).toMatchObject({ how: "app", selected: true });
  });

  it("takes the active licence when an app is sent twice", async () => {
    const p = await body(await send({ apps: [app(9100010, "2020-01-01", false), app(9100010, "2022-02-02"), app(9100010, "2023-03-03")] }));
    expect(p.matches).toMatchObject([{ date: "2022-02-02", selected: true }]);
    expect(p.matches[0]).not.toHaveProperty("inactive");
  });

  it("reads the console's text too", async () => {
    const text = [
      "License packageID 9000001:",
      ' - State   : Active (flags 0x200) - Purchased : Thu Oct  2 09:31:10 2025 in "GB", CD Key',
      " - Apps\t: 9100010, 9100999,  (2 in total)",
      " - Depots   : 9100012,  (1 in total)",
    ].join("\n");
    const p = await body(await send({ text }));
    expect(p).toMatchObject({ read: 1, notInList: 8, otherApps: 1 });
    expect(p.matches).toMatchObject([{ gameId: ids["Zz Alder"], date: "2025-10-02", appId: 9100010, how: "app" }]);
    const none = await send({ text: "License packageID 9000001:\n - Apps\t: (0 in total)" });
    expect(none.status).toBe(400);
    expect((await body(none)).error.message).toContain("licences_print");
  });

  it("takes the text or the apps, never both or neither, and only real values", async () => {
    for (const json of [
      { text: "x", apps: APPS },
      {},
      { apps: [] },
      { apps: [app(0, "2024-01-01")] },
      { apps: [app(9100010, "2024-02-30")] },
      { apps: [{ appId: 9100010, date: "2024-01-01" }] },
      { apps: Array.from({ length: 20_001 }, (_, i) => app(i + 1, "2024-01-01")) },
    ]) {
      expect((await send(json)).status, JSON.stringify(json).slice(0, 80)).toBe(400);
    }
    // The largest list still fits under the size limit.
    expect((await send({ apps: Array.from({ length: 20_000 }, (_, i) => app(2_000_000_000 + i, "2024-01-01", false)) })).status).toBe(200);
  });

  it("applies the ticked dates as one change with one Undo", async () => {
    const before = await snapshot();
    const p = await body(await send({ apps: APPS }));
    const items = p.matches.filter((m: any) => m.selected).map((m: any) => ({ gameId: m.gameId, date: m.date }));
    const r = await body(await t.api("/api/import/steam-licences/apply", { method: "POST", json: { items } }));
    expect(r.result).toEqual({ updated: 3, unchanged: 0, added: [] });
    const after = await snapshot();
    expect(after.games.find((g) => g.id === ids["Zz Alder"])!.addedOn).toBe("2024-01-01");
    expect(after.log).toHaveLength(before.log.length + 1);
    expect(JSON.stringify(after.log)).not.toContain("9100010");
    expect((await t.api(`/api/activity/${r.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect((await snapshot()).games.map((g) => [g.id, g.addedOn])).toEqual(before.games.map((g) => [g.id, g.addedOn]));
  });
});

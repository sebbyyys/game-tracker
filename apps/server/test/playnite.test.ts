import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { parsePlaynite, parsePlaytime, sniffDelimiter } from "../src/import/playnite-parse.ts";
import { games } from "../src/db/schema.ts";
import { platformPicks } from "../src/import/playnite.ts";
import { testApp } from "./app-helpers.ts";

const body = async <B = any>(r: Response) => (await r.json()) as B; // eslint-disable-line @typescript-eslint/no-explicit-any
const SAMPLE = readFileSync(new URL("./fixtures/playnite-sample.csv", import.meta.url), "utf8");

describe("Playnite file reading", () => {
  it("matches headers by alias, ignoring case, spaces and punctuation", () => {
    const f = parsePlaynite("TITLE,Library,Game Id,Time Played,Completion Status,Release Year,Platform,Genre,Date Added,Last Played,Colour\nHades,Steam,1145360,3600,Beaten,2020,PC,Action,2021-01-14,2024-03-02,red\n");
    expect(f.mapped).toEqual({
      name: "TITLE",
      source: "Library",
      gameId: "Game Id",
      playtime: "Time Played",
      completion: "Completion Status",
      releaseDate: "Release Year",
      platforms: "Platform",
      genres: "Genre",
      added: "Date Added",
      lastActivity: "Last Played",
    });
    expect(f.ignored).toEqual(["Colour"]);
    expect(f.rows[0]).toMatchObject({ title: "Hades", sources: ["Steam"], gameId: "1145360", playtimeMin: 60, status: "Beaten", releaseYear: 2020, lastActivity: "2024-03-02" });
  });

  it("prefers GameId over a bare ID column and drops Playnite's GUID", () => {
    const f = parsePlaynite("ID,GameId,Name\n0f3e9c4a-1d5b-4b39-a1d2-e77a00000000,42,A\n");
    expect(f.mapped.gameId).toBe("GameId");
    expect(f.rows[0]!.gameId).toBe("42");
    expect(parsePlaynite("Name,Id\nA,0f3e9c4a-1d5b-4b39-a1d2-e77a00000000\n").rows[0]!.gameId).toBeNull();
  });

  it("sniffs comma, semicolon, tab and pipe, and reads quoted cells", () => {
    expect(sniffDelimiter("Name;Source;Playtime")).toBe(";");
    expect(sniffDelimiter("Name\tSource")).toBe("\t");
    expect(sniffDelimiter("Name|Source|Genres")).toBe("|");
    expect(sniffDelimiter('"Name, with comma",Source')).toBe(",");
    const semi = parsePlaynite('﻿Name;Source;Playtime\n"Half-Life; Opposing Force";Steam;3600\n');
    expect(semi.delimiter).toBe(";");
    expect(semi.rows[0]).toMatchObject({ title: "Half-Life; Opposing Force", sources: ["Steam"], playtimeMin: 60 });
    const tab = parsePlaynite("Name\tSource\nA\tGOG\r\nB\tEpic\r\n");
    expect(tab.rows.map((r) => r.title)).toEqual(["A", "B"]);
    expect(parsePlaynite('Name,Notes\n"Multi\nline ""game""",x\n').rows[0]!.title).toBe('Multi line "game"');
  });

  it("reads play time as seconds, minutes, hours or h/m text", () => {
    expect(parsePlaytime("3600", null)).toEqual({ minutes: 60, guessed: "seconds" });
    expect(parsePlaytime("90", "minutes")).toEqual({ minutes: 90, guessed: null });
    expect(parsePlaytime("1.5", "hours")).toEqual({ minutes: 90, guessed: null });
    expect(parsePlaytime("12.5", null)).toEqual({ minutes: 750, guessed: "hours" });
    expect(parsePlaytime("12h 30m", null)?.minutes).toBe(750);
    expect(parsePlaytime("45m", null)?.minutes).toBe(45);
    expect(parsePlaytime("1:30:00", null)?.minutes).toBe(90);
    expect(parsePlaytime("2h 5m 30s", null)?.minutes).toBe(126);
    expect(parsePlaytime("", null)).toBeNull();
    expect(parsePlaytime("lots", null)).toBeNull();
    const unitHeader = parsePlaynite("Name,Playtime (minutes)\nA,90\n");
    expect(unitHeader.rows[0]!.playtimeMin).toBe(90);
    expect(unitHeader.notes[0]).toMatch(/minutes/);
    const bare = parsePlaynite("Name,Playtime\nA,7200\n");
    expect(bare.rows[0]!.playtimeMin).toBe(120);
    expect(bare.notes[0]).toMatch(/seconds/);
  });

  it("reads JSON: an array, a wrapped array, and nested values", () => {
    const rows = [{ Name: "Hades", Source: { Name: "Steam" }, GameId: 1145360, Playtime: 3600, Genres: [{ Name: "Action" }], Hidden: true, CompletionStatus: { Name: "Beaten" }, Platforms: [{ Name: "PC (Windows)" }] }];
    for (const text of [JSON.stringify(rows), JSON.stringify({ games: rows })]) {
      const f = parsePlaynite(text);
      expect(f.format).toBe("json");
      expect(f.rows[0]).toMatchObject({ title: "Hades", sources: ["Steam"], gameId: "1145360", playtimeMin: 60, hidden: true, status: "Beaten", platforms: ["PC (Windows)"] });
    }
    expect(() => parsePlaynite("[1,2")).toThrow(/JSON/);
  });

  it("says what is missing", () => {
    expect(() => parsePlaynite("Foo,Bar\n1,2\n")).toThrow(/No game name column/);
    const f = parsePlaynite("Name,Source\nA,Steam\n,Steam\n");
    expect(f.rows).toHaveLength(1);
    expect(f.blank).toBe(1);
    expect(f.notes.join(" ")).toMatch(/no play time column/);
  });

  it("reads the sample fixture", () => {
    const f = parsePlaynite(SAMPLE);
    expect(f.rows).toHaveLength(15);
    expect(f.rows[0]).toMatchObject({ title: "Hades", playtimeMin: 2700, favorite: true });
    expect(f.rows.find((r) => r.title === "Fortnite")!.hidden).toBe(true);
  });
});

describe("platform suggestions", () => {
  it("uses the most common PC platform, and Xbox Series only if the user has it", () => {
    expect(platformPicks(["Linux", "Linux", "Windows", null], ["Linux", "Windows"])).toMatchObject({ pc: "Linux", xbox: null });
    expect(platformPicks([], ["Linux", "Xbox Series X"])).toMatchObject({ pc: "Linux", xbox: "Xbox Series X" });
  });
});

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
});

async function setup() {
  const t = await testApp();
  close = t.close;
  const add = async (json: object) => (await body(await t.api("/api/games", { method: "POST", json }))).result;
  const preview = async (text: string) => body(await t.api("/api/import/playnite/preview", { method: "POST", json: { text } }));
  const apply = async (rows: object[]) => t.api("/api/import/playnite/apply", { method: "POST", json: { rows } });
  const list = async () => (await body(await t.api("/api/games"))) as { id: number; title: string; status: string; platform: string | null; releaseYear: number | null; steamAppId: number | null; owned: boolean; playedBefore: boolean }[];
  return { ...t, add, preview, apply, list };
}

describe("the example CSV offered for download", () => {
  it("is read whole, with play time in minutes and no ignored column", () => {
    const f = parsePlaynite(readFileSync(new URL("../../web/public/library-example.csv", import.meta.url), "utf8"));
    expect(f.ignored).toEqual([]);
    expect(f.blank).toBe(0);
    expect(f.rows.map((r) => [r.title, r.sources, r.playtimeMin])).toEqual([["Example Adventure", ["Epic"], 95], ["Example Puzzler", ["GOG"], 0], ["Example Racer: Night Tour", ["Other"], 640]]);
  });
});

describe("Playnite import API", () => {
  it("previews the sample: matches, platform suggestions, flags, and changes nothing", async () => {
    const t = await setup();
    const hades = await t.add({ title: "Hades", platform: "Linux", status: "completed" });
    await t.add({ title: "Hollow Knight: Silksong", platform: "Linux" });
    await t.add({ title: "The Witcher 3: Wild Hunt", platform: "Linux" });
    const before = (await t.list()).length;
    const p = await t.preview(SAMPLE);
    expect(p.total).toBe(15);
    expect(p.mapped.name).toBe("Name");
    expect(p.delimiter).toBe("comma");
    expect(p.notes.join(" ")).toMatch(/seconds/);
    const row = (title: string) => p.rows.find((r: { title: string }) => r.title === title);
    expect(row("Hades").match).toMatchObject({ gameId: hades.id, how: "exact" });
    expect(row("Hades").fill).toEqual(["releaseYear"]);
    expect(row("Hades").finishedInPlaynite).toBe(true);
    expect(row("Hades").steamAppId).toBe(1145360);
    expect(row("The Witcher 3: Wild Hunt - Game of the Year Edition").match.how).toBe("edition");
    expect(row("Hollow Knight").match).toBeNull(); // Silksong is a different game
    expect(row("Fortnite").hidden).toBe(true);
    expect(row("Alan Wake 2")).toMatchObject({ playingInPlaynite: true, platform: "Linux", playedBefore: true, steamAppId: null });
    expect(row("Halo: The Master Chief Collection").platform).toBe("Xbox Series X"); // in the default platform list
    expect(row("Celeste")).toMatchObject({ playedBefore: false, playtimeMin: 0 });
    expect(p.libraries.map((l: { name: string }) => l.name)).toContain("Epic");
    expect((await t.list()).length).toBe(before);
  });

  it("suggests Xbox Series X when the tracker has it", async () => {
    const t = await setup();
    await t.add({ title: "Gears 5", platform: "Xbox Series X" });
    await t.add({ title: "Portal", platform: "Linux" });
    const p = await t.preview(SAMPLE);
    expect(p.rows.find((r: { title: string }) => r.title === "Forza Horizon 5").platform).toBe("Xbox Series X");
  });

  it("adds what you tick, sets Steam ids, never duplicates, and is idempotent", async () => {
    const t = await setup();
    const hades = await t.add({ title: "Hades", status: "completed" });
    const rows = [
      { title: "Hollow Knight", steamAppId: 367520, playtimeMin: 1500, action: "backlog", platform: "Linux", releaseYear: 2017 },
      { title: "Celeste", steamAppId: 504230, playtimeMin: 0, action: "backlog", platform: "Linux" },
      { title: "Hades", steamAppId: 1145360, playtimeMin: 2700, action: "backlog", platform: "Linux", releaseYear: 2020 },
      { title: "Alan Wake 2", playtimeMin: 1440, action: "playing" },
      { title: "Stray", playtimeMin: 330, action: "completed", completedOn: "2022-07-24" },
    ];
    const r1 = await t.apply(rows);
    expect(r1.status).toBe(200);
    const m1 = await body(r1);
    expect(m1.result).toEqual({ added: 4, playing: 1, completed: 1, filled: 1, skipped: 0 });
    expect(m1.activityId).toEqual(expect.any(Number));
    const list = await t.list();
    expect(list.filter((g) => g.title === "Hades")).toHaveLength(1);
    expect(list.find((g) => g.title === "Hades")).toMatchObject({ id: hades.id, platform: "Linux", releaseYear: 2020, status: "completed", steamAppId: null });
    expect(list.find((g) => g.title === "Hollow Knight")).toMatchObject({ owned: true, playedBefore: true, steamAppId: 367520, status: "backlog", releaseYear: 2017 });
    expect(list.find((g) => g.title === "Celeste")).toMatchObject({ playedBefore: false, steamAppId: 504230 });
    expect(list.find((g) => g.title === "Alan Wake 2")!.status).toBe("playing");
    const stray = list.find((g) => g.title === "Stray")!;
    expect(stray.status).toBe("completed");
    const detail = await body(await t.api(`/api/games/${stray.id}`));
    expect(detail.completions).toHaveLength(1);
    expect(detail.completions[0]).toMatchObject({ completedOn: "2022-07-24", playedMin: 330 });
    expect(detail.steamPlaytimeMin ?? null).toBeNull();
    const total = list.length;

    // Same file again: nothing is added, linked or filled, and no activity is made.
    const m2 = await body(await t.apply(rows));
    expect(m2.result).toEqual({ added: 0, playing: 0, completed: 0, filled: 0, skipped: 5 });
    expect(m2.activityId).toBeNull();
    expect((await t.list()).length).toBe(total);

    // One undo removes all of it, including the filled fields.
    expect((await t.api(`/api/activity/${m1.activityId}/undo`, { method: "POST" })).status).toBe(200);
    const after = await t.list();
    expect(after.map((g) => g.title)).toEqual(["Hades"]);
    expect(after[0]).toMatchObject({ platform: null, releaseYear: null });
  });

  it("matches by Steam app id and by edition, and drops repeats within one request", async () => {
    const t = await setup();
    const g = await t.add({ title: "Some Renamed Title" });
    await t.db.update(games).set({ steamAppId: 111 }).where(eq(games.id, g.id));
    await t.add({ title: "Disco Elysium" });
    const m = await body(await t.apply([
      { title: "Totally Different Name", steamAppId: 111, playtimeMin: 10, action: "backlog" },
      { title: "Disco Elysium - The Final Cut", playtimeMin: 10, action: "backlog" },
      { title: "New Game", playtimeMin: 10, action: "backlog" },
      { title: "new  game", playtimeMin: 10, action: "backlog" },
    ]));
    expect(m.result).toMatchObject({ added: 1, skipped: 3 });
    expect((await t.list()).map((x) => x.title).sort()).toEqual(["Disco Elysium", "New Game", "Some Renamed Title"]);
  });

  it("merges one game that several libraries list, and flags hidden rows", async () => {
    const t = await setup();
    const p = await t.preview("Name,Source,Playtime,Hidden\nHades,Steam,3600,False\nHades,GOG,1800,False\nSecret,Epic,0,True\n");
    expect(p.total).toBe(2);
    expect(p.rows[0]).toMatchObject({ title: "Hades", sources: ["Steam", "GOG"], playtimeMin: 90 });
    expect(p.rows[1]).toMatchObject({ title: "Secret", hidden: true });
  });

  it("explains bad files", async () => {
    const t = await setup();
    const r = await t.api("/api/import/playnite/preview", { method: "POST", json: { text: "Foo,Bar\n1,2\n" } });
    expect(r.status).toBe(400);
    expect((await body(r)).error.message).toMatch(/No game name column/);
    expect((await t.api("/api/import/playnite/apply", { method: "POST", json: { rows: [] } })).status).toBe(400);
  });
});

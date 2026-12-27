/** "Export everything": the ZIP writer, the CSV files, the backup inside, and what must never be in there. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { csvCell, toCsv } from "../src/activity.ts";
import { exportZip } from "../src/backup/export.ts";
import { exportBackup, restoreBackup, sectionCounts, type BackupFile } from "../src/backup/json.ts";
import { crc32, zipLength, zipStream } from "../src/backup/zip.ts";
import * as schema from "../src/db/schema.ts";
import { addRunNote, createGame, createList, createLookup, deleteGame } from "../src/services/index.ts";
import { testApp, TEST_PASSWORD, TEST_TOKEN } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

const CSV_NAMES = ["games.csv", "runs.csv", "play-sessions.csv", "completions.csv", "achievements.csv", "wishlist.csv", "run-notes.csv", "lists.csv"];
const BACKUP_NAME = "game-tracker-backup-2026-12-12.json";

const closers: (() => unknown)[] = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

async function app(overrides: Parameters<typeof testApp>[0] = {}) {
  const t = await testApp(overrides);
  closers.push(t.close);
  return t;
}
type App = Awaited<ReturnType<typeof app>>;

/** The ZIP as a file on disk, for the system's unzip. */
function onDisk(bytes: Uint8Array): string {
  const dir = mkdtempSync(join(tmpdir(), "gt-export-"));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "export.zip");
  writeFileSync(file, bytes);
  return file;
}

const bytesOf = async (stream: ReadableStream<Uint8Array>) => new Uint8Array(await new Response(stream).arrayBuffer());

/** Reads what zipStream writes, through the central directory as unzip programs do, and checks each CRC. */
function entries(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const out = new Map<string, string>();
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = text.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    expect(crc32(data), name).toBe(view.getUint32(at + 16, true));
    out.set(name, text.decode(data));
    at += 46 + nameLength;
  }
  return out;
}

/** RFC 4180, enough to read back what toCsv writes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      rows.at(-1)!.push(cell);
      cell = "";
    } else if (c === "\r" && text[i + 1] === "\n") {
      rows.at(-1)!.push(cell);
      cell = "";
      rows.push([]);
      i++;
    } else cell += c;
  }
  rows.pop(); // after the last line end
  return rows;
}

/** A CSV file of the ZIP as one object per row, keyed by header. */
function sheet(files: Map<string, string>, name: string): Record<string, string>[] {
  const content = files.get(name)!;
  expect(content.startsWith("\uFEFF"), `${name} starts with a byte order mark`).toBe(true);
  const [head, ...rows] = parseCsv(content.slice(1));
  return rows.map((r) => {
    expect(r.length, `${name}: every row has every column`).toBe(head!.length);
    return Object.fromEntries(head!.map((h, i) => [h, r[i]!]));
  });
}

async function download(t: App) {
  const res = await t.api("/api/export.zip");
  expect(res.status).toBe(200);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { res, bytes, files: entries(bytes) };
}

const AWKWARD = 'Zz Commas, "quotes" and 🎮';
const AWKWARD_NOTES = 'line one\nline two, "x"\r\nünïcode 日本';

/** Made-up games of every kind, plus a deleted one that has a bit of everything. */
async function seed(t: App) {
  const { db } = t;
  const make = async (title: string, extra: Record<string, unknown> = {}) => (await createGame(db, { title, ...extra }, "ui")).result;
  const done = await make(AWKWARD, { notes: AWKWARD_NOTES, hltbMainMin: 750, platform: "Linux", addedOn: "2026-09-01" });
  const playing = await make("Zz Playing");
  const wished = await make("Zz Wished", { owned: false });
  const gone = await make("Zz Deleted game");
  const formula = await make('=HYPERLINK("http://example.invalid")', { notes: "+1 more" });
  await db.update(schema.games).set({ status: "completed" }).where(eq(schema.games.id, done.id));
  await db.update(schema.games).set({ status: "playing" }).where(eq(schema.games.id, playing.id));
  await db.update(schema.games).set({ priceTargetMinor: 999 }).where(eq(schema.games.id, wished.id));
  await db.insert(schema.gamePrices).values([
    { gameId: wished.id, currency: "GBP", currentMinor: 1999, regularMinor: 2999, lowestMinor: 1499, cutPct: 33, store: "Steam", overrideMinor: 1250, overrideNote: "-ish, in a shop", checkedAt: new Date("2026-12-01T10:00:00Z") },
    { gameId: gone.id, currency: "GBP", currentMinor: 500 },
  ]);

  const run = async (gameId: number, values: Partial<typeof schema.playthroughs.$inferInsert>) => (await db.insert(schema.playthroughs).values({ gameId, ...values }).returning())[0]!;
  const doneRun = await run(done.id, { active: false, startedOn: "2026-10-01", playedMin: 750 });
  const playRun = await run(playing.id, { active: true, name: "Zz second go", startedOn: "2026-11-01", playedMin: 125, currentArea: "@castle" });
  const goneRun = await run(gone.id, { active: true, playedMin: 10 });
  await db.insert(schema.playSessions).values([
    { playthroughId: doneRun.id, playedOn: "2026-10-02", minutes: 750, note: "\tindented" },
    { playthroughId: playRun.id, playedOn: "2026-11-02", minutes: 65, source: "steam" },
    { playthroughId: playRun.id, playedOn: "2026-11-03", minutes: -5, note: "correction" },
    { playthroughId: goneRun.id, playedOn: "2026-11-04", minutes: 10, note: "Zz Deleted session" },
  ]);
  await db.insert(schema.completions).values([
    { gameId: done.id, playthroughId: doneRun.id, completedOn: "2026-10-20", playedMin: 750, score: 9, hundredPercent: true, recommend: "Yes", notes: "Loved it, again" },
    { gameId: gone.id, completedOn: "2026-10-21", notes: "Zz Deleted completion" },
  ]);
  await db.insert(schema.achievements).values([
    { gameId: done.id, name: "Zz First", description: "Do, the thing", status: "Unlocked", unlockedOn: "2026-10-03", rarityPct: 12.5, target: true },
    { gameId: playing.id, name: "Zz Second", type: "DLC" },
    { gameId: gone.id, name: "Zz Deleted achievement" },
  ]);
  await addRunNote(db, playRun.id, { text: "Zz note, with a comma", notedOn: "2026-11-02", today: "2026-12-12" }, "ui");
  await addRunNote(db, goneRun.id, { text: "Zz Deleted note", notedOn: "2026-11-04", today: "2026-12-12" }, "ui");
  await createList(db, { name: "Zz List", note: "why, though", numbered: true, gameIds: [playing.id, gone.id, done.id] }, "ui");
  await createList(db, { name: "Zz Empty list" }, "ui");
  await createLookup(db, { name: "Zz Lookup entry" }, "ui");
  await deleteGame(db, gone.id, "ui");
  return { done, playing, wished, gone, formula, playRun, doneRun };
}

describe("the ZIP writer", () => {
  it("has the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it("writes a file that unzip accepts, with UTF-8 names and text", async () => {
    const text = (s: string) => new TextEncoder().encode(s);
    const parts = [
      { name: "a.txt", bytes: text("plain") },
      { name: "ünïcode 🎮.txt", size: text("héllo 日本 🎮\r\n").length, read: async () => text("héllo 日本 🎮\r\n") },
      { name: "empty.txt", bytes: text("") },
    ];
    const zip = await bytesOf(zipStream(parts));
    expect(zip.length).toBe(zipLength(parts));
    const file = onDisk(zip);
    expect(execFileSync("unzip", ["-t", file], { encoding: "utf8" })).toContain("No errors detected");
    expect(execFileSync("unzip", ["-p", file, "a.txt"], { encoding: "utf8" })).toBe("plain");
    expect([...entries(zip)]).toEqual([
      ["a.txt", "plain"],
      ["ünïcode 🎮.txt", "héllo 日本 🎮\r\n"],
      ["empty.txt", ""],
    ]);
  });
});

describe("CSV cells", () => {
  it("defuses text that looks like a formula, and leaves numbers alone", () => {
    for (const s of ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1"]) expect(csvCell(s).replace(/^"/, "")).toMatch(/^'/);
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell("a=b")).toBe("a=b");
    expect(csvCell(null)).toBe("");
    expect(toCsv(["a", "b"], [['say "hi"', "x\ny"]])).toBe('a,b\r\n"say ""hi""","x\ny"\r\n');
  });
});

describe("export everything", () => {
  it("downloads a ZIP with a CSV per section, the backup and a README", async () => {
    const t = await app();
    await seed(t);
    const { res, bytes, files } = await download(t);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="game-tracker-export-2026-12-12.zip"');
    expect([...files.keys()]).toEqual(["README.txt", ...CSV_NAMES, BACKUP_NAME]);
    expect(execFileSync("unzip", ["-t", onDisk(bytes)], { encoding: "utf8" })).toContain("No errors detected");
    for (const name of [...CSV_NAMES, BACKUP_NAME]) expect(files.get("README.txt")).toContain(name);
  });

  it("puts the right rows in every section, and nothing of a deleted game", async () => {
    const t = await app();
    const s = await seed(t);
    const { files } = await download(t);
    const id = (g: { id: number }) => String(g.id);

    const games = sheet(files, "games.csv");
    expect(games.map((g) => g.ID)).toEqual([s.done, s.playing, s.wished, s.formula].map(id));
    expect(games.map((g) => g.Status)).toEqual(["Completed", "Now playing", "Backlog", "Backlog"]);
    expect(games[0]).toMatchObject({ Title: AWKWARD, Platform: "Linux", Notes: AWKWARD_NOTES, "Main story (minutes)": "750", "Main story": "12h 30m", Owned: "Yes" });
    expect(games[2]).toMatchObject({ Title: "Zz Wished", Owned: "No" });
    expect(games[0]!["Added on"]).toBe("2026-09-01");
    expect(games[0]!["Status changed on"]).toMatch(/^\d{4}-\d\d-\d\d$/);

    const runs = sheet(files, "runs.csv");
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ "Game ID": id(s.done), Game: AWKWARD, Run: "Run 1", Status: "Mastered", "Started on": "2026-10-01", "Ended on": "2026-10-20", "Time this run": "12h 30m", "Time on the clock (minutes)": "750" });
    expect(runs[1]).toMatchObject({ Game: "Zz Playing", Run: "Zz second go", Status: "Playing", "Current area": "'@castle", "Time on the clock": "2h 05m" });

    const sessions = sheet(files, "play-sessions.csv");
    expect(sessions).toHaveLength(3);
    expect(sessions[0]).toMatchObject({ "Run ID": id(s.doneRun), Game: AWKWARD, Date: "2026-10-02", "Time played (minutes)": "750", "Time played": "12h 30m", Source: "Logged", Note: "'\tindented" });
    expect(sessions[1]).toMatchObject({ Game: "Zz Playing", Run: "Zz second go", Source: "Steam", "Time played": "1h 05m" });
    // A negative number stays a number; the same amount written out is text, so it is defused.
    expect(sessions[2]).toMatchObject({ "Time played (minutes)": "-5", "Time played": "'-0h 05m" });

    const completions = sheet(files, "completions.csv");
    expect(completions).toHaveLength(1);
    expect(completions[0]).toMatchObject({ Game: AWKWARD, "Run ID": id(s.doneRun), Run: "Run 1", "Completed on": "2026-10-20", "Score (out of 10)": "9", "Everything done (100%)": "Yes", Recommend: "Yes", Review: "Loved it, again" });

    expect(sheet(files, "achievements.csv")).toMatchObject([
      { Game: AWKWARD, Achievement: "Zz First", Description: "Do, the thing", Status: "Unlocked", "Unlocked on": "2026-10-03", "Rarity (%)": "12.5", "Going for it": "Yes" },
      { Game: "Zz Playing", Achievement: "Zz Second", Type: "DLC", Status: "Locked" },
    ]);

    expect(sheet(files, "wishlist.csv")).toEqual([
      expect.objectContaining({ "Game ID": id(s.wished), Title: "Zz Wished", Price: "12.50", Currency: "GBP", "Price set by you": "12.50", "Your price note": "'-ish, in a shop", "Store price": "19.99", Store: "Steam", "Regular price": "29.99", "Discount (%)": "33", "Lowest ever": "14.99", "Alert me at": "9.99", "Price checked on": "2026-12-01" }),
    ]);

    expect(sheet(files, "run-notes.csv")).toMatchObject([{ Game: "Zz Playing", Run: "Zz second go", Kind: "Note", Text: "Zz note, with a comma" }]);

    expect(sheet(files, "lists.csv")).toMatchObject([
      { List: "Zz List", "List note": "why, though", Numbered: "Yes", View: "List", Cover: "Automatic", Position: "1", Game: "Zz Playing" },
      { List: "Zz List", Position: "2", Game: AWKWARD },
      { List: "Zz Empty list", Position: "", "Game ID": "", Game: "" },
    ]);

    for (const [name, content] of files) expect(content, name).not.toContain("Zz Deleted");
  });

  it("defuses formula-like titles and notes in the files, but keeps them as they are in the backup", async () => {
    const t = await app();
    const s = await seed(t);
    const { files } = await download(t);
    const row = sheet(files, "games.csv").find((g) => g.ID === String(s.formula.id))!;
    expect(row.Title).toBe('\'=HYPERLINK("http://example.invalid")');
    expect(row.Notes).toBe("'+1 more");
    const backup = JSON.parse(files.get(BACKUP_NAME)!) as BackupFile;
    expect(backup.games.find((g) => g.id === s.formula.id)).toMatchObject({ title: '=HYPERLINK("http://example.invalid")', notes: "+1 more" });
  });

  it("holds the normal backup, which restores", async () => {
    const t = await app();
    await seed(t);
    const { files } = await download(t);
    const inside = JSON.parse(files.get(BACKUP_NAME)!) as BackupFile;
    const { exportedAt: _a, users: _u, ...rest } = inside;
    const { exportedAt: _b, users, ...normal } = JSON.parse(JSON.stringify(await exportBackup(t.db))) as BackupFile;
    expect(rest).toEqual(normal);
    expect(inside.users).toEqual([]);
    expect(users).toHaveLength(1); // the normal backup lists the account, the copy in the ZIP does not

    const other = await testDb();
    closers.push(other.close);
    await restoreBackup(other.db, inside);
    const again = await exportBackup(other.db);
    expect(sectionCounts(again)).toEqual(sectionCounts(inside));
    expect(again.games.map((g) => [g.title, g.notes])).toEqual(inside.games.map((g) => [g.title, g.notes]));
    expect(sectionCounts(again)).toMatchObject({ games: 4, playthroughs: 2, playSessions: 3, completions: 1, achievements: 2, runNotes: 1, lists: 2, listItems: 2, gamePrices: 1, lookupItems: 1 });
  });

  it("works with nothing to export", async () => {
    const t = await app();
    const { files } = await download(t);
    for (const name of CSV_NAMES) expect(sheet(files, name), name).toEqual([]);
    expect(files.get("games.csv")).toMatch(/^\uFEFFID,Title,Status,/);
  });

  it("needs a sign-in, like the backup", async () => {
    const t = await app();
    expect((await t.app.request("/api/export.zip")).status).toBe(401);
    expect((await t.app.request("/api/export.zip", { headers: { authorization: "Bearer wrong-token-0123456789" } })).status).toBe(401);
    const login = await t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: TEST_PASSWORD }) });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    expect((await t.app.request("/api/export.zip", { headers: { cookie } })).status).toBe(200);
  });

  it("never holds accounts, password hashes, sign-ins, keys, tokens or notification addresses", async () => {
    const env = {
      APP_USERNAME: "zz-secret-username",
      NTFY_URL: "https://ntfy.invalid/zz-secret-topic",
      NTFY_TOKEN: "tk_zzsecretntfytoken",
      DISCORD_WEBHOOK_URL: "https://discord.invalid/api/webhooks/1/zz-secret-hook",
      STEAM_API_KEY: "ZZSECRETSTEAMKEY0123456789",
      STEAM_ID: "76561190000000000",
      STEAMGRIDDB_API_KEY: "zz-secret-griddb-key",
      IGDB_CLIENT_ID: "zz-secret-igdb-id",
      IGDB_CLIENT_SECRET: "zz-secret-igdb-secret",
      ITAD_API_KEY: "zz-secret-itad-key",
      GGDEALS_API_KEY: "zz-secret-ggdeals-key",
      OIDC_CLIENT_SECRET: "zz-secret-oidc-client",
    };
    const t = await app(env);
    await seed(t);
    // A real sign-in: makes the account with its password hash, and a session.
    const login = await t.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "zz-secret-user-agent" },
      body: JSON.stringify({ username: env.APP_USERNAME, password: TEST_PASSWORD }),
    });
    expect(login.status).toBe(200);
    const sessionToken = login.headers.get("set-cookie")!.match(/gt_session=([^;]+)/)![1]!;
    await t.db.update(schema.users).set({
      displayName: "Zz Secret Display",
      avatarPath: "zz-secret-avatar.webp",
      totpSecret: "ZZSECRETTOTPSECRET234567",
      totpEnabledAt: new Date(),
      recoveryCodes: ["zzsalt$zz-secret-recovery-hash"],
      oidcIssuer: "https://sso.invalid/zz-secret-issuer",
      oidcSubject: "zz-secret-subject",
      oidcEmail: "zz-secret@example.invalid",
    });
    await t.db.insert(schema.notifications).values({ kind: "test", title: "Test", body: "zz-secret-notification", channels: ["ntfy"] });
    await t.db.insert(schema.meta).values({ key: "zz-secret-meta", value: { token: "zz-secret-meta-value" } });
    await t.api("/api/settings", { method: "PUT", json: { notify: { stale: true, digest: true, digestDay: 3, digestHour: 7 } } });
    const [user] = await t.db.select().from(schema.users);
    const [session] = await t.db.select().from(schema.authSessions);
    expect(user!.passwordHash).toBeTruthy();
    expect(session).toBeTruthy();

    const { bytes } = await download(t);
    const haystack = Buffer.from(bytes);
    const has = (s: string) => haystack.includes(Buffer.from(s, "utf8"));
    // The search itself works: what should be there is found.
    expect(has("Zz Playing")).toBe(true);
    const secrets = [
      ...Object.values(env),
      TEST_PASSWORD,
      TEST_TOKEN,
      user!.passwordHash!,
      ...user!.passwordHash!.split("$").filter((p) => p.length > 10),
      sessionToken,
      session!.id,
      "zz-secret",
      "Zz Secret",
      "ZZSECRET",
      "passwordHash",
    ];
    expect(secrets.filter(has)).toEqual([]);
  });

  it("can be called without the HTTP layer, with timestamps turned into local dates", async () => {
    const t = await app();
    const g = (await createGame(t.db, { title: "Zz Late night" }, "ui")).result;
    await t.db.update(schema.games).set({ statusChangedAt: new Date("2026-06-30T23:30:00Z") }).where(eq(schema.games.id, g.id));
    const london = entries(await bytesOf(await exportZip(t.db, { today: "2026-12-12", timeZone: "Europe/London", dataDir: "/nonexistent" })));
    expect(sheet(london, "games.csv")[0]!["Status changed on"]).toBe("2026-07-01");
    const utc = entries(await bytesOf(await exportZip(t.db, { today: "2026-12-12", timeZone: "UTC", dataDir: "/nonexistent" })));
    expect(sheet(utc, "games.csv")[0]!["Status changed on"]).toBe("2026-06-30");
  });
});

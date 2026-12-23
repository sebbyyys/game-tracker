import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { activity, games, playSessions, playthroughs } from "../src/db/schema.ts";
import { matchTitles, parseCommand, spokenDuration } from "../src/services/command.ts";
import { TEST_PASSWORD, testApp } from "./app-helpers.ts";

const TODAY = "2026-12-12";
const opened: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const o of opened.splice(0)) await o.close();
});
const j = async (r: Response) => (await r.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any

async function setup(env: Parameters<typeof testApp>[0] = {}) {
  const t = await testApp(env);
  opened.push(t);
  const mk = async (title: string, status = "playing", extra: Record<string, unknown> = {}) =>
    (await j(await t.api("/api/games", { method: "POST", json: { title, status, ...extra } }))).result.id as number;
  const say = (text: string, dryRun?: boolean) => t.api("/api/command", { method: "POST", json: { text, dryRun } });
  /** Everything a command could write. */
  const stored = async () => ({
    games: await t.db.select().from(games),
    playthroughs: await t.db.select().from(playthroughs),
    sessions: await t.db.select().from(playSessions),
    activity: await t.db.select().from(activity),
  });
  const sessions = async () => (await t.db.select().from(playSessions)).map((s) => ({ minutes: s.minutes, playedOn: s.playedOn }));
  return { ...t, mk, say, stored, sessions };
}

describe("command parsing", () => {
  const log = (text: string) => parseCommand(text, TODAY);

  it("reads the time, the title and the day", () => {
    expect(log("log 2h to Enshrouded")).toEqual({ kind: "log", minutes: 120, full: "Enshrouded", dated: null });
    expect(log("Log 1h 30m to Hades yesterday.")).toEqual({ kind: "log", minutes: 90, full: "Hades yesterday", dated: { title: "Hades", playedOn: "2026-12-11" } });
    expect(log("log 45 min on Balatro on 2026-12-09")).toEqual({ kind: "log", minutes: 45, full: "Balatro on 2026-12-09", dated: { title: "Balatro", playedOn: "2026-12-09" } });
    expect(log("log 1 hour and 30 minutes for Hades today")).toMatchObject({ minutes: 90, dated: { title: "Hades", playedOn: TODAY } });
    expect(log("log 2 to Tales on the Island")).toMatchObject({ minutes: 120, full: "Tales on the Island", dated: null });
    expect(log("log 24h to Hades")).toMatchObject({ minutes: 1440 });
  });

  it("reads the questions and undo", () => {
    for (const text of ["what should I play tonight?", "What should I play", "what should i play?"]) expect(log(text)).toEqual({ kind: "pick", minutes: null });
    for (const text of ["what should I play tonight for 2h?", "what should I play tonight, for 2h", "what should I play tonight? For 2h", "what should I play for 2h tonight?"]) {
      expect(log(text), text).toEqual({ kind: "pick", minutes: 120 });
    }
    for (const text of ["what am I playing?", "What am I playing now", "what am i currently playing"]) expect(log(text)).toEqual({ kind: "playing" });
    for (const text of ["undo", "Undo that."]) expect(log(text)).toEqual({ kind: "undo" });
  });

  it("refuses times that are nothing, too long or unreadable, and text it doesn't know", () => {
    for (const text of ["log 0h to Hades", "log 25h to Hades", "log 24h 1m to Hades", "log -2h to Hades", "log ages to Hades", "what should I play for 0m?", "delete Hades", "log 2h", "undo everything"]) {
      expect(() => log(text), text).toThrow(expect.objectContaining({ status: 400 }));
    }
    expect(() => log("make me a sandwich")).toThrow(expect.objectContaining({ details: { examples: expect.arrayContaining(["undo"]) } }));
  });

  it("says durations in words", () => {
    expect([1, 45, 60, 90, 121].map(spokenDuration)).toEqual(["1 minute", "45 minutes", "1 hour", "1 hour and 30 minutes", "2 hours and 1 minute"]);
  });
});

describe("title matching", () => {
  const list = ["Hades", "Hades II", "Pokémon: Let's Go", "Tom Clancy's The Division®", "Remnant II", "Remnant: From the Ashes"].map((title) => ({ title }));
  const found = (q: string) => matchTitles(list, q).map((g) => g.title);

  it("takes an exact title first, ignoring case, accents and punctuation", () => {
    expect(found("hades")).toEqual(["Hades"]);
    expect(found("pokemon lets go")).toEqual(["Pokémon: Let's Go"]);
    expect(found("Tom Clancys the Division")).toEqual(["Tom Clancy's The Division®"]);
  });

  it("then a start of the title or whole words in it", () => {
    expect(found("pokem")).toEqual(["Pokémon: Let's Go"]);
    expect(found("the division")).toEqual(["Tom Clancy's The Division®"]);
    expect(found("from the ashes")).toEqual(["Remnant: From the Ashes"]);
    expect(found("remnant")).toEqual(["Remnant II", "Remnant: From the Ashes"]);
    expect(found("ivision")).toEqual([]); // part of a word, not at the start
    expect(found("?!")).toEqual([]);
  });
});

describe("POST /api/command", () => {
  it("logs to the game's run in progress, in the activity log as the API and undoable there", async () => {
    const { api, mk, say, sessions } = await setup();
    const id = await mk("Enshrouded");
    const r = await say("log 2h to enshrouded");
    expect(r.status).toBe(200);
    const body = await j(r);
    expect(body).toMatchObject({ reply: "Added 2 hours to Enshrouded.", action: "log", result: { gameId: id, minutes: 120, playedOn: TODAY } });
    expect(await sessions()).toEqual([{ minutes: 120, playedOn: TODAY }]);
    const [entry] = (await j(await api("/api/activity?limit=1"))).items;
    expect(entry).toMatchObject({ id: body.activityId, action: "session.add", source: "api", undoable: true });
    expect((await api(`/api/activity/${body.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await sessions()).toEqual([]);
  });

  it("logs to yesterday or a given day, and lets a title that ends like a day win", async () => {
    const { mk, say, sessions } = await setup();
    await mk("Hades");
    await mk("Not Today");
    expect((await j(await say("log 1h 30m to Hades yesterday"))).reply).toBe("Added 1 hour and 30 minutes to Hades for yesterday.");
    expect((await j(await say("log 45 min on Hades on 2026-12-05"))).reply).toBe("Added 45 minutes to Hades for 5 December 2026.");
    expect((await j(await say("log 1h to not today"))).reply).toBe("Added 1 hour to Not Today.");
    expect(await sessions()).toEqual([
      { minutes: 90, playedOn: "2026-12-11" },
      { minutes: 45, playedOn: "2026-12-05" },
      { minutes: 60, playedOn: TODAY },
    ]);
  });

  it("writes nothing when it can't be sure or the input is wrong", async () => {
    const { api, mk, say, stored } = await setup();
    await mk("Hades");
    await mk("Remnant II");
    await mk("Remnant: From the Ashes");
    await mk("Balatro", "backlog");
    const gone = await mk("Deleted Game");
    await api(`/api/games/${gone}`, { method: "DELETE" });
    const before = await stored();

    const many = await say("log 1h to remnant");
    expect(many.status).toBe(409);
    const { error } = await j(many);
    expect(error.message).toBe('"remnant" matches 2 games: Remnant II and Remnant: From the Ashes. Say the full title.');
    expect(error.details.candidates.map((c: { title: string }) => c.title)).toEqual(["Remnant II", "Remnant: From the Ashes"]);

    const noRun = await say("log 1h to Balatro");
    expect(noRun.status).toBe(409);
    expect((await j(noRun)).error.message).toContain("Balatro has no run in progress");

    const failures: [string, number][] = [
      ["log 1h to Zelda", 404],
      ["log 1h to Deleted Game", 404],
      ["log 1h to Hades tomorrow", 400],
      ["log 1h to Hades on 2026-12-13", 400],
      ["log 1h to Hades on 2026-02-30", 400],
      ["log 0m to Hades", 400],
      ["log 25h to Hades", 400],
      ["open the pod bay doors", 400],
      ["x".repeat(301), 400],
      ["   ", 400],
      ["undo", 409],
    ];
    for (const [text, status] of failures) {
      const r = await say(text);
      expect(r.status, text).toBe(status);
      expect((await j(r)).error.message, text).toBeTruthy();
    }
    expect((await api("/api/command", { method: "POST", json: {} })).status).toBe(400);
    expect((await api("/api/command", { method: "POST", json: { text: "undo", dryRun: "yes" } })).status).toBe(400);
    expect(await stored()).toEqual(before);
  });

  it("dryRun says what would happen and writes nothing", async () => {
    const { mk, say, stored } = await setup();
    await mk("Hades");
    let before = await stored();
    const log = await j(await say("log 2h to Hades yesterday", true));
    expect(log.reply).toBe("I would add 2 hours to Hades for yesterday. Nothing was changed.");
    expect(log.activityId).toBeUndefined();
    expect(await stored()).toEqual(before);

    await say("log 2h to Hades");
    before = await stored();
    const back = await j(await say("undo", true));
    expect(back.reply).toBe("I would undo this: added 2 hours to Hades. Nothing was changed.");
    expect(await stored()).toEqual(before);
  });

  it("undo takes back only the latest command, once", async () => {
    const { api, mk, say, sessions, stored } = await setup();
    await mk("Hades");
    await mk("Balatro");
    await say("log 1h to Hades");
    await say("log 2h to Balatro");
    await mk("Added later in the app"); // other data: no obstacle

    const first = await j(await say("undo"));
    expect(first).toMatchObject({ reply: "Undone: added 2 hours to Balatro.", action: "undo" });
    expect(first.activityId).toEqual(expect.any(Number));
    expect(await sessions()).toEqual([{ minutes: 60, playedOn: TODAY }]);

    const before = await stored();
    for (const dryRun of [false, true]) {
      const again = await say("undo", dryRun);
      expect(again.status).toBe(409);
      expect((await j(again)).error.message).toBe("That's already undone: added 2 hours to Balatro.");
    }
    expect(await stored()).toEqual(before);
    expect((await j(await api("/api/activity?limit=50"))).items.filter((e: { action: string }) => e.action === "undo")).toHaveLength(1);
  });

  it("undo refuses when the same data was changed since, and never touches changes made elsewhere", async () => {
    const { api, db, mk, say, stored } = await setup();
    const id = await mk("Hades");
    const [run] = await db.select().from(playthroughs).where(eq(playthroughs.gameId, id));
    await api(`/api/playthroughs/${run!.id}/sessions`, { method: "POST", json: { minutes: 15 } });
    let before = await stored();
    expect((await say("undo")).status).toBe(409); // nothing was done by command
    expect(await stored()).toEqual(before);

    await say("log 1h to Hades");
    await api(`/api/playthroughs/${run!.id}/sessions`, { method: "POST", json: { minutes: 30 } });
    before = await stored();
    for (const dryRun of [false, true]) {
      const r = await say("undo", dryRun);
      expect(r.status).toBe(409);
      expect((await j(r)).error.message).toContain("a later change");
    }
    expect(await stored()).toEqual(before);
  });

  it("says what's being played with the Now Playing figures, and suggests with the pick logic", async () => {
    const { api, mk, say, stored } = await setup();
    expect((await j(await say("what am I playing?"))).reply).toBe("You're not playing anything at the moment.");
    expect((await j(await say("what should I play tonight?"))).reply).toContain("nothing to suggest");

    await mk("Hades", "playing", { hltbMainMin: 600 });
    await mk("Enshrouded");
    await say("log 1h 30m to Hades");
    const before = await stored();

    const playing = await j(await say("what am I playing?"));
    const view = await j(await api("/api/views/playing"));
    expect(playing.result.games.map((g: { title: string; hoursLeftMin: number | null }) => [g.title, g.hoursLeftMin])).toEqual(
      view.rows.map((r: { row: { title: string; hoursLeftMin: number | null } }) => [r.row.title, r.row.hoursLeftMin]),
    );
    // Progress towards game length is off by default: time played, nothing about what is left.
    expect(playing.reply).toBe("You're playing Hades, 1 hour and 30 minutes played; and Enshrouded, not played yet.");
    const quiet = await j(await say("what should I play tonight for 9h?"));
    expect(quiet.reply).not.toMatch(/left|to go|finish it tonight/);
    expect(await stored()).toEqual(before);

    await api("/api/settings", { method: "PUT", json: { playing: { showProgress: true } } });
    const counted = await stored();
    expect((await j(await say("what am I playing?"))).reply).toBe("You're playing Hades, with 8 hours and 30 minutes left; and Enshrouded, with no length set.");

    const pick = await j(await say("what should I play tonight for 9h?"));
    expect(pick.result.suggestions).toEqual(await j(await api("/api/pick?minutes=540")));
    expect(pick.reply).toMatch(/^Try Hades\. You could finish it tonight \(8 hours and 30 minutes left\)\./);
    expect(await stored()).toEqual(counted);
  });

  it("needs the same sign-in as the rest of the API", async () => {
    const { app, mk, stored } = await setup();
    await mk("Hades");
    const before = await stored();
    const send = (headers: Record<string, string>) =>
      app.request("/api/command", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ text: "log 1h to Hades" }) });
    expect((await send({})).status).toBe(401);
    expect((await send({ authorization: "Bearer wrong-token-0123456789" })).status).toBe(401);
    const login = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: TEST_PASSWORD }) });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const signedIn = await stored();
    expect((await send({ cookie })).status).toBe(403);
    expect(await stored()).toEqual(signedIn);
    expect(signedIn.sessions).toEqual(before.sessions);
    expect((await send({ cookie, "x-gt-client": "web" })).status).toBe(200);
  });

  it("with sign-in off, a write still needs the client header or the token", async () => {
    const { app, mk } = await setup({ AUTH_MODE: "none" });
    await mk("Hades");
    const r = await app.request("/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "log 1h to Hades" }) });
    expect(r.status).toBe(403);
  });
});

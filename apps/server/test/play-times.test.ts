/** Sessions from Steam's log on a gaming PC: when play happened, never how much. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";
import { hourTotal, type DayMinutes } from "@gt/core";
import { resetLimiter } from "../src/auth/limiter.ts";
import { exportZip } from "../src/backup/export.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { activity, meta, playSessions } from "../src/db/schema.ts";
import { resetTimeLimiter } from "../src/routes/time.ts";
import { resetAllData } from "../src/services/data.ts";
import { mergeSpans, PLAY_TIMES_KEY, type KeptPlay, type Span } from "../src/steam/play-times.ts";
import { playParts } from "../src/steam/playtime-sync.ts";
import { SoonReads, type Asked } from "../src/steam/soon.ts";
import { TEST_PASSWORD, testApp } from "./app-helpers.ts";
import { body, setupSync, type Fake } from "./steam-helpers.ts";

const APP = 4100;
const OTHER = 4200;
const TZ = "Europe/London"; // UTC in December, so the hours below read as they are written
const at = (iso: string) => Date.parse(`${iso}Z`);
const span = (start: string, end: string, appId = APP): Span => ({ appId, start: at(start), end: at(end) });
const sent = (start: string, end: string, appId = APP) => ({ appId, start: `${start}Z`, end: `${end}Z` });

const closes: (() => Promise<void>)[] = [];
beforeEach(() => {
  resetTimeLimiter();
  resetLimiter();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const c of closes.splice(0)) await c();
});

describe("playParts with sessions", () => {
  const kept = (sessions: Span[], given: Span[] = []): KeptPlay => ({ appId: APP, sessions, given, taken: [] });
  const gain = (o: { delta: number; kept?: KeptPlay; previousRead?: string | null; now?: string; lastPlayedAt?: string }) =>
    playParts({
      delta: o.delta,
      fullGain: o.delta,
      kept: o.kept,
      previousRead: o.previousRead === null ? null : new Date(at(o.previousRead ?? "2026-12-10T19:00:00")),
      now: new Date(at(o.now ?? "2026-12-10T23:00:00")),
      lastPlayedAt: o.lastPlayedAt ? new Date(at(o.lastPlayedAt)) : null,
      timeZone: TZ,
    });
  const total = (parts: DayMinutes[]) => parts.reduce((n, p) => n + p.minutes, 0);

  it("is what it was without them", () => {
    const o = { delta: 90, previousRead: "2026-12-10T21:00:00", lastPlayedAt: "2026-12-10T22:00:00" };
    const before = gain(o);
    expect(before).toEqual([{ date: "2026-12-10", minutes: 90, hours: { "20": 30, "21": 60 } }]);
    expect(gain({ ...o, kept: undefined })).toEqual(before);
    // Sessions from long before the last read change nothing either.
    expect(gain({ ...o, kept: kept([span("2026-12-08T10:00:00", "2026-12-08T12:00:00")]) })).toEqual(before);
    // Nor when nothing was read before.
    expect(gain({ delta: 90, previousRead: null, kept: kept([span("2026-12-10T20:00:00", "2026-12-10T21:30:00")]) })).toEqual(gain({ delta: 90, previousRead: null }));
  });

  it("takes the minutes from the end of the newest session back, and remembers what it took", () => {
    const k = kept([span("2026-12-10T19:00:00", "2026-12-10T19:30:00"), span("2026-12-10T21:00:00", "2026-12-10T21:45:00")]);
    expect(gain({ delta: 60, kept: k })).toEqual([{ date: "2026-12-10", minutes: 60, hours: { "19": 15, "21": 45 } }]);
    expect(k.taken).toEqual([span("2026-12-10T21:00:00", "2026-12-10T21:45:00"), span("2026-12-10T19:15:00", "2026-12-10T19:30:00")]);
    // Those aren't given out again.
    expect(gain({ delta: 30, kept: kept(k.sessions, k.taken) })).toEqual([{ date: "2026-12-10", minutes: 30, hours: { "19": 15 } }]);
  });

  it("takes all of a session that ended up to 45 minutes before the last read, however early it started", () => {
    const k = kept([span("2026-12-10T17:00:00", "2026-12-10T19:00:00")]);
    const parts = gain({ delta: 120, kept: k, previousRead: "2026-12-10T19:44:00", now: "2026-12-10T21:00:00" });
    expect(parts).toEqual([{ date: "2026-12-10", minutes: 120, hours: { "17": 60, "18": 60 } }]);
  });

  it("doesn't use a session that ended more than 45 minutes before the last read", () => {
    const k = kept([span("2026-12-10T17:00:00", "2026-12-10T19:00:00")]);
    const o = { delta: 120, previousRead: "2026-12-10T19:46:00", now: "2026-12-10T21:00:00", lastPlayedAt: "2026-12-10T20:00:00" };
    expect(gain({ ...o, kept: k })).toEqual(gain(o));
    // Only the stretch Steam's own last-played time gave is noted, none of the session.
    expect(k.taken).toEqual([span("2026-12-10T18:00:00", "2026-12-10T20:00:00")]);
  });

  it("leaves what another device played without hours", () => {
    const parts = gain({ delta: 100, kept: kept([span("2026-12-10T21:00:00", "2026-12-10T21:40:00")]) });
    expect(parts).toEqual([{ date: "2026-12-10", minutes: 100, hours: { "21": 40 } }]);
  });

  it("puts a rest of 5 minutes or less on the newest session's day, and a longer one where it would go anyway", () => {
    const k = () => kept([span("2026-12-10T20:00:00", "2026-12-10T21:00:00")]);
    const late = { previousRead: "2026-12-10T20:30:00", now: "2026-12-11T00:20:00" };
    expect(gain({ delta: 65, kept: k(), ...late })).toEqual([{ date: "2026-12-10", minutes: 65, hours: { "20": 60 } }]);
    expect(gain({ delta: 66, kept: k(), ...late })).toEqual([{ date: "2026-12-10", minutes: 60, hours: { "20": 60 } }, { date: "2026-12-11", minutes: 6 }]);
  });

  it("does what it does without sessions when all of them are given out already", () => {
    const session = span("2026-12-10T19:00:00", "2026-12-10T20:30:00");
    const used = kept([session], [session]);
    const o = { delta: 90, previousRead: "2026-12-10T21:00:00", lastPlayedAt: "2026-12-10T22:00:00" };
    expect(gain({ ...o, kept: used })).toEqual([{ date: "2026-12-10", minutes: 90, hours: { "20": 30, "21": 60 } }]);
    expect(used.taken).toEqual([span("2026-12-10T20:30:00", "2026-12-10T22:00:00")]);
  });

  it("notes nothing for a gain it can't give a time of day", () => {
    const k = kept([]);
    expect(gain({ delta: 90, previousRead: "2026-12-10T21:00:00", kept: k })).toEqual([{ date: "2026-12-10", minutes: 90 }]);
    expect(k.taken).toEqual([]);
  });

  it("splits a session over midnight", () => {
    const parts = gain({ delta: 60, kept: kept([span("2026-12-10T23:40:00", "2026-12-11T00:40:00")]), previousRead: "2026-12-10T23:30:00", now: "2026-12-11T00:41:00" });
    expect(parts).toEqual([
      { date: "2026-12-10", minutes: 20, hours: { "23": 20 } },
      { date: "2026-12-11", minutes: 40, hours: { "0": 40 } },
    ]);
  });

  it("always adds up to the gain, with no more hours than minutes", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 300; run++) {
      const day = at("2026-12-10T00:00:00");
      const some = () =>
        mergeSpans(
          Array.from({ length: random(5) }, () => {
            const start = day + random(2880) * 60_000 + random(60) * 1000;
            return { appId: APP, start, end: start + (60 + random(30_000)) * 1000 };
          }),
        );
      const delta = 1 + random(900);
      const parts = playParts({ delta, fullGain: delta, kept: kept(some(), some()), previousRead: new Date(day + random(2880) * 60_000), now: new Date(day + 2880 * 60_000), lastPlayedAt: null, timeZone: TZ });
      expect(total(parts), `run ${run}`).toBe(delta);
      for (const p of parts) expect(hourTotal(p.hours), `run ${run}`).toBeLessThanOrEqual(p.minutes);
      expect(parts.map((p) => p.date)).toEqual([...new Set(parts.map((p) => p.date))].sort());
    }
  });
});

/** A Steam game at 500 minutes, read once on the morning of the 10th. */
async function setup(extra: { status?: "playing" | "backlog" } = {}) {
  const clock = { now: new Date("2026-12-10T08:00:00Z") };
  const f: Fake = { requests: [], owned: { [APP]: { name: "Quiet Orchard", min: 500 } }, store: {} };
  // The routes keep the same clock as the sync.
  const t = await setupSync(f, clock, undefined, { now: () => clock.now });
  closes.push(t.close);
  const soon = vi.spyOn(t.sync, "soon").mockImplementation(() => {});
  const game = await t.add({ title: "Quiet Orchard", status: extra.status ?? "playing", owned: true }, { steamAppId: APP });
  /** Steam says `min` in total at `iso`, and a sync runs. */
  const read = async (iso: string, min: number, lastAt?: string) => {
    clock.now = new Date(`${iso}Z`);
    f.owned[APP] = { name: "Quiet Orchard", min, ...(lastAt ? { lastAt: `${lastAt}Z` } : {}) };
    await t.sync.run();
  };
  await read("2026-12-10T08:00:00", 500);
  /** The gaming PC reports these, with the server's clock at the end of the test day. */
  const report = async (sessions: unknown[], fill?: boolean) => {
    const res = await t.api("/api/steam/play-times", { method: "POST", json: { sessions, ...(fill === undefined ? {} : { fill }) } });
    return { status: res.status, body: await body(res) };
  };
  /** A gaming PC has sent times before, days ago. */
  const sentBefore = () => report([sent("2026-12-08T10:00:00", "2026-12-08T11:00:00")]);
  const days = async () =>
    (await t.db.select().from(playSessions).orderBy(asc(playSessions.playedOn), asc(playSessions.id))).map((r) => ({ date: r.playedOn, minutes: r.minutes, hours: r.hours }));
  const stored = async () => (await t.db.select().from(meta).where(eq(meta.key, PLAY_TIMES_KEY)))[0]?.value as { sessions: { appId: number; start: string; end: string }[]; given: unknown[] } | undefined;
  return { ...t, f, clock, soon, game, read, report, sentBefore, days, stored };
}

describe("a sync with sessions from the gaming PC", () => {
  it("gives a long session all its hours when Steam counts it only once the game is closed", async () => {
    const t = await setup();
    // Played from 10:00 to 13:00. The reads during it show nothing new.
    for (const time of ["10:30", "11:30", "12:30"]) await t.read(`2026-12-10T${time}:00`, 500);
    t.clock.now = new Date("2026-12-10T13:00:00Z");
    await t.report([sent("2026-12-10T10:00:00", "2026-12-10T13:00:00")]);
    await t.read("2026-12-10T13:00:30", 680, "2026-12-10T13:00:00");
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 180, hours: { "10": 60, "11": 60, "12": 60 } }]);
  });

  it("puts what is left on the end of a session Steam counted while it ran", async () => {
    const t = await setup();
    await t.read("2026-12-10T11:00:00", 550);
    await t.read("2026-12-10T12:00:00", 610);
    t.clock.now = new Date("2026-12-10T13:00:00Z");
    await t.report([sent("2026-12-10T10:00:00", "2026-12-10T13:00:00")]);
    await t.read("2026-12-10T13:00:30", 680, "2026-12-10T13:00:00");
    // 180 in all, as Steam has it. The last 70 are 11:50 to 13:00; what was counted before the log came has no hours.
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 180, hours: { "11": 10, "12": 60 } }]);
  });

  it("leaves alone the hours given while the game ran, so none holds more than 60 minutes", async () => {
    const t = await setup();
    await t.sentBefore();
    // Steam runs behind: 50 of the first hour, then 60, and 70 once it is closed.
    await t.read("2026-12-10T11:00:00", 550, "2026-12-10T11:00:00");
    await t.read("2026-12-10T12:00:00", 610, "2026-12-10T12:00:00");
    t.clock.now = new Date("2026-12-10T13:00:00Z");
    await t.report([sent("2026-12-10T10:00:00", "2026-12-10T13:00:00")]);
    await t.read("2026-12-10T13:00:30", 680, "2026-12-10T13:00:00");
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 180, hours: { "10": 60, "11": 60, "12": 60 } }]);
  });

  it("notes nothing, and keeps no value, on a server no gaming PC has sent to", async () => {
    const t = await setup();
    await t.read("2026-12-10T09:00:00", 550, "2026-12-10T09:00:00");
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 50, hours: { "8": 50 } }]);
    expect(await t.stored()).toBeUndefined();
  });

  it("notes nothing for a held gain", async () => {
    const t = await setup({ status: "backlog" });
    await t.setMode("auto");
    await t.sentBefore();
    await t.read("2026-12-10T09:00:00", 506, "2026-12-10T09:00:00");
    expect(await t.days()).toEqual([]);
    expect((await t.stored())!.given).toEqual([]);
  });

  it("does the same for a game that isn't tracked", async () => {
    const t = await setup();
    await t.sentBefore();
    const seen = async (iso: string, min: number) => {
      t.f.owned[OTHER] = { name: "Tin Comet", min, lastAt: `${iso}Z` };
      await t.read(iso, 500);
    };
    await seen("2026-12-10T09:00:00", 100);
    await seen("2026-12-10T11:30:00", 160);
    t.clock.now = new Date("2026-12-10T12:00:00Z");
    await t.report([sent("2026-12-10T10:00:00", "2026-12-10T12:00:00", OTHER)]);
    await seen("2026-12-10T12:00:30", 220);
    expect((await t.api(`/api/steam/untracked/${OTHER}/add`, { method: "POST" })).status).toBe(200);
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 120, hours: { "10": 60, "11": 60 } }]);
  });

  it("puts two syncs around one long session on their own minutes, hours never twice", async () => {
    const t = await setup();
    // Read while the game still runs (played since 10:00): no session yet, so as before.
    await t.read("2026-12-10T12:00:00", 620);
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 120, hours: null }]);
    t.clock.now = new Date("2026-12-10T14:00:00Z");
    expect((await t.report([sent("2026-12-10T10:00:00", "2026-12-10T14:00:00")])).body).toEqual({ state: "ok", kept: 1, filled: 0, activityId: null });
    await t.read("2026-12-10T14:00:30", 740, "2026-12-10T14:00:00");
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 240, hours: { "12": 60, "13": 60 } }]);
  });

  it("gives what Steam is late with the minutes not given out yet", async () => {
    const t = await setup();
    await t.read("2026-12-10T09:55:00", 500);
    t.clock.now = new Date("2026-12-10T11:00:00Z");
    await t.report([sent("2026-12-10T10:20:00", "2026-12-10T11:00:00")]);
    await t.read("2026-12-10T11:00:30", 525, "2026-12-10T11:00:00");
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 25, hours: { "10": 25 } }]);
    await t.read("2026-12-10T11:03:00", 540, "2026-12-10T11:00:00");
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 40, hours: { "10": 40 } }]);
    // And the same session sent once more brings nothing back.
    await t.report([sent("2026-12-10T10:20:00", "2026-12-10T11:00:00")]);
    await t.read("2026-12-10T11:10:00", 570);
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 70, hours: { "10": 40 } }]);
  });

  it("keeps the hours for a game that isn't tracked until it is added", async () => {
    const t = await setup();
    const seen = async (iso: string, min: number) => {
      t.f.owned[OTHER] = { name: "Tin Comet", min, lastAt: `${iso}Z` };
      await t.read(iso, 500);
    };
    await seen("2026-12-10T09:00:00", 100);
    t.clock.now = new Date("2026-12-10T12:00:00Z");
    await t.report([sent("2026-12-10T10:00:00", "2026-12-10T10:45:00", OTHER)]);
    await seen("2026-12-10T12:00:00", 145);
    expect((await t.api(`/api/steam/untracked/${OTHER}/add`, { method: "POST" })).status).toBe(200);
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 45, hours: { "10": 45 } }]);
  });

  it("leaves a held short sitting's time free until it counts", async () => {
    const t = await setup({ status: "backlog" });
    await t.setMode("auto");
    t.clock.now = new Date("2026-12-10T10:30:00Z");
    await t.report([sent("2026-12-10T10:00:00", "2026-12-10T10:06:00")]);
    await t.read("2026-12-10T10:30:00", 506);
    expect(await t.days()).toEqual([]);
    t.clock.now = new Date("2026-12-10T10:40:00Z");
    expect((await t.report([sent("2026-12-10T10:30:00", "2026-12-10T10:36:00")])).status).toBe(200);
    await t.read("2026-12-10T10:40:00", 512);
    expect(await t.days()).toEqual([{ date: "2026-12-10", minutes: 12, hours: { "10": 12 } }]);
  });
});

describe("POST /api/steam/play-times", () => {
  it("refuses sessions that can't be real", async () => {
    const t = await setup();
    t.clock.now = new Date("2026-12-12T12:00:00Z");
    for (const bad of [
      sent("2026-12-10T12:00:00", "2026-12-10T11:00:00"),
      sent("2026-12-10T12:00:00", "2026-12-10T12:00:59"),
      sent("2026-12-10T00:00:00", "2026-12-10T16:00:01"),
      { appId: 0, start: "2026-12-10T10:00:00Z", end: "2026-12-10T11:00:00Z" },
      { appId: APP, start: "yesterday", end: "2026-12-10T11:00:00Z" },
    ]) {
      expect((await t.report([bad])).status, JSON.stringify(bad)).toBe(400);
    }
    const many = Array.from({ length: 1001 }, () => sent("2026-12-10T10:00:00", "2026-12-10T11:00:00"));
    expect((await t.report(many)).status).toBe(400);
    expect(await t.stored()).toBeUndefined();
    expect((await t.report([sent("2026-12-10T00:00:00", "2026-12-10T16:00:00"), sent("2026-12-10T17:00:00", "2026-12-10T17:01:00")])).status).toBe(200);
  });

  it("allows the PC's clock 5 minutes ahead and no more", async () => {
    const t = await testApp({}, { now: () => new Date("2026-12-12T12:00:00Z") });
    closes.push(t.close);
    const post = (end: string) => t.api("/api/steam/play-times", { method: "POST", json: { sessions: [sent("2026-12-12T11:00:00", end)] } });
    expect((await post("2026-12-12T12:05:00")).status).toBe(200);
    const res = await post("2026-12-12T12:05:01");
    expect(res.status).toBe(400);
    expect((await body(res)).error.message).toMatch(/future/);
  });

  it("says when Steam sync isn't set up", async () => {
    const t = await testApp();
    closes.push(t.close);
    const res = await t.api("/api/steam/play-times", { method: "POST", json: { sessions: [sent("2026-12-10T10:00:00", "2026-12-10T11:00:00")] } });
    expect(await body(res)).toEqual({ state: "not-configured", kept: 0, filled: 0, activityId: null });
    expect(await t.db.select().from(meta).where(eq(meta.key, PLAY_TIMES_KEY))).toEqual([]);
  });

  it("takes the API_TOKEN or a browser sign-in, never a read-only token or nobody", async () => {
    const t = await setup();
    const url = `http://localhost${t.env.BASE_PATH}/api/steam/play-times`;
    const json = { "content-type": "application/json" };
    const call = (headers: Record<string, string>) => t.app.request(url, { method: "POST", headers: { ...json, ...headers }, body: JSON.stringify({ sessions: [] }) });
    expect((await call({})).status).toBe(401);
    const login = await t.app.request(`http://localhost${t.env.BASE_PATH}/api/auth/login`, { method: "POST", headers: json, body: JSON.stringify({ username: "admin", password: TEST_PASSWORD }) });
    const cookie = /gt_session=[^;]+/.exec(login.headers.get("set-cookie")!)![0];
    expect((await call({ cookie, "x-gt-client": "test" })).status).toBe(200);
    const made = await t.app.request(`http://localhost${t.env.BASE_PATH}/api/tokens`, { method: "POST", headers: { ...json, cookie, "x-gt-client": "test" }, body: JSON.stringify({ name: "Dashboard" }) });
    const { token } = (await made.json()) as { token: string };
    const refused = await call({ authorization: `Bearer ${token}` });
    expect(refused.status).toBe(403);
    expect((await body(refused)).error.message).toBe("This token is read-only.");
    expect((await t.report([])).status).toBe(200);
  });

  it("is limited with the time reports", async () => {
    const t = await setup();
    for (let i = 0; i < 60; i++) expect((await t.report([])).status).toBe(200);
    const res = await t.api("/api/steam/play-times", { method: "POST", json: { sessions: [] } });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("keeps two weeks of sessions, merged where they overlap, and asks for a sync", async () => {
    const t = await setup();
    t.clock.now = new Date("2026-12-12T12:00:00Z");
    const fresh = () => t.report([sent("2026-12-10T10:00:00", "2026-12-10T11:00:00"), sent("2026-12-10T10:30:00", "2026-12-10T11:30:00"), sent("2026-12-11T10:00:00", "2026-12-11T11:00:00", OTHER)]);
    const res = await t.report([sent("2026-12-09T10:00:00", "2026-12-09T11:00:00")]);
    expect(res.body.kept).toBe(1);
    await fresh();
    await fresh();
    expect((await t.stored())!.sessions.map((s) => [s.appId, s.start.slice(0, 16), s.end.slice(0, 16)])).toEqual([
      [OTHER, "2026-12-11T10:00", "2026-12-11T11:00"],
      [APP, "2026-12-10T10:00", "2026-12-10T11:30"],
      [APP, "2026-12-09T10:00", "2026-12-09T11:00"],
    ]);
    expect(t.soon.mock.calls.map((c) => c[0])).toEqual([[APP], [APP, OTHER], [APP, OTHER]]);
  });

  it("drops what is older than 14 days, on the way in and on the next report", async () => {
    const s = await setup();
    s.clock.now = new Date("2026-12-12T12:00:00Z");
    await s.report([sent("2026-12-01T10:00:00", "2026-12-01T11:00:00")]);
    const old = await s.report([sent("2026-11-20T10:00:00", "2026-11-20T11:00:00")]);
    expect(old.body).toMatchObject({ state: "ok", kept: 0 });
    expect(s.soon).toHaveBeenCalledTimes(1);
    expect((await s.stored())!.sessions).toHaveLength(1);
  });

  it("reads a damaged value as nothing kept, and holds at most 1000 sessions", async () => {
    const t = await setup();
    await t.db.insert(meta).values({ key: PLAY_TIMES_KEY, value: { v: 9, sessions: "?" } });
    const many = Array.from({ length: 1000 }, (_, i) => {
      const start = at("2026-12-01T00:00:00") + i * 180_000;
      return { appId: APP, start: new Date(start).toISOString(), end: new Date(start + 60_000).toISOString() };
    });
    expect((await t.report(many)).body.kept).toBe(1000);
    await t.report([sent("2026-12-09T10:00:00", "2026-12-09T11:00:00")]);
    const stored = (await t.stored())!.sessions;
    expect(stored).toHaveLength(1000);
    expect(stored[0]!.start).toBe("2026-12-09T10:00:00.000Z");
  });

  it("forgets them when Play time from Steam is off, on a restore and on Start fresh", async () => {
    const t = await setup();
    const keep = async () => {
      await t.setMode("ask");
      await t.report([sent("2026-12-09T10:00:00", "2026-12-09T11:00:00")]);
      expect(await t.stored()).toBeDefined();
    };
    await keep();
    await t.setMode("off");
    expect((await t.report([sent("2026-12-09T12:00:00", "2026-12-09T13:00:00")])).body).toEqual({ state: "off", kept: 0, filled: 0, activityId: null });
    expect(await t.stored()).toBeUndefined();
    await keep();
    await t.setMode("off");
    await t.sync.run();
    expect(await t.stored()).toBeUndefined();

    await keep();
    const file = JSON.parse(JSON.stringify(await exportBackup(t.db)));
    expect(JSON.stringify(file)).not.toContain(PLAY_TIMES_KEY);
    expect(JSON.stringify(file)).not.toContain("2026-12-09T10:00:00");
    const zip = Buffer.from(await new Response(await exportZip(t.db, { today: "2026-12-12", timeZone: TZ, dataDir: "/nonexistent" })).arrayBuffer());
    for (const word of [PLAY_TIMES_KEY, "2026-12-09T10:00:00"]) expect(zip.includes(Buffer.from(word))).toBe(false);
    await restoreBackup(t.db, file, "ui");
    expect(await t.stored()).toBeUndefined();
    await keep();
    await resetAllData(t.db, "ui");
    expect(await t.stored()).toBeUndefined();
  });
});

describe("filling in the time of day", () => {
  /** Days from Steam without hours (read far apart), one typed in, and one that has its hours. */
  async function logged() {
    const t = await setup();
    await t.read("2026-12-10T20:00:00", 560);
    await t.read("2026-12-11T20:00:00", 590);
    const [pt] = await t.db.select().from(playSessions);
    await t.db.insert(playSessions).values({ playthroughId: pt!.playthroughId, playedOn: "2026-12-09", minutes: 30, source: "steam", hours: { "8": 30 } });
    await t.api(`/api/playthroughs/${pt!.playthroughId}/sessions`, { method: "POST", json: { duration: 25, playedOn: "2026-12-10" } });
    t.clock.now = new Date("2026-12-12T09:00:00Z");
    const sessions = [
      sent("2026-12-09T18:00:00", "2026-12-09T19:00:00"),
      // 90 minutes on a day with 60: both hours shrink alike.
      sent("2026-12-10T18:00:00", "2026-12-10T18:30:00"),
      sent("2026-12-10T19:00:00", "2026-12-10T20:00:00"),
      // 20 of this day's 30: the rest stays unknown. The same session twice counts once.
      sent("2026-12-11T19:00:00", "2026-12-11T19:20:00"),
      sent("2026-12-11T19:00:00", "2026-12-11T19:20:00"),
      sent("2026-12-08T10:00:00", "2026-12-08T11:00:00"),
      sent("2026-12-10T10:00:00", "2026-12-10T11:00:00", OTHER),
    ];
    const rows = async () => (await t.days()).map((r) => [r.date, r.minutes, r.hours]);
    return { ...t, sessions, rows };
  }

  it("sets hours only on Steam days that had none, as one change with Undo", async () => {
    const t = await logged();
    const before = await t.rows();
    const res = await t.report(t.sessions, true);
    expect(res.body).toMatchObject({ state: "ok", kept: 0, filled: 2 });
    expect(await t.rows()).toEqual([
      ["2026-12-09", 30, { "8": 30 }],
      ["2026-12-10", 60, { "18": 20, "19": 40 }],
      ["2026-12-10", 25, null],
      ["2026-12-11", 30, { "19": 20 }],
    ]);
    expect(await t.stored()).toBeUndefined();
    expect(t.soon).not.toHaveBeenCalled();
    const [act] = await t.db.select().from(activity).where(eq(activity.action, "session.timeOfDay"));
    expect(act).toMatchObject({ id: res.body.activityId, summary: "Filled in the time of day for 2 days" });

    // Nothing left to fill: no activity.
    expect((await t.report(t.sessions, true)).body).toEqual({ state: "ok", kept: 0, filled: 0, activityId: null });
    expect(await t.db.select().from(activity).where(eq(activity.action, "session.timeOfDay"))).toHaveLength(1);

    expect((await t.api(`/api/activity/${res.body.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.rows()).toEqual(before);
  });
});

describe("reading Steam soon", () => {
  const MIN = 60_000;
  function soon(answers: boolean[] = []) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const start = Date.now();
    const reads: [number, number[]][] = [];
    const reader = new SoonReads(async (apps: Asked) => {
      reads.push([(Date.now() - start) / 1000, [...apps.keys()]]);
      return answers.shift() ?? false;
    });
    return { reader, reads, pass: (ms: number) => vi.advanceTimersByTimeAsync(ms) };
  }

  it("reads after 30 seconds, 3 and 10 minutes while nothing shows, then stops", async () => {
    const t = soon();
    t.reader.ask([APP]);
    await t.pass(29_000);
    expect(t.reads).toEqual([]);
    await t.pass(60 * MIN);
    expect(t.reads).toEqual([[30, [APP]], [180, [APP]], [600, [APP]]]);
  });

  it("stops once Steam shows something", async () => {
    const t = soon([false, true]);
    t.reader.ask([APP]);
    await t.pass(60 * MIN);
    expect(t.reads).toEqual([[30, [APP]], [180, [APP]]]);
  });

  it("joins asks that come while one is waiting", async () => {
    const t = soon([true]);
    t.reader.ask([APP]);
    await t.pass(10_000);
    t.reader.ask([OTHER]);
    await t.pass(60 * MIN);
    expect(t.reads).toEqual([[30, [APP, OTHER]]]);
  });

  it("brings a far read forward for a new ask, never to more than one a minute", async () => {
    const t = soon([false, false, true]);
    t.reader.ask([APP]);
    await t.pass(35_000); // read at 30, next at 180
    t.reader.ask([OTHER]);
    await t.pass(60 * MIN);
    // 30 s after the ask would be 65; a minute after the last read is 90.
    expect(t.reads).toEqual([[30, [APP]], [90, [APP, OTHER]], [240, [APP, OTHER]]]);
  });

  it("does nothing for an empty ask or after stop", async () => {
    const t = soon();
    t.reader.ask([]);
    await t.pass(60 * MIN);
    t.reader.ask([APP]);
    t.reader.stop();
    t.reader.ask([APP]);
    await t.pass(60 * MIN);
    expect(t.reads).toEqual([]);
  });

  it("asks Steam once when the gain is already there, and again when it isn't", async () => {
    const t = await setup();
    t.soon.mockRestore();
    const reads = () => t.f.requests.filter((u) => u.includes("GetOwnedGames")).length;
    const had = reads();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const settle = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      // The sync's own work runs on real promises; give it until it is done.
      for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r));
    };
    t.f.owned[APP] = { name: "Quiet Orchard", min: 530 };
    t.sync.soon([APP]);
    await settle(30_000);
    expect(reads()).toBe(had + 1);
    expect(await t.days()).toMatchObject([{ minutes: 30 }]);
    await settle(3600_000);
    expect(reads()).toBe(had + 1);

    t.sync.soon([APP]);
    for (const wait of [60_000, 150_000, 420_000, 3600_000]) await settle(wait);
    expect(reads()).toBe(had + 4);
    t.sync.stop();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createApp } from "../src/app.ts";
import type { DbHandle } from "../src/db/client.ts";
import { notifications } from "../src/db/schema.ts";
import { loadEnv } from "../src/env.ts";
import { buildDigest, type DigestInput } from "../src/notify/digest.ts";
import { Notifier, type FetchLike } from "../src/notify/notifier.ts";
import { sendDigestIfDue, sendStaleNudges, startNudgeScheduler } from "../src/notify/nudges.ts";
import { planStale, type StaleCandidate } from "../src/notify/stale.ts";
import { addSession, createGame, saveSettings, startPlaying } from "../src/services/index.ts";
import { testDb } from "./helpers.ts";

const handles: DbHandle[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const h of handles.splice(0)) await h.close();
});

const cand = (o: Partial<StaleCandidate> = {}): StaleCandidate => ({ gameId: 1, title: "Hades", lastPlayedOn: "2026-12-01", startedOn: "2026-11-01", ...o });

describe("planStale", () => {
  it("nudges only at or past the threshold, using the start date when never played", () => {
    expect(planStale([cand({ lastPlayedOn: "2026-12-09" })], 14, "2026-12-14", {}).send).toEqual([]);
    expect(planStale([cand()], 14, "2026-12-15", {}).send).toEqual([{ gameId: 1, title: "Hades", idleDays: 14 }]);
    expect(planStale([cand({ lastPlayedOn: null, startedOn: "2026-11-30" })], 14, "2026-12-14", {}).send).toHaveLength(1);
    expect(planStale([cand({ lastPlayedOn: null, startedOn: null })], 14, "2026-12-30", {}).send).toEqual([]);
  });

  it("doesn't resend in the same spell, then once more at twice the threshold", () => {
    const first = planStale([cand()], 14, "2026-12-15", {});
    const again = planStale([cand()], 14, "2026-12-20", first.state);
    expect(again.send).toEqual([]);
    const twice = planStale([cand()], 14, "2026-12-29", again.state);
    expect(twice.send).toEqual([{ gameId: 1, title: "Hades", idleDays: 28 }]);
    expect(planStale([cand()], 14, "2027-01-20", twice.state).send).toEqual([]);
  });

  it("resets when the game is played again", () => {
    const first = planStale([cand()], 14, "2026-12-15", {});
    const played = planStale([cand({ lastPlayedOn: "2026-12-16" })], 14, "2026-12-17", first.state);
    expect(played.send).toEqual([]);
    expect(played.state).toEqual({});
    expect(planStale([cand({ lastPlayedOn: "2026-12-16" })], 14, "2026-12-30", played.state).send).toHaveLength(1);
  });
});

describe("buildDigest", () => {
  const base: DigestInput = {
    ref: "2026-12-20",
    sessions: [
      { playedOn: "2026-12-14", minutes: 120, gameId: 1, title: "Hades" },
      { playedOn: "2026-12-16", minutes: 90, gameId: 2, title: "Celeste" },
      { playedOn: "2026-12-18", minutes: 60, gameId: 1, title: "Hades" },
      { playedOn: "2026-12-10", minutes: 150, gameId: 2, title: "Celeste" },
    ],
    unlocks: [{ gameId: 1, name: "Escape", unlockedOn: "2026-12-15" }, { gameId: 1, name: "Old", unlockedOn: "2026-12-01" }],
    finished: ["Celeste"],
    priceDrops: 2,
    staleCount: 1,
  };
  it("covers hours against last week, the top game and the counts", () => {
    const d = buildDigest(base);
    expect(d.title).toBe("Your week in games");
    expect(d.body.split("\n")).toEqual([
      "- Played 4h 30m, 2h 00m more than the week before (2h 30m).",
      "- Top game: Hades (3h 00m).",
      "- 3 sessions on 3 days.",
      "- 1 achievement unlocked.",
      "- Finished: Celeste.",
      "- 2 wishlist price drops.",
      "- 1 game gone stale in Now playing.",
    ]);
  });
  it("sets an unfinished week against the same days of the week before", () => {
    const before = [{ playedOn: "2026-12-07", minutes: 60, gameId: 1, title: "Hades" }, { playedOn: "2026-12-12", minutes: 600, gameId: 1, title: "Hades" }];
    const soFar = (ref: string, sessions = before) => buildDigest({ ref, sessions, unlocks: [], finished: [], priceDrops: 0, staleCount: 0 }).body.split("\n")[0];
    expect(soFar("2026-12-14")).toBe("- Nothing logged yet this week. The week before: 11h 00m.");
    expect(soFar("2026-12-15", [...before, { playedOn: "2026-12-14", minutes: 90, gameId: 1, title: "Hades" }])).toBe("- Played 1h 30m, 0h 30m more than by this point the week before (1h 00m).");
    // A finished week (Sunday) is compared whole, as before.
    expect(soFar("2026-12-20")).toBe("- Played 0h 00m, 11h 00m less than the week before (11h 00m).");
  });
  it("is short on a quiet week", () => {
    expect(buildDigest({ ref: "2026-12-20", sessions: [], unlocks: [], finished: [], priceDrops: 0, staleCount: 0 }).body).toBe("- No play logged this week or the week before.");
  });
});

async function setup(channels = true) {
  const handle = await testDb();
  handles.push(handle);
  const calls: string[] = [];
  const fetch: FetchLike = async (url) => {
    calls.push(url);
    return new Response("ok");
  };
  const notifier = new Notifier({ db: handle.db, ntfyUrl: channels ? "https://ntfy.example/t" : null, appUrl: "https://games.example.com", fetch, retryDelayMs: 1 });
  return { db: handle.db, notifier, calls };
}

async function playing(db: DbHandle["db"], title: string, lastPlayed: string) {
  const { result: g } = await createGame(db, { title }, "ui");
  const { result: r } = await startPlaying(db, g.id, { target: "Main", startedOn: "2026-10-01", today: "2026-10-01" }, "ui");
  await addSession(db, r.playthrough!.id, { minutes: 60, playedOn: lastPlayed, today: lastPlayed }, "ui");
  return g.id;
}

describe("sendStaleNudges", () => {
  it("sends once per spell with a link, honours the toggle and the channel default", async () => {
    const t = await setup();
    const id = await playing(t.db, "Hades", "2026-12-01");
    expect(await sendStaleNudges(t.db, t.notifier, "2026-12-14")).toBe(0);
    expect(await sendStaleNudges(t.db, t.notifier, "2026-12-15")).toBe(1);
    expect(await sendStaleNudges(t.db, t.notifier, "2026-12-16")).toBe(0);
    const [row] = await t.db.select().from(notifications);
    expect(row).toMatchObject({ kind: "stale", title: "Still playing Hades?", body: "Last played 14 days ago.", url: `/playing?game=${id}` });
    await saveSettings(t.db, { notify: { stale: false } }, "ui");
    expect(await sendStaleNudges(t.db, t.notifier, "2027-02-01")).toBe(0);
  });
  it("is off by default without a channel", async () => {
    const t = await setup(false);
    await playing(t.db, "Hades", "2026-12-01");
    expect(await sendStaleNudges(t.db, t.notifier, "2026-12-30")).toBe(0);
    await saveSettings(t.db, { notify: { stale: true } }, "ui");
    expect(await sendStaleNudges(t.db, t.notifier, "2026-12-30")).toBe(1);
  });
});

describe("digest timing", () => {
  it("goes out once, on its day, from its hour", async () => {
    const t = await setup();
    const mon = (minutes: number, date = "2026-12-21") => ({ date, minutes });
    expect(await sendDigestIfDue(t.db, t.notifier, mon(8 * 60 + 59))).toBe(false);
    expect(await sendDigestIfDue(t.db, t.notifier, { date: "2026-12-22", minutes: 600 })).toBe(false);
    expect(await sendDigestIfDue(t.db, t.notifier, mon(9 * 60))).toBe(true);
    expect(await sendDigestIfDue(t.db, t.notifier, mon(10 * 60))).toBe(false);
    expect(await sendDigestIfDue(t.db, t.notifier, mon(9 * 60, "2026-12-28"))).toBe(true);
    await saveSettings(t.db, { notify: { digestDay: 3, digestHour: 18 } }, "ui");
    expect(await sendDigestIfDue(t.db, t.notifier, mon(20 * 60, "2027-01-04"))).toBe(false);
    expect(await sendDigestIfDue(t.db, t.notifier, mon(17 * 60, "2027-01-06"))).toBe(false);
    expect(await sendDigestIfDue(t.db, t.notifier, mon(18 * 60, "2027-01-06"))).toBe(true);
    expect((await t.db.select().from(notifications).where(eq(notifications.title, "Your week in games"))).length).toBe(3);
  });

  it("the scheduler follows a fake clock", async () => {
    vi.useFakeTimers();
    const t = await setup();
    let now = new Date("2026-12-21T08:00:00Z"); // Monday 08:00 UTC
    const s = startNudgeScheduler({ db: t.db, notifier: t.notifier, timeZone: "UTC", now: () => now, firstMs: 1000 });
    expect((await s.runNow()).digest).toBe(false);
    now = new Date("2026-12-21T09:30:00Z");
    expect((await s.runNow()).digest).toBe(true);
    expect((await s.runNow()).digest).toBe(false);
    s.stop();
  });
});

describe("POST /api/notifications/test-digest", () => {
  it("puts a digest in the inbox", async () => {
    const t = await setup();
    const env = loadEnv({ DATABASE_URL: "pglite://memory", AUTH_MODE: "none" } as NodeJS.ProcessEnv);
    const app = createApp({ db: t.db, env, ping: async () => {}, today: () => "2026-12-12", version: "t", notifier: t.notifier });
    const res = await app.request("/api/notifications/test-digest", { method: "POST", headers: { "x-gt-client": "1" } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { result: { sent: string[] } }).result.sent).toEqual(["ntfy"]);
    const [row] = await t.db.select().from(notifications);
    expect(row).toMatchObject({ kind: "digest", title: "Your week in games" });
    expect(t.calls).toEqual(["https://ntfy.example/t"]);
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { completions, playSessions, playthroughs, suggestions, timeLinks, timeSources } from "../src/db/schema.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { reportTime, updateLink, type TimeCtx } from "../src/time/ingest.ts";
import { body, setupSync, type Fake } from "./steam-helpers.ts";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  const c = close;
  close = undefined;
  await c?.();
});
const base = (): Fake => ({ requests: [], owned: {}, wishlist: [], store: {} });

async function setup(f = base()) {
  const t = await setupSync(f);
  close = t.close;
  /** A game that was played and completed today. */
  const completed = async (title: string, extra: Parameters<typeof t.add>[1] = {}) => {
    const g = await t.add({ title }, extra);
    await t.api(`/api/games/${g.id}/start`, { method: "POST", json: { target: "Main" } });
    expect((await t.api(`/api/games/${g.id}/complete`, { method: "POST", json: { score: 8 } })).status).toBe(200);
    return g;
  };
  const open = () => t.db.select().from(suggestions).where(eq(suggestions.kind, "start_playing"));
  const at = (iso: string): TimeCtx => ({ now: new Date(iso), timeZone: "Europe/London", actor: "api" });
  return { ...t, completed, open, at };
}
type T = Awaited<ReturnType<typeof setup>>;
const accept = (t: T, id: number, mode: "continue" | "new") => t.api(`/api/suggestions/${id}/accept?mode=${mode}`, { method: "POST" });

describe("time for a completed game is a closed-run suggestion", () => {
  it("Steam: suggests Continue (the default) or New run, never starts it, even in auto mode", async () => {
    const f = base();
    f.owned[20] = { name: "Celeste", min: 100 };
    const t = await setup(f);
    await t.setMode("auto");
    const g = await t.completed("Celeste", { steamAppId: 20, steamPlaytimeMin: 100 });
    f.owned[20] = { name: "Celeste", min: 190 };
    await t.sync.run();
    expect((await t.row(g.id)).status).toBe("completed");
    const [s] = await t.open();
    expect(s!.payload).toMatchObject({ playedMin: 90, hasRuns: true, runMode: "continue" });
    expect(await t.db.select().from(playSessions)).toHaveLength(0);
    // It stays listed for the completed game.
    expect(((await body(await t.api("/api/suggestions"))) as { items: unknown[] }).items).toHaveLength(1);
    // More play adds to the same suggestion.
    f.owned[20] = { name: "Celeste", min: 220 };
    await t.sync.run();
    expect(await t.open()).toHaveLength(1);
    expect((await t.open())[0]!.payload).toMatchObject({ playedMin: 120 });

    expect((await accept(t, s!.id, "continue")).status).toBe(200);
    expect((await t.row(g.id)).status).toBe("playing");
    expect(await t.db.select().from(completions).where(eq(completions.gameId, g.id))).toHaveLength(1);
    const pts = await t.db.select().from(playthroughs).where(eq(playthroughs.gameId, g.id));
    expect(pts).toHaveLength(1);
    expect(pts[0]).toMatchObject({ active: true });
    expect((await t.db.select().from(playSessions)).reduce((n, x) => n + x.minutes, 0)).toBe(120);
  });

  it("Steam: New run starts a run holding just the pending minutes; a gain under 10 minutes waits", async () => {
    const f = base();
    f.owned[20] = { name: "Celeste", min: 100 };
    const t = await setup(f);
    const g = await t.completed("Celeste", { steamAppId: 20, steamPlaytimeMin: 100 });
    f.owned[20] = { name: "Celeste", min: 105 };
    await t.sync.run();
    expect(await t.open()).toHaveLength(0);
    f.owned[20] = { name: "Celeste", min: 160 };
    await t.sync.run();
    const [s] = await t.open();
    expect(s!.payload).toMatchObject({ playedMin: 60 });
    expect((await accept(t, s!.id, "new")).status).toBe(200);
    const pts = await t.db.select().from(playthroughs).where(eq(playthroughs.gameId, g.id));
    expect(pts.filter((p) => p.active)).toHaveLength(1);
    expect(await t.db.select().from(completions).where(eq(completions.gameId, g.id))).toHaveLength(1);
    expect((await t.db.select().from(playSessions)).map((x) => x.minutes)).toEqual([60]);
  });

  it("/api/time/report: a completed game gets the suggestion, even in auto mode; Ignore drops it", async () => {
    const t = await setup();
    await t.setMode("auto");
    const g = await t.completed("Hades");
    await t.api("/api/time/report", { method: "POST", json: { source: "Prism", kind: "prism", key: "Hades", name: "Hades", totalMin: 100 } });
    const l = (await t.db.select().from(timeLinks))[0]!;
    await t.db.update(timeLinks).set({ gameId: g.id }).where(eq(timeLinks.id, l.id));
    const r = await body(await t.api("/api/time/report", { method: "POST", json: { source: "Prism", key: "Hades", totalMin: 160 } }));
    expect(r).toMatchObject({ linked: true, addedMin: 0, outcome: "suggested" });
    expect((await t.row(g.id)).status).toBe("completed");
    const [s] = await t.open();
    expect(s!.reason).toMatch(/1h 00m on Prism/);
    expect(s!.payload).toMatchObject({ playedMin: 60, source: "prism", hasRuns: true, runMode: "continue" });
    expect(await t.db.select().from(playSessions)).toHaveLength(0);
    // Accepting Continue keeps the source on the day rows.
    expect((await accept(t, s!.id, "continue")).status).toBe(200);
    expect((await t.row(g.id)).status).toBe("playing");
    // Just after midnight the hour is split over two days, so look at the total.
    const kept = await t.db.select().from(playSessions);
    expect(kept.reduce((n, x) => n + x.minutes, 0)).toBe(60);
    expect(kept.every((x) => x.source === "prism")).toBe(true);

    const h = await t.completed("Inside");
    await t.api("/api/time/report", { method: "POST", json: { source: "Prism", key: "Inside", totalMin: 10 } });
    await t.db.update(timeLinks).set({ gameId: h.id }).where(eq(timeLinks.externalKey, "Inside"));
    await t.api("/api/time/report", { method: "POST", json: { source: "Prism", key: "Inside", totalMin: 70 } });
    const sug = (await t.open()).find((x) => x.gameId === h.id)!;
    expect((await t.api(`/api/suggestions/${sug.id}/dismiss`, { method: "POST" })).status).toBe(200);
    expect((await t.row(h.id)).status).toBe("completed");
    expect(await t.db.select().from(playSessions)).toHaveLength(kept.length);
  });
});

describe("backup: time sources and keys", () => {
  it("round-trips sources, keys, pending time and ignored keys; an old backup leaves them alone", async () => {
    const t = await setup();
    const g = await t.add({ title: "Hades", status: "playing" });
    await reportTime(t.db, t.at("2026-12-12T10:00:00Z"), { source: "Prism", kind: "prism", key: "a", name: "Hades", totalMin: 10 });
    await reportTime(t.db, t.at("2026-12-12T11:00:00Z"), { source: "Prism", kind: "prism", key: "a", totalMin: 40 }); // 30m kept
    await reportTime(t.db, t.at("2026-12-12T10:00:00Z"), { source: "Prism", kind: "prism", key: "b", name: "Other", totalMin: 5 });
    await reportTime(t.db, t.at("2026-12-12T10:00:00Z"), { source: "Playnite", kind: "playnite", key: "c", name: "Linked", totalMin: 5 });
    const links = await t.db.select().from(timeLinks);
    const byKey = (k: string) => links.find((l) => l.externalKey === k)!;
    await updateLink(t.db, t.at("2026-12-12T12:00:00Z"), byKey("c").id, { gameId: g.id });
    await updateLink(t.db, t.at("2026-12-12T12:00:00Z"), byKey("b").id, { ignored: true });
    const before = { s: await t.db.select().from(timeSources).orderBy(timeSources.id), l: await t.db.select().from(timeLinks).orderBy(timeLinks.id) };

    const file = JSON.parse(JSON.stringify(await exportBackup(t.db)));
    expect(file.timeSources).toHaveLength(2);
    expect(JSON.stringify(file)).not.toMatch(/token|secret/i);
    await restoreBackup(t.db, file);
    const after = { s: await t.db.select().from(timeSources).orderBy(timeSources.id), l: await t.db.select().from(timeLinks).orderBy(timeLinks.id) };
    expect(after).toEqual(before);
    expect(after.l.find((l) => l.externalKey === "a")!.pending).toEqual([{ date: "2026-12-12", minutes: 30 }]);
    expect(after.l.find((l) => l.externalKey === "b")!.ignored).toBe(true);
    expect(after.l.find((l) => l.externalKey === "c")!.gameId).toBe(g.id);
    // New keys still get fresh ids after a restore.
    await reportTime(t.db, t.at("2026-12-12T13:00:00Z"), { source: "Prism", key: "d", totalMin: 1 });
    expect((await t.db.select().from(timeLinks)).length).toBe(4);

    // A backup from before time sources has neither section: the sources you have stay.
    delete file.timeSources;
    delete file.timeLinks;
    await restoreBackup(t.db, file);
    expect((await t.db.select().from(timeSources)).length).toBe(2);
    expect((await t.db.select().from(timeLinks)).length).toBeGreaterThanOrEqual(3);
  });
});

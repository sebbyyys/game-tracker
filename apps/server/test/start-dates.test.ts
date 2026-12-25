import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { planSeedImport } from "@gt/core/server";
import { undo } from "../src/activity.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import type { Db, DbHandle } from "../src/db/client.ts";
import { parseSheetExport } from "../src/import/sheet.ts";
import { applyImportPlan } from "../src/import/write.ts";
import { ValidationError, createGame, listGames, markComplete, startPlaying, updateCompletion, updatePlaythrough } from "../src/services/index.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

const today = "2026-12-12";
let h: DbHandle;
let db: Db;
beforeEach(async () => {
  h = await testDb();
  db = h.db;
});
afterEach(async () => {
  await h.close();
});

describe("migration 0011", () => {
  it("is in the journal and adds both columns", () => {
    const dir = fileURLToPath(new URL("../drizzle/", import.meta.url));
    const journal = JSON.parse(readFileSync(`${dir}meta/_journal.json`, "utf8")) as { entries: { tag: string }[] };
    expect(journal.entries.map((e) => e.tag)).toContain("0011_start_dates");
    const sql = readFileSync(`${dir}0011_start_dates.sql`, "utf8");
    expect(sql).toContain('"completions" ADD COLUMN "started_on" date');
    expect(sql).toContain('"playthroughs" ADD COLUMN "on_hold" boolean DEFAULT false NOT NULL');
  });
});

describe("markComplete start dates", () => {
  it("falls back to the active playthrough's start, and an explicit date wins", async () => {
    const { result: a } = await createGame(db, { title: "A" }, "ui");
    await startPlaying(db, a.id, { target: "Main", startedOn: "2026-12-01", today }, "ui");
    const done = await markComplete(db, a.id, { completedOn: "2026-12-10", today }, "ui");
    expect(done.result.completion).toMatchObject({ startedOn: "2026-12-01", completedOn: "2026-12-10" });

    const { result: b } = await createGame(db, { title: "B" }, "ui");
    await startPlaying(db, b.id, { target: "Main", startedOn: "2026-12-01", today }, "ui");
    expect((await markComplete(db, b.id, { startedOn: "2026-12-05", today }, "ui")).result.completion.startedOn).toBe("2026-12-05");

    const { result: c } = await createGame(db, { title: "C" }, "ui");
    await startPlaying(db, c.id, { target: "Main", startedOn: "2026-12-01", today }, "ui");
    expect((await markComplete(db, c.id, { startedOn: null, today }, "ui")).result.completion.startedOn).toBeNull();

    const { result: d } = await createGame(db, { title: "D" }, "ui");
    expect((await markComplete(db, d.id, { today }, "ui")).result.completion.startedOn).toBeNull();
  });

  it("rejects a start after the finish, and undo still works", async () => {
    const { result: g } = await createGame(db, { title: "A" }, "ui");
    await startPlaying(db, g.id, { target: "Main", startedOn: "2026-12-11", today }, "ui");
    await expect(markComplete(db, g.id, { completedOn: "2026-12-05", today }, "ui")).rejects.toThrow(ValidationError);
    await expect(markComplete(db, g.id, { startedOn: "2026-12-13", today }, "ui")).rejects.toThrow(/start date can't be after/);
    const ok = await markComplete(db, g.id, { startedOn: "2026-12-12", completedOn: "2026-12-12", today }, "ui");
    await undo(db, ok.activityId, "ui");
    expect((await listGames(db, { status: "playing" })).length).toBe(1);
  });

  it("validates and undoes completion edits", async () => {
    const { result: g } = await createGame(db, { title: "A" }, "ui");
    const { result } = await markComplete(db, g.id, { completedOn: "2026-12-10", today }, "ui");
    const id = result.completion.id;
    await expect(updateCompletion(db, id, { startedOn: "2026-12-11" }, today, "ui")).rejects.toThrow(ValidationError);
    await expect(updateCompletion(db, id, { completedOn: "2026-12-01", startedOn: "2026-12-02" }, today, "ui")).rejects.toThrow(ValidationError);
    const set = await updateCompletion(db, id, { startedOn: "2026-12-03" }, today, "ui");
    expect(set.result.startedOn).toBe("2026-12-03");
    await undo(db, set.activityId, "ui");
    const cleared = await updateCompletion(db, id, { startedOn: null }, today, "ui");
    expect(cleared.result.startedOn).toBeNull();
  });
});

describe("on hold", () => {
  it("PATCH /api/playthroughs/{id} sets onHold and undo restores it; the playing view exposes it", async () => {
    const t = await testApp();
    try {
      const { result: g } = await createGame(t.db, { title: "Hades", hltbMainMin: 600 }, "ui");
      const { result: s } = await startPlaying(t.db, g.id, { target: "Main", startedOn: "2026-10-01", today }, "ui");
      const ptId = s.playthrough!.id;
      const res = await t.api(`/api/playthroughs/${ptId}`, { method: "PATCH", json: { onHold: true } });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { result: { onHold: boolean }; activityId: number };
      expect(body.result.onHold).toBe(true);
      const view = (await (await t.api("/api/views/playing")).json()) as { rows: { row: { onHold: boolean; stale: boolean } }[] };
      expect(view.rows[0]!.row).toMatchObject({ onHold: true, stale: false });
      const bad = await t.api(`/api/playthroughs/${ptId}`, { method: "PATCH", json: { onHold: "yes" } });
      expect(bad.status).toBe(400);
      const un = await t.api(`/api/activity/${body.activityId}/undo`, { method: "POST", headers: { "x-gt-client": "1" } });
      expect(un.status).toBe(200);
      const after = (await (await t.api("/api/views/playing")).json()) as { rows: { row: { onHold: boolean; stale: boolean } }[] };
      expect(after.rows[0]!.row).toMatchObject({ onHold: false, stale: true });
    } finally {
      await t.close();
    }
  });

  it("service patch round-trips", async () => {
    const { result: g } = await createGame(db, { title: "A" }, "ui");
    const { result: s } = await startPlaying(db, g.id, { target: "Main", today }, "ui");
    const r = await updatePlaythrough(db, s.playthrough!.id, { onHold: true }, today, "ui");
    expect(r.result.onHold).toBe(true);
    await undo(db, r.activityId, "ui");
  });
});

describe("backup", () => {
  it("round-trips startedOn and onHold", async () => {
    const { result: a } = await createGame(db, { title: "A" }, "ui");
    const { result: b } = await createGame(db, { title: "B" }, "ui");
    const { result: s } = await startPlaying(db, a.id, { target: "Main", startedOn: "2026-12-01", today }, "ui");
    await updatePlaythrough(db, s.playthrough!.id, { onHold: true }, today, "ui");
    await startPlaying(db, b.id, { target: "Main", startedOn: "2026-11-01", today }, "ui");
    await markComplete(db, b.id, { completedOn: "2026-12-02", today }, "ui");
    const backup = await exportBackup(db);
    expect(backup.completions[0]).toMatchObject({ startedOn: "2026-11-01" });
    expect(backup.playthroughs.find((p) => p.onHold === true)).toBeTruthy();
    const t = await testDb();
    try {
      await restoreBackup(t.db, JSON.parse(JSON.stringify(backup)), "ui");
      const again = await exportBackup(t.db);
      expect(again.completions).toEqual(backup.completions);
      expect(again.playthroughs).toEqual(backup.playthroughs);
    } finally {
      await t.close();
    }
  });

  it("restores older backups that lack the new fields", async () => {
    const { result: a } = await createGame(db, { title: "A" }, "ui");
    await startPlaying(db, a.id, { target: "Main", startedOn: "2026-12-01", today }, "ui");
    const { result: b } = await createGame(db, { title: "B" }, "ui");
    await markComplete(db, b.id, { completedOn: "2026-12-02", today }, "ui");
    const old = JSON.parse(JSON.stringify(await exportBackup(db))) as { playthroughs: Record<string, unknown>[]; completions: Record<string, unknown>[] };
    for (const p of old.playthroughs) delete p.onHold;
    for (const c of old.completions) delete c.startedOn;
    const t = await testDb();
    try {
      await restoreBackup(t.db, old, "ui");
      const back = await exportBackup(t.db);
      expect(back.playthroughs[0]).toMatchObject({ onHold: false });
      expect(back.completions[0]).toMatchObject({ startedOn: null });
    } finally {
      await t.close();
    }
  });
});

describe("sheet import", () => {
  const csv = (s: string) => ({ name: "Completed.csv", data: new TextEncoder().encode(s) });
  it("reads a Started column into completions and re-imports without duplicates", async () => {
    const file = csv("Game,Started,Date Completed,Hours\nCeleste,2026-11-01,2026-11-20,10\nHades,,2026-12-01,20\n");
    const plan = planSeedImport((await parseSheetExport([file])).seed);
    expect(plan.games.find((g) => g.game.title === "Celeste")!.completions[0]).toMatchObject({ startedOn: "2026-11-01", completedOn: "2026-11-20" });
    expect(plan.games.find((g) => g.game.title === "Hades")!.completions[0]!.startedOn).toBeNull();
    await applyImportPlan(db, plan, { mode: "merge", source: "cli", label: "x" });
    const again = await applyImportPlan(db, plan, { mode: "merge", source: "cli", label: "x" });
    expect(again.created).toEqual({ games: 0, playthroughs: 0, completions: 0, achievements: 0, lookup: 0 });
    const backup = await exportBackup(db);
    expect(backup.completions).toHaveLength(2);
    expect(backup.completions.map((c) => c.startedOn).sort()).toEqual(["2026-11-01", null]);
  });

  it("accepts the other header spellings", async () => {
    for (const h of ["Start Date", "Date Started", "Started On"]) {
      const plan = planSeedImport((await parseSheetExport([csv(`Game,${h},Date Completed\nCeleste,2026-11-01,2026-11-20\n`)])).seed);
      expect(plan.games[0]!.completions[0]!.startedOn).toBe("2026-11-01");
    }
  });
});

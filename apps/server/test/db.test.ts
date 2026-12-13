import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { schema } from "../src/db/client.ts";
import { testDb } from "./helpers.ts";

describe("database", () => {
  it("migrates and enforces one active playthrough per game", async () => {
    const { db, close } = await testDb();
    const [g] = await db.insert(schema.games).values({ title: "Celeste", titleKey: "celeste" }).returning();
    await db.insert(schema.playthroughs).values({ gameId: g!.id });
    await expect(db.insert(schema.playthroughs).values({ gameId: g!.id })).rejects.toThrow();
    const r = await db.execute(sql`select count(*)::int as n from playthroughs`);
    expect((r as unknown as { rows: { n: number }[] }).rows[0]!.n).toBe(1);
    await close();
  });

  it("rejects out-of-range values", async () => {
    const { db, close } = await testDb();
    await expect(
      db.insert(schema.games).values({ title: "X", titleKey: "x", status: "nope" }),
    ).rejects.toThrow();
    await close();
  });
});

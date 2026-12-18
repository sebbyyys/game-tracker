import { describe, expect, it } from "vitest";
import { coerceSettings } from "../src/services/settings.ts";
import { testApp } from "./app-helpers.ts";

describe("settings: playing.showTimeLeft", () => {
  it("is on by default, and an older stored document without it still reads", async () => {
    const t = await testApp();
    try {
      const s = (await (await t.api("/api/settings")).json()) as { playing: { showTimeLeft: boolean } };
      expect(s.playing).toEqual({ showTimeLeft: true, pinnedGameId: null });
    } finally {
      await t.close();
    }
    const { playing: _p, ...old } = coerceSettings(null);
    expect(coerceSettings(old).playing).toEqual({ showTimeLeft: true, pinnedGameId: null });
  });

  it("can be switched off and back on through the API, and a partial update keeps the rest", async () => {
    const t = await testApp();
    try {
      const off = await t.api("/api/settings", { method: "PUT", json: { playing: { showTimeLeft: false } } });
      expect(off.status).toBe(200);
      const after = (await (await t.api("/api/settings")).json()) as { playing: { showTimeLeft: boolean }; yearlyGoal: number };
      expect(after.playing.showTimeLeft).toBe(false);
      await t.api("/api/settings", { method: "PUT", json: { yearlyGoal: 41 } });
      expect(((await (await t.api("/api/settings")).json()) as { playing: { showTimeLeft: boolean } }).playing.showTimeLeft).toBe(false);
      await t.api("/api/settings", { method: "PUT", json: { playing: { showTimeLeft: true } } });
      expect(((await (await t.api("/api/settings")).json()) as { playing: { showTimeLeft: boolean } }).playing.showTimeLeft).toBe(true);
    } finally {
      await t.close();
    }
  });
});

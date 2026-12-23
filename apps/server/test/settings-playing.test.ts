import { describe, expect, it } from "vitest";
import { coerceSettings } from "../src/services/settings.ts";
import { testApp } from "./app-helpers.ts";

type Playing = { playing: Record<string, unknown>; yearlyGoal: number };
const OFF = { showProgress: false, pinnedGameId: null };

describe("settings: playing.showProgress", () => {
  it("is off by default, and a saved showTimeLeft from before is dropped without switching it on", async () => {
    const t = await testApp();
    try {
      const s = (await (await t.api("/api/settings")).json()) as Playing;
      expect(s.playing).toEqual(OFF);
      // An older client still sending the old key changes nothing.
      await t.api("/api/settings", { method: "PUT", json: { playing: { showTimeLeft: true } } });
      expect(((await (await t.api("/api/settings")).json()) as Playing).playing).toEqual(OFF);
    } finally {
      await t.close();
    }
    // What a stored row or a backup from before looks like: the old default, `showTimeLeft: true`.
    const old = { ...coerceSettings(null), playing: { showTimeLeft: true, pinnedGameId: 7 } };
    expect(coerceSettings(old).playing).toEqual({ showProgress: false, pinnedGameId: 7 });
    const { playing: _p, ...without } = coerceSettings(null);
    expect(coerceSettings(without).playing).toEqual(OFF);
  });

  it("can be switched on and back off through the API, and a partial update keeps the rest", async () => {
    const t = await testApp();
    try {
      const read = async () => (await (await t.api("/api/settings")).json()) as Playing;
      const on = await t.api("/api/settings", { method: "PUT", json: { playing: { showProgress: true } } });
      expect(on.status).toBe(200);
      expect((await read()).playing.showProgress).toBe(true);
      await t.api("/api/settings", { method: "PUT", json: { yearlyGoal: 41 } });
      expect((await read()).playing.showProgress).toBe(true);
      await t.api("/api/settings", { method: "PUT", json: { playing: { showProgress: false } } });
      expect((await read()).playing.showProgress).toBe(false);
    } finally {
      await t.close();
    }
  });
});

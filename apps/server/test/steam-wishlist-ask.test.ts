import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { coerceSettings } from "../src/services/settings.ts";
import { settingsSchema } from "@gt/core/server";
import { activity, games, steamWishlistItems } from "../src/db/schema.ts";
import { body, setupSync, type Fake } from "./steam-helpers.ts";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
});

const base = (): Fake => ({ requests: [], owned: {}, wishlist: [{ appid: 100 }, { appid: 101 }], store: { 100: { name: "Silksong" }, 101: { name: "Hades II" } } });
async function setup(f: Fake) {
  const t = await setupSync(f);
  close = t.close;
  return t;
}
const pending = async (t: Awaited<ReturnType<typeof setup>>) => (await body(await t.api("/api/steam/wishlist/pending"))).items as { appId: number; title: string }[];
const post = (t: Awaited<ReturnType<typeof setup>>, path: string, appIds: number[]) => t.api(path, { method: "POST", json: { appIds } });

describe("wishlistSync setting", () => {
  it("reads old booleans: true is auto, false is off; a new install asks", () => {
    const s = (v: unknown) => settingsSchema.parse({ ...coerceSettings(null), steam: { playtimeSync: "ask", wishlistSync: v } }).steam.wishlistSync;
    expect(s(true)).toBe("auto");
    expect(s(false)).toBe("off");
    expect(s("ask")).toBe("ask");
    expect(coerceSettings(null).steam.wishlistSync).toBe("ask");
  });

  it("a stored document from before the setting keeps behaving as auto", () => {
    expect(coerceSettings({ yearlyGoal: 12 }).steam.wishlistSync).toBe("auto");
    expect(coerceSettings({ steam: { playtimeSync: "off", wishlistSync: true } }).steam.wishlistSync).toBe("auto");
    expect(coerceSettings({ steam: { playtimeSync: "off", wishlistSync: false } }).steam.wishlistSync).toBe("off");
    expect(coerceSettings({ steam: { playtimeSync: "off", wishlistSync: "ask" } }).steam.wishlistSync).toBe("ask");
  });

  it("the API accepts old booleans and returns the mode", async () => {
    const t = await setup(base());
    await t.setWishlist(true);
    expect((await body(await t.api("/api/settings"))).steam.wishlistSync).toBe("auto");
    await t.setWishlist(false);
    expect((await body(await t.api("/api/settings"))).steam.wishlistSync).toBe("off");
  });
});

describe("Steam wishlist: ask", () => {
  it("adds nothing and lists the new games as suggestions", async () => {
    const f = base();
    const t = await setup(f);
    expect((await t.sync.run()).wishlist).toMatchObject({ added: 0, lastError: null });
    expect(await t.db.select().from(games)).toHaveLength(0);
    expect((await pending(t)).map((p) => p.title).sort()).toEqual(["Hades II", "Silksong"]);
    // a second run does not look the games up again or duplicate them
    const lookups = f.requests.filter((u) => u.includes("appdetails")).length;
    await t.sync.run();
    expect(await pending(t)).toHaveLength(2);
    expect(f.requests.filter((u) => u.includes("appdetails")).length).toBe(lookups);
  });

  it("add puts the chosen games on the wishlist, marked from Steam, with one undoable activity", async () => {
    const t = await setup(base());
    await t.sync.run();
    const r = await post(t, "/api/steam/wishlist/add", [100]);
    expect(r.status).toBe(200);
    const m = await body(r);
    expect(m.result).toEqual({ added: 1 });
    const g = (await t.db.select().from(games))[0]!;
    expect(g).toMatchObject({ title: "Silksong", owned: false, status: "backlog", steamAppId: 100, source: "steam_wishlist" });
    expect((await pending(t)).map((p) => p.appId)).toEqual([101]);
    const act = (await t.db.select().from(activity).where(eq(activity.id, m.activityId)))[0]!;
    expect(act.summary).toBe("Added Silksong from your Steam wishlist");
    const item = (await body(await t.api("/api/wishlist"))).items.find((i: { title: string }) => i.title === "Silksong");
    expect(item.fromSteam).toBe(true);
    // adding the same one again is refused
    expect((await post(t, "/api/steam/wishlist/add", [100])).status).toBe(409);
  });

  it("undoing an add does not bring the game back on the next sync", async () => {
    const t = await setup(base());
    await t.sync.run();
    const m = await body(await post(t, "/api/steam/wishlist/add", [100]));
    expect((await t.api(`/api/activity/${m.activityId}/undo`, { method: "POST" })).status).toBe(200);
    expect(await t.db.select().from(games)).toHaveLength(0);
    await t.sync.run();
    expect((await pending(t)).map((p) => p.appId)).toEqual([101]);
  });

  it("ignored games never return, even in auto mode", async () => {
    const t = await setup(base());
    await t.sync.run();
    expect(await body(await post(t, "/api/steam/wishlist/ignore", [100]))).toEqual({ ignored: 1 });
    expect((await pending(t)).map((p) => p.appId)).toEqual([101]);
    await t.sync.run();
    expect((await pending(t)).map((p) => p.appId)).toEqual([101]);
    await t.setWishlist("auto");
    await t.sync.run();
    expect((await t.db.select().from(games)).map((g) => g.title)).toEqual(["Hades II"]);
    expect((await t.db.select().from(steamWishlistItems).where(eq(steamWishlistItems.appId, 100)))[0]!.state).toBe("ignored");
  });

  it("a deleted game is never added or suggested again", async () => {
    const t = await setup(base());
    await t.setWishlist("auto");
    await t.sync.run();
    const g = (await t.db.select().from(games).where(eq(games.steamAppId, 100)))[0]!;
    expect((await t.api(`/api/games/${g.id}`, { method: "DELETE" })).status).toBe(200);
    await t.sync.run();
    await t.setWishlist("ask");
    await t.sync.run();
    expect(await pending(t)).toEqual([]);
    expect((await t.db.select().from(games)).filter((x) => !x.deletedAt)).toHaveLength(1);
  });

  it("drops suggestions for games that left the Steam wishlist or that you added yourself", async () => {
    const f = base();
    const t = await setup(f);
    await t.sync.run();
    f.wishlist = [{ appid: 101 }];
    await t.add({ title: "Hades II" }, { steamAppId: 101 });
    await t.sync.run();
    expect(await pending(t)).toEqual([]);
  });

  it("auto mode adds games marked from Steam and records the activity wording", async () => {
    const t = await setup(base());
    await t.setWishlist("auto");
    expect((await t.sync.run()).wishlist.added).toBe(2);
    const all = await t.db.select().from(games);
    expect(all.every((g) => g.source === "steam_wishlist")).toBe(true);
    const act = (await t.db.select().from(activity).where(eq(activity.action, "steam.wishlist")))[0]!;
    expect(act.summary).toBe("Added 2 games from your Steam wishlist");
    expect(await pending(t)).toEqual([]);
  });

  it("add and ignore need at least one app id", async () => {
    const t = await setup(base());
    expect((await post(t, "/api/steam/wishlist/ignore", [])).status).toBe(400);
  });
});

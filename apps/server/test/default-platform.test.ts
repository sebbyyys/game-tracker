/** The default platform for new games: every way of adding one, with and without a default. Made-up data, fake fetch. */
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { titleKey } from "@gt/core";
import { games } from "../src/db/schema.ts";
import { DetailsFiller } from "../src/enrich/details.ts";
import { testApp } from "./app-helpers.ts";
import { body, setupSync } from "./steam-helpers.ts";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup() {
  const t = await testApp();
  close = t.close;
  const settings = async (json: object) => (await body(await t.api("/api/settings", { method: "PUT", json }))).result as { platforms: string[]; defaultPlatform: string | null };
  const row = async (title: string) => (await t.db.select().from(games).where(eq(games.title, title)))[0]!;
  /** Add through one of the API's routes and return the stored row. */
  const add = async (title: string, extra: object = {}, path = "/api/games") => {
    const res = await t.api(path, { method: "POST", json: { title, ...extra } });
    expect(res.status).toBeLessThan(300);
    return row(title);
  };
  const promote = async (name: string) => {
    await t.api("/api/lookup", { method: "POST", json: { items: [{ name }] } });
    const item = (await body(await t.api("/api/lookup"))).find((i: { name: string }) => i.name === name);
    expect((await t.api(`/api/lookup/${item.id}/promote`, { method: "POST", json: {} })).status).toBe(200);
    return row(name);
  };
  return { ...t, settings, row, add, promote };
}

describe("the setting", () => {
  it("is off to begin with, must be one of the platforms, follows a rename and clears on removal", async () => {
    const t = await setup();
    expect((await body(await t.api("/api/settings"))).defaultPlatform).toBeNull();
    expect((await t.settings({ defaultPlatform: "Amiga" })).defaultPlatform).toBeNull();
    expect((await t.settings({ defaultPlatform: "Linux" })).defaultPlatform).toBe("Linux");
    // The Settings page sends the new name in both places.
    expect((await t.settings({ platforms: ["Linux desktop", "Windows"], defaultPlatform: "Linux desktop" })).defaultPlatform).toBe("Linux desktop");
    expect((await t.settings({ platforms: ["Windows"] })).defaultPlatform).toBeNull();
    expect((await t.settings({ platforms: ["Windows"], defaultPlatform: "Windows" })).defaultPlatform).toBe("Windows");
    expect((await t.settings({ defaultPlatform: null })).defaultPlatform).toBeNull();
  });
});

describe("new games", () => {
  it("without a default, keep what they were given", async () => {
    const t = await setup();
    expect((await t.add("A")).platform).toBeNull();
    expect((await t.add("B", { platform: "Windows" })).platform).toBe("Windows");
    expect(await t.add("C", { platform: null })).toMatchObject({ platform: null, detailsSkip: [] });
    expect((await t.add("D", {}, "/api/wishlist")).platform).toBeNull();
    expect((await t.promote("E")).platform).toBeNull();
  });

  it("with a default, get it unless a platform is named or explicitly cleared", async () => {
    const t = await setup();
    await t.settings({ defaultPlatform: "Linux" });
    expect((await t.add("A")).platform).toBe("Linux");
    expect((await t.add("B", { platform: "" })).platform).toBe("Linux");
    expect((await t.add("C", { platform: "Windows" })).platform).toBe("Windows");
    expect(await t.add("D", { platform: null })).toMatchObject({ platform: null, detailsSkip: ["platform"] });
    expect((await t.add("E", {}, "/api/wishlist")).platform).toBe("Linux");
    expect((await t.add("F", { platform: "PS2" }, "/api/wishlist")).platform).toBe("PS2");
    expect((await t.promote("G")).platform).toBe("Linux");
  });

  it("from a library import, get the platform sent for the row, else the default", async () => {
    const t = await setup();
    const apply = async (rows: object[]) => expect((await t.api("/api/import/playnite/apply", { method: "POST", json: { rows: rows.map((r) => ({ playtimeMin: 0, ...r })) } })).status).toBe(200);
    await apply([{ title: "Before" }]);
    expect((await t.row("Before")).platform).toBeNull();
    await t.settings({ defaultPlatform: "Linux" });
    await apply([{ title: "Unsaid" }, { title: "Named", platform: "Xbox 360" }, { title: "Cleared", platform: null }]);
    expect((await t.row("Unsaid")).platform).toBe("Linux");
    expect((await t.row("Named")).platform).toBe("Xbox 360");
    expect((await t.row("Cleared")).platform).toBeNull();
    expect((await t.row("Before")).platform).toBeNull();
  });

  it("from the Steam wishlist sync, get the default", async () => {
    const t = await setupSync({ requests: [], owned: {}, wishlist: [{ appid: 100 }], store: { 100: { name: "Wished Game" } } });
    close = t.close;
    await t.setWishlist("auto");
    await t.api("/api/settings", { method: "PUT", json: { defaultPlatform: "Linux" } });
    expect((await t.sync.run()).wishlist.added).toBe(1);
    expect((await t.db.select().from(games))[0]!.platform).toBe("Linux");
  });

  it("from a seed file keep their own, even when that is none", async () => {
    const t = await setup();
    await t.settings({ defaultPlatform: "Linux" });
    const seed = { backlog: [{ title: "Seeded" }], nowPlaying: [], completed: [] };
    expect((await t.api("/api/import/seed", { method: "POST", json: seed })).status).toBe(200);
    expect((await t.row("Seeded")).platform).toBeNull();
  });
});

describe("games already there", () => {
  it("keep their platform when the setting changes and when they move between lists", async () => {
    const t = await setup();
    const none = await t.add("None");
    const win = await t.add("Win", { platform: "Windows" });
    await t.settings({ defaultPlatform: "Linux" });
    for (const g of [none, win]) expect((await t.api(`/api/games/${g.id}/start`, { method: "POST", json: { target: "Main" } })).status).toBe(200);
    await t.api(`/api/games/${win.id}/complete`, { method: "POST", json: {} });
    await t.api(`/api/games/${none.id}/backlog`, { method: "POST", json: {} });
    expect((await t.row("None")).platform).toBeNull();
    expect((await t.row("Win")).platform).toBe("Windows");
  });
});

describe("the details lookup", () => {
  it("fills a Steam game's missing platform with the default, not the most common one", async () => {
    const t = await setup();
    await t.db.insert(games).values([
      { title: "Old", titleKey: titleKey("Old"), platform: "Windows", steamAppId: 1 },
      { title: "Bare", titleKey: titleKey("Bare"), steamAppId: 2 },
    ]);
    await t.settings({ defaultPlatform: "Linux" });
    const filler = new DetailsFiller(t.db, {
      timeZone: "UTC",
      gaps: { "*": 0 },
      fetch: async (url) => Response.json({ [new URL(url).searchParams.get("appids")!]: { success: true, data: { release_date: { date: "1 May, 2020" } } } }),
    });
    await filler.fillOne((await t.row("Bare")).id, "system");
    filler.stop();
    expect((await t.row("Bare")).platform).toBe("Linux");
    expect((await t.row("Old")).platform).toBe("Windows");
  });
});

import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { artOrder, parseFocus, shapeOf } from "@gt/core";
import { undo } from "../src/activity.ts";
import { exportBackup, restoreBackup } from "../src/backup/json.ts";
import { games } from "../src/db/schema.ts";
import { sortCustomArt } from "../src/enrich/art-slots.ts";
import { imageSize } from "../src/enrich/image-size.ts";
import { testApp } from "./app-helpers.ts";
import { testDb } from "./helpers.ts";

/** Only the header bytes: enough to tell the type and the size, which is all the server reads. */
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (w: number, h: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32(13), 73, 72, 68, 82, ...u32(w), ...u32(h), 8, 2, 0, 0, 0]);
const TALL = png(600, 900);
const WIDE = png(920, 430);
const HEADER = png(460, 215); // a fetched Steam header

/** A JPEG with a start-of-frame segment, optionally turned by EXIF orientation 6. */
const jpg = (w: number, h: number, turned = false) => {
  const exif = turned ? [0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0] : [];
  return new Uint8Array([0xff, 0xd8, ...exif, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
};

describe("image sizes", () => {
  it("reads PNG, JPEG (with its EXIF turn), GIF, WebP and AVIF headers", () => {
    expect(imageSize(png(600, 900))).toEqual({ width: 600, height: 900 });
    expect(imageSize(jpg(900, 600))).toEqual({ width: 900, height: 600 });
    expect(imageSize(jpg(900, 600, true))).toEqual({ width: 600, height: 900 });
    expect(imageSize(new Uint8Array([71, 73, 70, 56, 57, 97, 0x20, 0x03, 0x58, 0x02]))).toEqual({ width: 800, height: 600 });
    const webp = (chunk: string, data: number[]) => new Uint8Array([...new TextEncoder().encode(`RIFF\0\0\0\0WEBP${chunk}`), 0, 0, 0, 0, ...data]);
    expect(imageSize(webp("VP8X", [0, 0, 0, 0, 0x57, 0x02, 0, 0x83, 0x03, 0]))).toEqual({ width: 600, height: 900 });
    expect(imageSize(webp("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, 0x58, 0x02, 0x84, 0x03]))).toEqual({ width: 600, height: 900 });
    const bits = 599 | (899 << 14);
    expect(imageSize(webp("VP8L", [0x2f, bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255]))).toEqual({ width: 600, height: 900 });
    const avif = new Uint8Array([0, 0, 0, 16, ...new TextEncoder().encode("ftypavif"), 0, 0, 0, 0, 0, 0, 0, 20, ...new TextEncoder().encode("ispe"), 0, 0, 0, 0, ...u32(1200), ...u32(500)]);
    expect(imageSize(avif)).toEqual({ width: 1200, height: 500 });
  });

  it("says nothing about a file it can't read", () => {
    for (const b of [new Uint8Array(0), png(600, 900).slice(0, 18), new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]), new TextEncoder().encode("<html>nope</html>")]) expect(imageSize(b)).toBeNull();
  });
});

describe("slot choice and focus", () => {
  it("counts a picture wider than 1.2 to 1 as a banner", () => {
    expect([shapeOf(600, 900), shapeOf(1000, 1000), shapeOf(1200, 1000), shapeOf(1210, 1000), shapeOf(460, 215)]).toEqual(["tall", "tall", "tall", "wide", "wide"]);
  });

  it("orders the pictures for each kind of spot", () => {
    const all = { cover: true, banner: true, fetchedTall: true, fetchedWide: true };
    expect(artOrder("tall", all)).toEqual(["cover", "fetched-tall", "banner", "fetched-wide"]);
    expect(artOrder("wide", all)).toEqual(["banner", "fetched-wide", "cover", "fetched-tall"]);
    // A wide picture of your own never hides a fetched tall cover, and the reverse.
    expect(artOrder("tall", { ...all, cover: false })[0]).toBe("fetched-tall");
    expect(artOrder("wide", { ...all, banner: false })[0]).toBe("fetched-wide");
    expect(artOrder("tall", { cover: false, banner: true, fetchedTall: false, fetchedWide: true })[0]).toBe("banner");
  });

  it("accepts only a focus inside the picture", () => {
    expect(parseFocus({ x: 0, y: 100, zoom: 2, fit: "whole", extra: 1 })).toEqual({ x: 0, y: 100, zoom: 2, fit: "whole" });
    for (const bad of [null, 5, {}, { x: -1, y: 0, zoom: 1, fit: "fill" }, { x: 0, y: 101, zoom: 1, fit: "fill" }, { x: 0, y: 0, zoom: 3, fit: "fill" }, { x: 0, y: 0, zoom: 1, fit: "stretch" }, { x: "1", y: 0, zoom: 1, fit: "fill" }]) expect(parseFocus(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe("cover and banner", () => {
  let dataDir: string;
  let t: Awaited<ReturnType<typeof testApp>>;
  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "gt-slots-"));
    t = await testApp({ DATA_DIR: dataDir });
  });
  afterEach(async () => {
    await t.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const add = async (title: string, extra: Partial<typeof games.$inferInsert> = {}) => {
    const id = ((await (await t.api("/api/games", { method: "POST", json: { title } })).json()) as any).result.id as number; // eslint-disable-line @typescript-eslint/no-explicit-any
    if (Object.keys(extra).length) await t.db.update(games).set(extra).where(eq(games.id, id));
    return id;
  };
  const row = async (id: number) => (await t.db.select().from(games).where(eq(games.id, id)))[0]!;
  const upload = async (id: number, bytes: Uint8Array, slot = "") => {
    const res = await t.api(`/api/games/${id}/art/custom${slot && `?slot=${slot}`}`, { method: "POST", body: bytes, headers: { "content-type": "image/png" } });
    return (await res.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const served = async (url: string) => {
    const res = await t.api(url);
    return res.status === 200 ? new Uint8Array(await res.arrayBuffer()) : res.status;
  };
  const file = (id: number, name: string) => path.join(dataDir, "art", "custom", String(id), name);
  const put = async (p: string, bytes: Uint8Array) => {
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, bytes);
  };
  const steamHeader = (appId: number) => put(path.join(dataDir, "art", "steam", String(appId), "header.png"), HEADER);

  it("puts an upload into the slot its shape fits, or the one asked for, and keeps both", async () => {
    const id = await add("Both");
    expect((await upload(id, TALL)).artPrefs).toEqual({ cover: true, banner: false, coverFocus: null, bannerFocus: null, fetched: [] });
    expect((await upload(id, WIDE)).artPrefs).toMatchObject({ cover: true, banner: true });
    expect(await served(`/api/games/${id}/art/custom?slot=cover`)).toEqual(TALL);
    expect(await served(`/api/games/${id}/art/custom?slot=banner`)).toEqual(WIDE);
    // Header and hero are wide spots.
    expect(await served(`/api/games/${id}/art/header`)).toEqual(WIDE);
    expect(await served(`/api/games/${id}/art/hero`)).toEqual(WIDE);
    await upload(id, TALL, "banner");
    expect(await served(`/api/games/${id}/art/custom?slot=banner`)).toEqual(TALL);
  });

  it("keeps fetched wide art in wide spots when you only have a tall cover", async () => {
    const id = await add("Tall only", { steamAppId: 100, artKinds: ["header"], artStatus: "found" });
    await steamHeader(100);
    expect((await upload(id, TALL)).artPrefs).toMatchObject({ cover: true, banner: false, fetched: ["wide"] });
    expect(await served(`/api/games/${id}/art/header`)).toEqual(HEADER);
    expect(await served(`/api/games/${id}/art/custom?slot=banner`)).toBe(404);
    await upload(id, WIDE);
    expect(await served(`/api/games/${id}/art/header`)).toEqual(WIDE);
    expect(await served(`/api/games/${id}/art/header?fetched=wide`)).toEqual(HEADER);
    expect(await served(`/api/games/${id}/art/header?fetched=tall`)).toEqual(HEADER); // nothing tall was fetched
  });

  it("removes one slot and leaves the other, then both", async () => {
    const id = await add("Remove");
    await upload(id, TALL);
    await upload(id, WIDE);
    const after = (await (await t.api(`/api/games/${id}/art/custom?slot=cover`, { method: "DELETE" })).json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(after.artPrefs).toMatchObject({ cover: false, banner: true });
    expect(after.artKinds).toEqual(["hero", "header"]);
    await expect(access(file(id, "cover.png"))).rejects.toThrow();
    expect(await served(`/api/games/${id}/art/header`)).toEqual(WIDE);
    await t.api(`/api/games/${id}/art/custom`, { method: "DELETE" });
    expect(await row(id)).toMatchObject({ customCover: null, customBanner: null, artFetched: null, artKinds: [] });
  });

  it("sorts single covers from before by shape, moving nothing, and only once", async () => {
    const wide = await add("Old wide", { artKinds: ["hero", "header"], artStatus: "found" });
    const tall = await add("Old tall", { artKinds: ["hero", "header"], artStatus: "found" });
    const odd = await add("Old unreadable", { artKinds: ["hero", "header"], artStatus: "found" });
    const gone = await add("Old missing", { artKinds: ["hero", "header"], artStatus: "found" });
    await put(file(wide, "header.png"), WIDE);
    await put(file(tall, "header.png"), TALL);
    await put(file(odd, "header.png"), TALL.slice(0, 12));
    await mkdir(path.dirname(file(gone, "header.png")), { recursive: true });
    expect(await sortCustomArt(t.db, dataDir)).toBe(2);
    expect(await row(wide)).toMatchObject({ customCover: null, customBanner: "header.png", artVersion: 1 });
    expect(await row(tall)).toMatchObject({ customCover: "header.png", customBanner: null, artVersion: 1 });
    for (const id of [odd, gone]) expect(await row(id)).toMatchObject({ customCover: null, customBanner: null, artVersion: 0 });
    expect(new Uint8Array(await readFile(file(wide, "header.png")))).toEqual(WIDE);
    expect(await sortCustomArt(t.db, dataDir)).toBe(0);
    expect((await row(wide)).artVersion).toBe(1);
    // Sorted or not, the picture is still served.
    expect(await served(`/api/games/${odd}/art/header`)).toEqual(TALL.slice(0, 12));
    expect(await served(`/api/games/${wide}/art/custom?slot=banner`)).toEqual(WIDE);
  });

  it("keeps an unreadable old cover when a new picture is added", async () => {
    const id = await add("Old unreadable", { artKinds: ["hero", "header"], artStatus: "found" });
    await put(file(id, "header.png"), TALL.slice(0, 12));
    await upload(id, TALL);
    expect(await row(id)).toMatchObject({ customCover: "cover.png", customBanner: "header.png" });
    await access(file(id, "header.png"));
  });

  it("saves a focus per slot, stores the default as nothing, and undoes", async () => {
    const id = await add("Focus");
    await upload(id, TALL);
    const patch = (json: object) => t.api(`/api/games/${id}`, { method: "PATCH", json });
    const res = await patch({ coverFocus: { x: 20, y: 70, zoom: 1.5, fit: "fill" } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(body.result.artPrefs.coverFocus).toEqual({ x: 20, y: 70, zoom: 1.5, fit: "fill" });
    await undo(t.db, body.activityId, "ui");
    expect((await row(id)).coverFocus).toBeNull();
    await patch({ bannerFocus: { x: 50, y: 50, zoom: 1, fit: "fill" } });
    expect((await row(id)).bannerFocus).toBeNull();
    for (const bad of [{ x: 101, y: 0, zoom: 1, fit: "fill" }, { x: 0, y: 0, zoom: 4, fit: "fill" }, { x: 0, y: 0 }]) expect((await patch({ coverFocus: bad })).status, JSON.stringify(bad)).toBe(400);
    // A new picture starts centred again.
    await patch({ coverFocus: { x: 1, y: 2, zoom: 1, fit: "whole" } });
    await upload(id, TALL);
    expect((await row(id)).coverFocus).toBeNull();
    // The index carries the same, for pickers and lists.
    const index = (await (await t.api("/api/games/index")).json()) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(index.find((g: { id: number }) => g.id === id).artPrefs).toMatchObject({ cover: true });
  });

  it("keeps the kept game's own pictures when a merge brings Steam art", async () => {
    const keep = await add("Keep");
    const drop = await add("Keep Deluxe", { steamAppId: 100, artKinds: ["header"], artStatus: "found" });
    await steamHeader(100);
    await upload(keep, TALL);
    expect((await t.api("/api/games/merge", { method: "POST", json: { keepId: keep, dropId: drop } })).status).toBe(200);
    expect(await row(keep)).toMatchObject({ customCover: "cover.png", artKinds: ["hero", "header"], artFetched: ["wide"], steamAppId: 100, artVersion: 2 });
    expect(await served(`/api/games/${keep}/art/header`)).toEqual(HEADER);
    expect(await served(`/api/games/${keep}/art/custom?slot=cover`)).toEqual(TALL);
  });

  it("round-trips through a backup, restores backups from before, and refuses a made-up file name", async () => {
    const id = await add("Backed up");
    await upload(id, TALL);
    await upload(id, WIDE);
    await t.api(`/api/games/${id}`, { method: "PATCH", json: { bannerFocus: { x: 10, y: 90, zoom: 2, fit: "fill" } } });
    const backup = JSON.parse(JSON.stringify(await exportBackup(t.db)));
    const target = await testDb();
    try {
      await restoreBackup(target.db, backup, "ui");
      const [restored] = await target.db.select().from(games);
      expect(restored).toMatchObject({ customCover: "cover.png", customBanner: "banner.png", bannerFocus: { x: 10, y: 90, zoom: 2, fit: "fill" } });
      const old = structuredClone(backup);
      for (const g of old.games) for (const k of ["customCover", "customBanner", "coverFocus", "bannerFocus", "artFetched"]) delete g[k];
      await restoreBackup(target.db, old, "ui");
      expect((await target.db.select().from(games))[0]).toMatchObject({ customCover: null, customBanner: null, coverFocus: null, bannerFocus: null });
      const bad = structuredClone(backup);
      bad.games[0].customCover = "../../../etc/passwd";
      await expect(restoreBackup(target.db, bad, "ui")).rejects.toThrow(/damaged/);
    } finally {
      await target.close();
    }
  });
});

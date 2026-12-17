import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { games } from "../src/db/schema.ts";
import { TEST_PASSWORD, testApp } from "./app-helpers.ts";

type T = Awaited<ReturnType<typeof testApp>>;

/** A solid-colour PNG of the given size. */
function png(w: number, h: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h, 0x7f);
  for (let y = 0; y < h; y++) raw[y * (w * 4 + 1)] = 0;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

async function signIn(t: T) {
  const r = await t.app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "admin", password: TEST_PASSWORD }) });
  return r.headers.get("set-cookie")!.split(";")[0]!;
}
const call = (t: T, cookie: string, path: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set("cookie", cookie);
  headers.set("x-gt-client", "web");
  return t.app.request(path, { ...init, headers });
};
const put = (t: T, cookie: string, name: string, bytes: Uint8Array, type = "image/png") => {
  const form = new FormData();
  form.set("file", new File([bytes], "icon", { type }));
  return call(t, cookie, `/api/platforms/icon?name=${encodeURIComponent(name)}`, { method: "PUT", body: form });
};
const list = async (t: T, cookie: string) => ((await (await call(t, cookie, "/api/platforms")).json()) as { items: { key: string; name: string; games: number; iconUrl: string | null }[] }).items;

describe("platform icons", () => {
  it("lists platforms in use, merging spellings, and skips deleted games", async () => {
    const t = await testApp();
    const c = await signIn(t);
    await t.db.insert(games).values([{ title: "A", titleKey: "a", platform: "PS5" }, { title: "B", titleKey: "b", platform: "PlayStation 5" }, { title: "C", titleKey: "c", platform: "PS5" }, { title: "D", titleKey: "d", platform: "Switch" }, { title: "E", titleKey: "e", platform: "Switch", deletedAt: new Date() }, { title: "F", titleKey: "f" }]);
    const items = await list(t, c);
    expect(items).toEqual([
      { key: "playstation 5", name: "PS5", games: 3, iconUrl: null },
      { key: "switch", name: "Switch", games: 1, iconUrl: null },
    ]);
    await t.close();
  });

  it("stores a 128x128 PNG, serves it, lists it, and goes back to automatic", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gt-plat-"));
    const t = await testApp({ DATA_DIR: dir });
    const c = await signIn(t);
    await t.db.insert(games).values({ title: "A", titleKey: "a", platform: "Amiga" });
    const up = await put(t, c, "Amiga", png(128, 128));
    expect(up.status).toBe(200);
    const body = (await up.json()) as { iconUrl: string; games: number };
    expect(body.iconUrl).toMatch(/^\/api\/platforms\/icon\/\d+\?v=\d+$/);
    expect(body.games).toBe(1);
    const got = await call(t, c, body.iconUrl);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect(got.headers.get("cache-control")).toMatch(/max-age=31536000/);
    expect((await t.app.request(body.iconUrl)).status).toBe(401);
    expect((await list(t, c))[0]!.iconUrl).toBe(body.iconUrl);
    expect(await readdir(join(dir, "platforms"))).toHaveLength(1);
    // an upload under another spelling replaces, never duplicates
    expect((await put(t, c, " AMIGA ", png(128, 128))).status).toBe(200);
    expect(await readdir(join(dir, "platforms"))).toHaveLength(1);
    const del = await call(t, c, "/api/platforms/icon?name=Amiga", { method: "DELETE" });
    expect(await del.json()).toEqual({ ok: true, removed: true });
    expect(await readdir(join(dir, "platforms"))).toHaveLength(0);
    expect((await list(t, c))[0]!.iconUrl).toBeNull();
    expect((await call(t, c, body.iconUrl)).status).toBe(404);
    await t.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("rejects wrong content, wrong size and anything over 200 KB", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gt-plat-"));
    const t = await testApp({ DATA_DIR: dir });
    const c = await signIn(t);
    const msg = async (r: Response) => ((await r.json()) as { error: { message: string } }).error.message;
    const text = await put(t, c, "X", new TextEncoder().encode("not an image at all, just text that is long enough to pass the length check"));
    expect(text.status).toBe(400);
    expect(await msg(text)).toMatch(/must be a PNG/);
    const jpeg = await put(t, c, "X", Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(60).fill(0)]), "image/png"); // claims PNG, isn't
    expect(jpeg.status).toBe(400);
    const small = await put(t, c, "X", png(64, 64));
    expect(small.status).toBe(400);
    expect(await msg(small)).toMatch(/128 by 128/);
    const big = new Uint8Array(201 * 1024);
    big.set(png(128, 128));
    const tooBig = await put(t, c, "X", big);
    expect(tooBig.status).toBe(400);
    expect(await msg(tooBig)).toMatch(/200 KB/);
    expect((await call(t, c, "/api/platforms/icon?name=X", { method: "PUT", headers: { "content-type": "text/plain" }, body: "hi" })).status).toBe(400);
    expect(await list(t, c)).toEqual([]);
    await t.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("lists icon platforms in a backup for reference and a restore leaves them alone", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gt-plat-"));
    const t = await testApp({ DATA_DIR: dir });
    const c = await signIn(t);
    await put(t, c, "Amiga", png(128, 128));
    const text = await (await call(t, c, "/api/backup")).text();
    expect((JSON.parse(text) as { platforms: unknown[] }).platforms).toEqual([{ name: "Amiga", key: "amiga", hasIcon: true }]);
    await call(t, c, "/api/platforms/icon?name=Amiga", { method: "DELETE" });
    await put(t, c, "Atari", png(128, 128));
    const restore = await call(t, c, "/api/restore", { method: "POST", headers: { "content-type": "application/json" }, body: text });
    expect(restore.status).toBe(200);
    expect((await list(t, c)).map((p) => p.key)).toEqual(["atari"]);
    await t.close();
    await rm(dir, { recursive: true, force: true });
  });
});

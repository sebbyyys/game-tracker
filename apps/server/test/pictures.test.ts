/** Your own pictures in "Export everything", and restoring that ZIP. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync, deflateSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { exportZip } from "../src/backup/export.ts";
import * as schema from "../src/db/schema.ts";
import { countGames } from "../src/import/write.ts";
import { createGame } from "../src/services/index.ts";
import { TEST_TOKEN, testApp } from "./app-helpers.ts";

type T = Awaited<ReturnType<typeof testApp>> & { dir: string };

const open: T[] = [];
const dirs: string[] = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), "gt-pictures-"));
  dirs.push(d);
  return d;
}
async function app(env: Parameters<typeof testApp>[0] = {}): Promise<T> {
  const dir = tempDir();
  const t = { ...(await testApp({ DATA_DIR: dir, ...env })), dir };
  open.push(t);
  return t;
}
afterEach(async () => {
  while (open.length) await open.pop()!.close();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** A solid PNG of the given size; `shade` makes two of one size differ. */
function png(w: number, h: number, shade = 0x7f): Uint8Array<ArrayBuffer> {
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
  const raw = Buffer.alloc((w * 4 + 1) * h, shade);
  for (let y = 0; y < h; y++) raw[y * (w * 4 + 1)] = 0;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}
const TALL = png(60, 90);
const WIDE = png(92, 43);
/** Starts like a JPEG, which is all the app looks at. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
const LIST_PICTURE = png(40, 40, 0x20);
const ICON = png(128, 128);

async function upload(t: T, path: string, bytes: Uint8Array<ArrayBuffer>, method = "POST") {
  const form = new FormData();
  form.set("file", new File([bytes], "picture"));
  const r = await t.api(path, { method, body: form });
  expect(r.status, path).toBeLessThan(300);
  return r;
}

/** Two games with covers and banners, a list with a picture and an uploaded platform icon. */
async function seed(t: T) {
  const alpha = (await createGame(t.db, { title: "Zz Alpha", platform: "PS5" }, "ui")).result.id;
  const beta = (await createGame(t.db, { title: "Zz Beta" }, "ui")).result.id;
  await upload(t, `/api/games/${alpha}/art/custom?slot=cover`, TALL);
  await upload(t, `/api/games/${alpha}/art/custom?slot=banner`, WIDE);
  await upload(t, `/api/games/${beta}/art/custom?slot=banner`, JPEG);
  const list = ((await (await t.api("/api/lists", { method: "POST", json: { name: "Zz Cosy" } })).json()) as { result: { id: number } }).result.id;
  await upload(t, `/api/lists/${list}/cover`, LIST_PICTURE);
  await upload(t, "/api/platforms/icon?name=PS5", ICON, "PUT");
  return { alpha, beta, list };
}

const download = async (t: T) => {
  const r = await t.api("/api/export.zip");
  expect(r.status).toBe(200);
  return new Uint8Array(await r.arrayBuffer());
};

type Result = { result: { games: number; pictures: { restored: number; skipped: number } }; error: { message: string } };
async function restore(t: T, bytes: Uint8Array, name = "export.zip") {
  const form = new FormData();
  form.set("file", new File([bytes as Uint8Array<ArrayBuffer>], name));
  const r = await t.api("/api/restore", { method: "POST", body: form });
  return { status: r.status, body: (await r.json()) as Result };
}

/** The entries of a ZIP of stored files, as the app writes it. */
function entries(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const out = new Map<string, Uint8Array>();
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    out.set(name, bytes.slice(start, start + size));
    at += 46 + nameLength;
  }
  return out;
}

interface Made {
  name: string;
  data: Uint8Array;
  deflate?: boolean;
  /** What the headers claim, where a test wants them to lie. */
  flags?: number;
  method?: number;
  crc?: number;
  size?: number;
}

/** A ZIP written by hand, so a test can also write a wrong one. */
function makeZip(files: Made[]): Uint8Array<ArrayBuffer> {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name);
    const data = f.deflate ? deflateRawSync(f.data) : Buffer.from(f.data);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(f.flags ?? 0x0800, 0);
    common.writeUInt16LE(f.method ?? (f.deflate ? 8 : 0), 2);
    common.writeUInt32LE(f.crc ?? crc32(f.data), 8);
    common.writeUInt32LE(data.length, 12);
    common.writeUInt32LE(f.size ?? f.data.length, 16);
    common.writeUInt16LE(name.length, 20);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4, 20, 0]), common.subarray(0, 24), name, data]);
    const line = Buffer.alloc(46);
    line.writeUInt32LE(0x02014b50, 0);
    line.writeUInt16LE(20, 4);
    line.writeUInt16LE(20, 6);
    common.copy(line, 8, 0, 22);
    line.writeUInt16LE(name.length, 28);
    line.writeUInt32LE(offset, 42);
    directory.push(line, name);
    parts.push(local);
    offset += local.length;
  }
  const size = directory.reduce((n, p) => n + p.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, ...directory, end]));
}
const remake = (files: Map<string, Uint8Array>, change: (f: Made) => Made | null = (f) => f) =>
  makeZip([...files].map(([name, data]) => change({ name, data })).filter((f): f is Made => f !== null));

/** Every file under a data folder, with its size. */
const onDisk = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => `${join(e.parentPath, e.name).slice(dir.length + 1)} ${readFileSync(join(e.parentPath, e.name)).length}`)
    .sort();

const served = async (t: T, path: string) => {
  const r = await t.api(path);
  expect(r.status, path).toBe(200);
  return new Uint8Array(await r.arrayBuffer());
};
const gameRow = async (t: T, id: number) => (await t.db.select().from(schema.games).where(eq(schema.games.id, id)))[0]!;
const iconOf = async (t: T, key = "playstation 5") => ((await (await t.api("/api/platforms")).json()) as { items: { key: string; iconUrl: string | null }[] }).items.find((p) => p.key === key)?.iconUrl;

describe("export with pictures", () => {
  it("holds your covers, banners, list covers and platform icons, and unzip programs accept it", async () => {
    const t = await app();
    const { alpha, beta, list } = await seed(t);
    const zip = await download(t);
    const files = entries(zip);
    const names = [...files.keys()].filter((n) => n.startsWith("pictures/"));
    const [platform] = await t.db.select().from(schema.platforms);
    expect(names).toEqual([
      `pictures/games/${alpha}/cover.png`,
      `pictures/games/${alpha}/banner.png`,
      `pictures/games/${beta}/banner.jpg`,
      expect.stringMatching(new RegExp(`^pictures/lists/${list}/cover-[0-9a-f-]{36}\\.png$`)),
      `pictures/platforms/${platform!.id}.png`,
      "pictures/platforms/index.json",
    ]);
    expect(files.get(`pictures/games/${alpha}/cover.png`)).toEqual(TALL);
    expect(JSON.parse(new TextDecoder().decode(files.get("pictures/platforms/index.json")))).toEqual({ [`${platform!.id}.png`]: { name: "PS5", key: "playstation 5" } });
    const readme = new TextDecoder().decode(files.get("README.txt"));
    expect(readme).toContain("platform icons (5).");
    expect(readme).toContain("choose this ZIP as it is");
    expect(readme).not.toContain("missing on the server");

    const file = join(tempDir(), "export.zip");
    writeFileSync(file, zip);
    expect(execFileSync("unzip", ["-t", file], { encoding: "utf8" })).toContain("No errors detected");
    expect(execFileSync("python3", ["-I", "-m", "zipfile", "-t", file], { encoding: "utf8" })).not.toContain("bad");
  });

  it("leaves a picture whose file is gone out, says so, and the restore counts it", async () => {
    const t = await app();
    const { beta } = await seed(t);
    rmSync(join(t.dir, "art", "custom", String(beta), "banner.jpg"));
    const zip = await download(t);
    expect([...entries(zip).keys()]).not.toContain(`pictures/games/${beta}/banner.jpg`);
    expect(new TextDecoder().decode(entries(zip).get("README.txt"))).toContain("missing on the server, so they aren't inside: 1.");
    const r = await restore(await app(), zip);
    expect(r.body.result.pictures).toEqual({ restored: 4, skipped: 1 });
  });

  it("has no pictures folder when there are none, and restoring it reports none", async () => {
    const t = await app();
    await createGame(t.db, { title: "Zz Plain" }, "ui");
    const zip = await download(t);
    expect([...entries(zip).keys()].some((n) => n.startsWith("pictures"))).toBe(false);
    const r = await restore(await app(), zip);
    expect(r.status).toBe(200);
    expect(r.body.result).toMatchObject({ games: 1, pictures: { restored: 0, skipped: 0 } });
  });

  it("warns in the README when the ZIP is more than Restore takes, and refuses one past the ZIP limits", async () => {
    const t = await app();
    const { alpha } = await seed(t);
    const cover = join(t.dir, "art", "custom", String(alpha), "cover.png");
    // A sparse file: large to look at, nothing on disk. Only the first entry of the stream is read.
    truncateSync(cover, 301 * 1024 * 1024);
    const stream = await exportZip(t.db, { today: "2026-12-12", timeZone: "UTC", dataDir: t.dir });
    const reader = stream.getReader();
    let start = "";
    for (let i = 0; i < 3; i++) start += new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(start).toContain("larger than 300 MB");
    expect(start).not.toContain("choose this ZIP as it is");

    truncateSync(cover, 4 * 1024 ** 3);
    const r = await t.api("/api/export.zip");
    expect(r.status).toBe(400);
    expect(((await r.json()) as Result).error.message).toContain("too large pictures for one ZIP");
  });

  it("breaks the download when a picture can't be read halfway", async () => {
    const t = await app();
    const { alpha } = await seed(t);
    const stream = await exportZip(t.db, { today: "2026-12-12", timeZone: "UTC", dataDir: t.dir });
    rmSync(join(t.dir, "art", "custom", String(alpha), "cover.png"));
    await expect(new Response(stream).arrayBuffer()).rejects.toThrow(/ENOENT/);
  });
});

describe("restoring an export ZIP", () => {
  it("brings everything back on a new server, pictures too", async () => {
    const a = await app();
    const { alpha, beta, list } = await seed(a);
    const before = await gameRow(a, alpha);
    const zip = await download(a);

    const b = await app();
    const r = await restore(b, zip);
    expect(r.status).toBe(200);
    expect(r.body.result).toMatchObject({ games: 2, pictures: { restored: 5, skipped: 0 } });

    expect(await served(b, `/api/games/${alpha}/art/custom?slot=cover`)).toEqual(TALL);
    expect(await served(b, `/api/games/${alpha}/art/custom?slot=banner`)).toEqual(WIDE);
    expect(await served(b, `/api/games/${beta}/art/custom?slot=banner`)).toEqual(JPEG);
    expect(await served(b, `/api/games/${alpha}/art/header`)).toEqual(WIDE);
    expect(await served(b, `/api/lists/${list}/cover`)).toEqual(LIST_PICTURE);
    expect(await served(b, (await iconOf(b))!)).toEqual(ICON);
    const after = await gameRow(b, alpha);
    expect(after.artKinds).toEqual(["hero", "header"]);
    expect(after.artVersion).toBeGreaterThan(before.artVersion);
    expect(after.updatedAt).toEqual(before.updatedAt);
  });

  it("replaces a picture changed since, under a newer address than this server or the backup had", async () => {
    const t = await app();
    const { alpha } = await seed(t);
    const zip = await download(t);
    for (const shade of [1, 2, 3]) await upload(t, `/api/games/${alpha}/art/custom?slot=cover`, png(60, 90, shade));
    const changed = (await gameRow(t, alpha)).artVersion;
    expect((await restore(t, zip)).status).toBe(200);
    expect(await served(t, `/api/games/${alpha}/art/custom?slot=cover`)).toEqual(TALL);
    expect((await gameRow(t, alpha)).artVersion).toBe(changed + 1);
  });

  it("takes a ZIP made again with a normal tool: compressed, and inside one folder", async () => {
    const a = await app();
    await seed(a);
    const files = entries(await download(a));
    const again = makeZip([
      { name: "my export/", data: new Uint8Array() },
      ...[...files].map(([name, data]) => ({ name: `my export/${name}`, data, deflate: true })),
      { name: "__MACOSX/my export/._game-tracker-backup-2026-12-12.json", data: new Uint8Array([1, 2]) },
      { name: "__MACOSX/game-tracker-backup-2026-12-12.json", data: new Uint8Array([1, 2]) },
    ]);
    const r = await restore(await app(), again);
    expect(r.status).toBe(200);
    expect(r.body.result).toMatchObject({ games: 2, pictures: { restored: 5, skipped: 0 } });
  });

  it("takes a ZIP whose folders are written with backslashes, as some Windows tools do", async () => {
    const a = await app();
    await seed(a);
    const files = entries(await download(a));
    const r = await restore(await app(), makeZip([...files].map(([name, data]) => ({ name: `export\\${name.replaceAll("/", "\\")}`, data, deflate: true }))));
    expect(r.body.result).toMatchObject({ games: 2, pictures: { restored: 5, skipped: 0 } });
  });

  it("takes a ZIP over 25 MB", async () => {
    const a = await app();
    for (let i = 0; i < 4; i++) {
      const id = (await createGame(a.db, { title: `Zz Big ${i}` }, "ui")).result.id;
      const big = new Uint8Array(7 * 1024 * 1024).fill(i);
      big.set(TALL.subarray(0, 8));
      await upload(a, `/api/games/${id}/art/custom?slot=cover`, big);
    }
    const zip = await download(a);
    expect(zip.length).toBeGreaterThan(28 * 1024 * 1024);
    const r = await restore(await app(), zip);
    expect(r.status).toBe(200);
    expect(r.body.result.pictures).toEqual({ restored: 4, skipped: 0 });
  });

  it("changes nothing when the ZIP is damaged, locked or not an export", async () => {
    const source = await app();
    const { alpha } = await seed(source);
    const zip = await download(source);
    const files = entries(zip);
    const backupName = "game-tracker-backup-2026-12-12.json";
    const cover = `pictures/games/${alpha}/cover.png`;
    const only = (name: string, change: Partial<Made>) => remake(files, (f) => (f.name === name ? { ...f, ...change } : f));
    const flip = (bytes: Uint8Array, at: number) => {
      const copy = bytes.slice();
      copy[at]! ^= 0xff;
      return copy;
    };
    const counted = new DataView(zip.slice().buffer);
    counted.setUint16(zip.length - 22 + 10, 0xffff, true);

    const cases: [string, Uint8Array, RegExp][] = [
      ["a byte changed in a picture", flip(zip, Buffer.from(zip).indexOf(Buffer.from(TALL)) + 40), /is damaged/],
      ["a byte changed in the backup", flip(zip, Buffer.from(zip).indexOf('"format"')), /is damaged/],
      ["a wrong CRC", only(cover, { crc: 1 }), /is damaged/],
      ["cut off", zip.slice(0, zip.length - 30), /is damaged/],
      ["only its start", zip.slice(0, 200), /is damaged/],
      ["a piece missing from the middle", new Uint8Array([...zip.slice(0, 500), ...zip.slice(900)]), /is damaged/],
      ["damaged compressed data", only(cover, { method: 8 }), /is damaged/],
      ["a bomb that says it is small", only(cover, { data: new Uint8Array(50 * 1024 * 1024), deflate: true, size: 100 }), /is damaged/],
      ["a backup that says it is huge", only(backupName, { size: 300 * 1024 * 1024, deflate: true }), /larger than 256 MB/],
      ["a password", only(cover, { flags: 0x0801 }), /password protected/],
      ["ZIP64", new Uint8Array(counted.buffer), /ZIP64/],
      ["an unknown compression", only(cover, { method: 12 }), /compression/],
      ["no backup", remake(files, (f) => (f.name === backupName ? null : f)), /has no backup/],
      ["two backups", makeZip([...[...files].map(([name, data]) => ({ name, data })), { name: "game-tracker-backup-2020-01-01.json", data: files.get(backupName)! }]), /more than one backup/],
      ["a backup that isn't JSON", only(backupName, { data: new TextEncoder().encode("{nope") }), /isn't a valid JSON/],
      ["a backup that isn't ours", only(backupName, { data: new TextEncoder().encode('{"hello":"world"}') }), /backup/i],
    ];

    const t = await app();
    const { alpha: mine } = await seed(t);
    await upload(t, `/api/games/${mine}/art/custom?slot=cover`, png(60, 90, 9));
    const disk = onDisk(t.dir);
    const row = await gameRow(t, mine);
    for (const [what, bytes, message] of cases) {
      const r = await restore(t, bytes);
      expect(r.status, what).toBe(400);
      expect(r.body.error.message, what).toMatch(message);
      expect(onDisk(t.dir), what).toEqual(disk);
      expect(await gameRow(t, mine), what).toEqual(row);
    }
    expect(await countGames(t.db)).toBe(2);
  });

  it("writes only what the backup's rows ask for, and only real pictures of the right kind", async () => {
    const a = await app();
    const { alpha, beta, list } = await seed(a);
    const files = entries(await download(a));
    const listName = [...files.keys()].find((n) => n.startsWith("pictures/lists/"))!;
    const evil = [
      "../evil.png",
      "/tmp/evil.png",
      "pictures/../../evil.png",
      "pictures/games/../../../evil.png",
      "..\\..\\evil.png",
      "pictures/games/999/cover.png",
      `pictures/games/${beta}/cover.png`,
      `pictures/games/${alpha}/evil.png`,
      `pictures/lists/${list}/cover-00000000-0000-0000-0000-000000000000.png`,
      "pictures/platforms/999.png",
    ];
    const zip = makeZip([
      ...[...files]
        .map(([name, data]) => {
          // Not a picture, a picture of another kind than its name, and SVG in place of one.
          if (name === `pictures/games/${alpha}/cover.png`) return { name, data: new TextEncoder().encode("<svg onload=alert(1)></svg>") };
          if (name === `pictures/games/${alpha}/banner.png`) return { name, data: JPEG };
          if (name === listName) return { name, data: new TextEncoder().encode("<!doctype html><script>1</script>") };
          if (/platforms\/\d+\.png$/.test(name)) return { name, data: png(64, 64) };
          return { name, data };
        }),
      ...evil.map((name) => ({ name, data: TALL })),
    ]);
    const root = tempDir();
    const dir = join(root, "data");
    mkdirSync(dir);
    const t = await app({ DATA_DIR: dir });
    const r = await restore(t, zip);
    expect(r.status).toBe(200);
    expect(r.body.result.pictures).toEqual({ restored: 1, skipped: 4 });
    expect(onDisk(root)).toEqual([`data/art/custom/${beta}/banner.jpg ${JPEG.length}`]);
    expect(await iconOf(t)).toBeFalsy();
  });

  it("leaves a picture that is too large out, and restores the rest", async () => {
    const a = await app();
    const { alpha } = await seed(a);
    const files = entries(await download(a));
    const zip = remake(files, (f) => (f.name === `pictures/games/${alpha}/cover.png` ? { ...f, deflate: true, size: 9 * 1024 * 1024 } : f));
    const r = await restore(await app(), zip);
    expect(r.status).toBe(200);
    expect(r.body.result.pictures).toEqual({ restored: 4, skipped: 1 });
  });

  it("writes no picture when the data itself can't be restored", async () => {
    const a = await app();
    await seed(a);
    const files = entries(await download(a));
    const name = "game-tracker-backup-2026-12-12.json";
    const backup = JSON.parse(new TextDecoder().decode(files.get(name))) as { timeSources: unknown[] };
    // Two time sources with one name pass the checks on the file, and the database refuses them.
    const source = { kind: "generic", name: "Zz Twice", enabled: true };
    backup.timeSources = [{ ...source, id: 1 }, { ...source, id: 2 }];
    files.set(name, new TextEncoder().encode(JSON.stringify(backup)));

    const t = await app();
    await createGame(t.db, { title: "Zz Stays" }, "ui");
    const r = await restore(t, remake(files));
    expect(r.status).toBe(400);
    expect(r.body.error.message).toContain("couldn't be restored");
    expect(onDisk(t.dir)).toEqual([]);
    expect(await countGames(t.db)).toBe(1);
  });

  it("keeps the restored data when a picture can't be written", async () => {
    const a = await app();
    const { alpha } = await seed(a);
    const zip = await download(a);
    const t = await app();
    // A file where the game's folder should go.
    mkdirSync(join(t.dir, "art", "custom"), { recursive: true });
    writeFileSync(join(t.dir, "art", "custom", String(alpha)), "in the way");
    const r = await restore(t, zip);
    expect(r.status).toBe(200);
    expect(r.body.result).toMatchObject({ games: 2, pictures: { restored: 3, skipped: 2 } });
  });

  it("only gives an icon to a platform that has none here", async () => {
    const a = await app();
    await seed(a);
    const zip = await download(a);
    const t = await app();
    const mine = png(128, 128, 3);
    await upload(t, "/api/platforms/icon?name=PlayStation%205", mine, "PUT");
    const r = await restore(t, zip);
    expect(r.body.result.pictures).toEqual({ restored: 4, skipped: 0 });
    expect(await served(t, (await iconOf(t))!)).toEqual(mine);

    // The row is there but its file isn't: that platform has no icon.
    rmSync(join(t.dir, "platforms"), { recursive: true });
    expect((await restore(t, zip)).body.result.pictures).toEqual({ restored: 5, skipped: 0 });
    expect(await served(t, (await iconOf(t))!)).toEqual(ICON);
  });

  it("restores a .json backup as before, with no pictures counted", async () => {
    const a = await app();
    await seed(a);
    const backup = (await (await a.api("/api/backup")).json()) as object;
    const t = await app();
    const r = await restore(t, new TextEncoder().encode(JSON.stringify(backup)), "backup.json");
    expect(r.body.result).toMatchObject({ games: 2, pictures: { restored: 0, skipped: 0 } });
    expect(existsSync(join(t.dir, "art"))).toBe(false);
  });
});

describe("the upload limits", () => {
  const MB = 1024 * 1024;
  const claims = (t: T, path: string, size: number, token = true, base = "") => {
    const headers = new Headers({ "content-type": "multipart/form-data; boundary=x", "content-length": String(size) });
    if (token) headers.set("authorization", `Bearer ${TEST_TOKEN}`);
    return t.app.request(`${base}${path}`, { method: "POST", headers, body: "--x--\r\n" });
  };

  for (const base of ["", "/games"]) {
    it(`allows a restore up to 300 MB and everything else up to 25 MB (${base || "no base path"})`, async () => {
      const t = await app({ BASE_PATH: base });
      const past = await claims(t, "/api/restore", 302 * MB, true, base);
      expect(past.status).toBe(413);
      expect(((await past.json()) as Result).error.message).toContain("larger than 300 MB. Unzip it");
      // Under the limit it gets as far as reading the (empty) form.
      expect((await claims(t, "/api/restore", 290 * MB, true, base)).status).toBe(400);
      for (const path of ["/api/import/seed", "/api/import/sheet"]) {
        const r = await claims(t, path, 26 * MB, true, base);
        expect(r.status, path).toBe(413);
        expect(((await r.json()) as Result).error.message).toBe("That upload is larger than 25 MB.");
      }
    });
  }

  it("reads nothing of a restore from someone who isn't signed in", async () => {
    const t = await app();
    expect((await claims(t, "/api/restore", 290 * MB, false)).status).toBe(401);
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({ pull: (c) => (pulled++, c.enqueue(new Uint8Array(MB))) }, { highWaterMark: 0 });
    const r = await t.app.request("/api/restore", { method: "POST", headers: { "content-type": "multipart/form-data; boundary=x" }, body, duplex: "half" } as RequestInit);
    expect(r.status).toBe(401);
    expect(pulled).toBe(0);
  });
});

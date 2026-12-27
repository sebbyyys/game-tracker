import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { platformIconKey } from "@gt/core";
import { eq, isNull, sql } from "drizzle-orm";
import { record } from "../activity.ts";
import { games, platforms } from "../db/schema.ts";
import type { Db } from "../db/client.ts";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { apiError } from "../http/errors.ts";
import { errorResponses, json } from "../http/schemas.ts";
import { ValidationError } from "../services/errors.ts";

const TAG = "Platforms";
export const MAX_PLATFORM_ICON_BYTES = 200 * 1024;
export const PLATFORM_ICON_SIZE = 128;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const PlatformItem = z
  .object({
    key: z.string().openapi({ description: "Canonical key: \"PS5\" and \"PlayStation 5\" share one." }),
    name: z.string().openapi({ description: "The spelling used most often by your games (or the uploaded name)." }),
    games: z.number().int().openapi({ description: "Games (not deleted) on this platform." }),
    iconUrl: z.string().nullable().openapi({ description: "Same-origin URL of the uploaded icon, or null to use the built-in one." }),
  })
  .openapi("PlatformItem");

export const platformIconDir = (dataDir: string) => path.join(dataDir, "platforms");

/** Stores a checked PNG as a platform's icon: its row, then `<row id>.png`. The caller then puts `file` in iconPath. */
export async function writePlatformIcon(db: Db, dataDir: string, name: string, key: string, bytes: Uint8Array): Promise<{ id: number; file: string }> {
  const [row] = await db
    .insert(platforms)
    .values({ name, nameKey: key })
    .onConflictDoUpdate({ target: platforms.nameKey, set: { name, updatedAt: new Date() } })
    .returning();
  const dir = platformIconDir(dataDir);
  await mkdir(dir, { recursive: true });
  const file = `${row!.id}.png`;
  const tmp = path.join(dir, `${file}.${process.pid}.tmp`);
  await writeFile(tmp, bytes);
  await rename(tmp, path.join(dir, file));
  return { id: row!.id, file };
}

/** Checks the bytes are a PNG of the size the app stores. Throws a message safe to show. */
export function checkPlatformPng(bytes: Uint8Array): void {
  if (bytes.byteLength > MAX_PLATFORM_ICON_BYTES) throw new ValidationError("That icon is larger than 200 KB. Use a smaller picture.");
  if (bytes.byteLength < 33 || PNG_MAGIC.some((b, i) => bytes[i] !== b)) throw new ValidationError("The icon must be a PNG. The app converts other pictures in your browser before sending.");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(12) !== 0x49484452) throw new ValidationError("That PNG file is damaged.");
  const w = dv.getUint32(16);
  const h = dv.getUint32(20);
  if (w !== PLATFORM_ICON_SIZE || h !== PLATFORM_ICON_SIZE) throw new ValidationError(`The icon must be ${PLATFORM_ICON_SIZE} by ${PLATFORM_ICON_SIZE} pixels (it is ${w} by ${h}).`);
}

export function registerPlatformRoutes(app: OpenAPIHono<AppEnv>) {
  const urlOf = (basePath: string, id: number, v: Date) => `${basePath}/api/platforms/icon/${id}?v=${v.getTime()}`;

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/platforms",
      tags: [TAG],
      summary: "Platforms in use, with any icon you uploaded",
      description: "Merges the platform text of your games with uploaded icons. Platforms with the same canonical key (PS5 and PlayStation 5) are one entry.",
      responses: { 200: json(z.object({ items: z.array(PlatformItem) })), 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      const used = await db
        .select({ name: games.platform, n: sql<number>`count(*)::int` })
        .from(games)
        .where(isNull(games.deletedAt))
        .groupBy(games.platform);
      const icons = await db.select().from(platforms);
      const by = new Map<string, { key: string; name: string; best: number; games: number; iconUrl: string | null }>();
      for (const r of used) {
        const name = r.name?.trim();
        if (!name) continue;
        const key = platformIconKey(name);
        const e = by.get(key) ?? { key, name, best: 0, games: 0, iconUrl: null };
        e.games += r.n;
        if (r.n > e.best) {
          e.best = r.n;
          e.name = name;
        }
        by.set(key, e);
      }
      for (const p of icons) {
        const e = by.get(p.nameKey) ?? { key: p.nameKey, name: p.name, best: 0, games: 0, iconUrl: null };
        if (p.iconPath) e.iconUrl = urlOf(env.BASE_PATH, p.id, p.updatedAt);
        by.set(p.nameKey, e);
      }
      const items = [...by.values()]
        .map(({ key, name, games: n, iconUrl }) => ({ key, name, games: n, iconUrl }))
        .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
      return c.json({ items }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/platforms/icon",
      tags: [TAG],
      summary: "Set a platform's own icon",
      description: "Send a 128 by 128 PNG of at most 200 KB, as multipart/form-data (field \"file\") or a raw image/png body, with the platform name in ?name=. The app shrinks and converts your picture in the browser first. It replaces the built-in icon for that platform.",
      request: { query: z.object({ name: z.string().trim().min(1, "Give the platform name.").max(80) }) },
      responses: { 200: json(PlatformItem), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      const { name } = c.req.valid("query");
      const ct = (c.req.header("content-type") ?? "").toLowerCase();
      let bytes: Uint8Array;
      if (ct.includes("multipart/form-data")) {
        const file = (await c.req.formData().catch(() => null))?.get("file");
        if (!(file instanceof File)) throw new ValidationError("Choose an image file to upload.");
        if (file.size > MAX_PLATFORM_ICON_BYTES) throw new ValidationError("That icon is larger than 200 KB. Use a smaller picture.");
        bytes = new Uint8Array(await file.arrayBuffer());
      } else if (ct.startsWith("image/")) {
        bytes = new Uint8Array(await c.req.arrayBuffer());
      } else throw new ValidationError("Send the icon as an image file.");
      checkPlatformPng(bytes);

      const key = platformIconKey(name);
      const { id, file } = await writePlatformIcon(db, env.DATA_DIR, name, key, bytes);
      const stamp = new Date();
      await db.transaction(async (tx) => {
        await tx.update(platforms).set({ iconPath: file, updatedAt: stamp }).where(eq(platforms.id, id));
        await record(tx, { action: "platform.icon", summary: `Set the icon for ${name}`, undo: null, source: sourceOf(c.get("auth")) });
      });
      const used = await db.select({ name: games.platform, n: sql<number>`count(*)::int` }).from(games).where(isNull(games.deletedAt)).groupBy(games.platform);
      const count = used.reduce((t, r) => (r.name && platformIconKey(r.name) === key ? t + r.n : t), 0);
      return c.json({ key, name, games: count, iconUrl: urlOf(env.BASE_PATH, id, stamp) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/platforms/icon",
      tags: [TAG],
      summary: "Go back to the built-in icon for a platform",
      request: { query: z.object({ name: z.string().trim().min(1).max(80) }) },
      responses: { 200: json(z.object({ ok: z.literal(true), removed: z.boolean() })), 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, env } = c.get("deps");
      const { name } = c.req.valid("query");
      const key = platformIconKey(name);
      const [row] = await db.select().from(platforms).where(eq(platforms.nameKey, key));
      if (!row) return c.json({ ok: true as const, removed: false }, 200);
      await rm(path.join(platformIconDir(env.DATA_DIR), `${row.id}.png`), { force: true });
      await db.transaction(async (tx) => {
        await tx.delete(platforms).where(eq(platforms.id, row.id));
        await record(tx, { action: "platform.icon", summary: `Removed the icon for ${row.name}`, undo: null, source: sourceOf(c.get("auth")) });
      });
      return c.json({ ok: true as const, removed: true }, 200);
    },
  );

  app.get("/api/platforms/icon/:id", async (c) => {
    const { db, env } = c.get("deps");
    const id = Number(c.req.param("id"));
    const [row] = Number.isInteger(id) ? await db.select().from(platforms).where(eq(platforms.id, id)) : [];
    if (!row?.iconPath) return c.json(apiError("not_found", "No icon for that platform."), 404);
    try {
      const bytes = await readFile(path.join(platformIconDir(env.DATA_DIR), path.basename(row.iconPath)));
      return new Response(new Uint8Array(bytes), {
        headers: { "content-type": "image/png", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" },
      });
    } catch {
      return c.json(apiError("not_found", "No icon for that platform."), 404);
    }
  });
}

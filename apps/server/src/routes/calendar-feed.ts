/**
 * Release dates in your own calendar app: a feed behind a private link (a calendar app can't sign in), the same calendar as a
 * one-off download, and making or clearing the link. The key in the link is treated like the two-step secret: it is only ever
 * sent to its owner, and is never in backups, exports, the activity log, the profile or the server's log.
 */
import { createHash, randomBytes } from "node:crypto";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { eq, isNotNull } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { buildReleaseIcs } from "@gt/core";
import { record } from "../activity.ts";
import { blockedMinutes, recordFail } from "../auth/limiter.ts";
import { clientIp, hasValidToken } from "../auth/middleware.ts";
import { safeEqual } from "../auth/password.ts";
import { findUserById, type UserRow } from "../auth/users.ts";
import type { Db } from "../db/client.ts";
import { users } from "../db/schema.ts";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { apiError, safePath } from "../http/errors.ts";
import { errorResponses, json } from "../http/schemas.ts";
import { CALENDAR_PAST_DAYS, listCalendarReleases } from "../notify/releases.ts";
import { NotFoundError } from "../services/errors.ts";

const TAG = "Releases";
const CALENDAR_NAME = "Game releases";
const TYPE = "text/calendar; charset=utf-8";
const FILE = /^([A-Za-z0-9_-]{43})\.ics$/;
const WHAT = `Tracked games (not deleted or completed) with an exact release date from ${CALENDAR_PAST_DAYS} days ago onwards, one all-day event each, with the title and whether it is on your wishlist, in your backlog or being played. Nothing else about a game is included.`;

const Only = z.enum(["wishlist"]).optional().openapi({ param: { name: "only", in: "query" }, description: "`wishlist`: only the games you don't own yet." });
const CalendarFile = { content: { "text/calendar": { schema: z.string() } } };

const Link = z
  .object({
    key: z.string().nullable().openapi({ description: "The secret part of the feed's address, `/api/calendar/feed/{key}.ics`, or null when there is no link." }),
    appUrl: z.string().nullable().openapi({ description: "APP_URL, the app's public address, when it is set: the link to subscribe to starts there." }),
  })
  .openapi("CalendarLink");

/** The feed's address is a secret: it is never sent on as a referrer, and nothing should index it. */
export const feedHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  c.res.headers.set("referrer-policy", "no-referrer");
  c.res.headers.set("x-robots-tag", "noindex");
};

/** Is this the key of one of the (few) accounts? Compared here, so a key is never part of a query that could be logged. */
async function isKey(db: Db, key: string): Promise<boolean> {
  const rows = await db.select({ key: users.calendarKey }).from(users).where(isNotNull(users.calendarKey));
  return rows.map((r) => safeEqual(r.key!, key)).includes(true);
}

/** Whether an If-None-Match header names this ETag (compression sends it back as a weak one). */
const matches = (header: string | undefined, etag: string) => !!header && header.split(",").some((t) => t.trim().replace(/^W\//, "") === etag);

export function registerCalendarFeedRoutes(app: OpenAPIHono<AppEnv>) {
  // Registered by hand: the path has ".ics" after the key, and the answer doesn't go through the request checks.
  app.openAPIRegistry.registerPath({
    method: "get",
    path: "/api/calendar/feed/{key}.ics",
    tags: [TAG],
    summary: "Release dates as a calendar feed (no sign-in)",
    description: `For a calendar app to subscribe to. No sign-in: the key in the address is the secret (make one with POST /api/calendar/link). A wrong or replaced key answers 404, and many wrong ones from one address 429. Sends an ETag and answers 304 to If-None-Match. ${WHAT}`,
    security: [],
    request: { params: z.object({ key: z.string().openapi({ description: "The key from GET /api/calendar/link." }) }), query: z.object({ only: Only }) },
    responses: { 200: { description: "The calendar (RFC 5545).", ...CalendarFile }, 304: { description: "Not changed since the ETag sent." }, 400: errorResponses[400], 404: errorResponses[404], 429: { ...errorResponses[400], description: "Too many wrong keys from this address" } },
  });

  app.get("/api/calendar/feed/:file", async (c) => {
    const { db, today } = c.get("deps");
    const key = FILE.exec(c.req.param("file"))?.[1];
    if (!key || !(await isKey(db, key))) {
      // Only wrong keys are limited: the right one works whatever others behind the same address have tried.
      const bucket = `calendar:${clientIp(c)}`;
      const wait = blockedMinutes(bucket);
      if (wait > 0) return c.json(apiError("rate_limited", `Too many wrong attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`), 429);
      recordFail(bucket);
      return c.json(apiError("not_found", `There's no API route for ${c.req.method} ${safePath(c.req.path)}.`), 404);
    }
    const only = c.req.query("only");
    if (only !== undefined && only !== "wishlist") return c.json(apiError("validation", 'The only value "only" takes is "wishlist".'), 400);
    const body = buildReleaseIcs(await listCalendarReleases(db, today(), { wishlistOnly: only === "wishlist" }), { name: CALENDAR_NAME });
    const etag = `"${createHash("sha256").update(body).digest("base64url")}"`;
    const headers = { "cache-control": "private, no-cache", etag };
    if (matches(c.req.header("if-none-match"), etag)) return c.body(null, 304, headers);
    return c.body(body, 200, { ...headers, "content-type": TYPE });
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/calendar/releases.ics",
      tags: [TAG],
      summary: "Download release dates as a calendar file",
      description: `A one-off \`game-releases.ics\` to import into a calendar; it doesn't update by itself. ${WHAT}`,
      request: { query: z.object({ only: Only }) },
      responses: { 200: { description: "The calendar (RFC 5545).", ...CalendarFile }, 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => {
      const { db, today } = c.get("deps");
      const events = await listCalendarReleases(db, today(), { wishlistOnly: c.req.valid("query").only === "wishlist" });
      return c.body(buildReleaseIcs(events, { name: CALENDAR_NAME }), 200, { "content-type": TYPE, "content-disposition": 'attachment; filename="game-releases.ics"' });
    },
  );

  /** The account whose link this is. The link belongs to the person, so the API token may not read, make or clear it. */
  async function owner(c: Context<AppEnv>): Promise<UserRow> {
    const { db, env } = c.get("deps");
    const auth = c.get("auth");
    if (auth.via === "token" || hasValidToken(c, env.API_TOKEN)) {
      throw new HTTPException(403, { message: "The API token can't see or change the calendar link. Use the app in your browser." });
    }
    const u = auth.userId != null ? await findUserById(db, auth.userId) : null;
    if (!u) throw new NotFoundError("There's no account for this request.");
    return u;
  }

  const linkOf = (c: Context<AppEnv>, key: string | null) => ({ key, appUrl: c.get("deps").env.APP_URL ?? null });

  async function setKey(c: Context<AppEnv>, u: UserRow, key: string | null, summary: string) {
    try {
      await c.get("deps").db.transaction(async (tx) => {
        await tx.update(users).set({ calendarKey: key }).where(eq(users.id, u.id));
        await record(tx, { action: "profile.calendar", summary, undo: null, source: sourceOf(c.get("auth")) });
      });
    } catch (e) {
      // A failed query's error repeats its values, the new key among them, and errors are logged: only the reason goes on.
      throw new Error(`Couldn't save the calendar link: ${((e as Error).cause as Error | undefined)?.message ?? "the database refused it"}`);
    }
  }

  const linkResponses = { 200: json(Link), 401: errorResponses[401], 403: { ...errorResponses[401], description: "The API token can't use this" } };

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/calendar/link",
      tags: [TAG],
      summary: "Your calendar link",
      description: "Bearer API tokens can't use this.",
      responses: linkResponses,
    }),
    async (c) => c.json(linkOf(c as never, (await owner(c as never)).calendarKey), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/calendar/link",
      tags: [TAG],
      summary: "Make a calendar link",
      description: "Makes a new secret key. A link made before stops working in every calendar that uses it. Bearer API tokens can't use this.",
      responses: linkResponses,
    }),
    async (c) => {
      const u = await owner(c as never);
      const key = randomBytes(32).toString("base64url");
      await setKey(c as never, u, key, u.calendarKey ? "Made a new calendar link" : "Made a calendar link");
      return c.json(linkOf(c as never, key), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/calendar/link",
      tags: [TAG],
      summary: "Turn off your calendar link",
      description: "The link stops working in every calendar that uses it. Bearer API tokens can't use this.",
      responses: linkResponses,
    }),
    async (c) => {
      const u = await owner(c as never);
      if (u.calendarKey) await setKey(c as never, u, null, "Turned off the calendar link");
      return c.json(linkOf(c as never, null), 200);
    },
  );
}

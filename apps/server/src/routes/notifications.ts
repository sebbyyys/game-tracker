import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv } from "../http/context.ts";
import { errorResponses, IdParam, json } from "../http/schemas.ts";
import { NotFoundError } from "../services/errors.ts";
import { sendDigest } from "../notify/nudges.ts";
import { listNotifications, markAllRead, markRead } from "../notify/notifier.ts";

const TAG = "Notifications";

const NotificationModel = z
  .object({
    id: z.number().int(),
    kind: z.enum(["price_drop", "release", "test", "backup", "stale", "digest"]),
    gameId: z.number().int().nullable(),
    title: z.string(),
    body: z.string(),
    url: z.string().nullable().openapi({ description: "An in-app path like /wishlist, or an external store link." }),
    createdAt: z.string(),
    readAt: z.string().nullable(),
    channels: z.array(z.string()).openapi({ description: "Where it was also sent." }),
  })
  .openapi("Notification");

const ChannelsModel = z
  .object({ ntfy: z.boolean(), discord: z.boolean(), webhook: z.boolean() })
  .openapi("NotificationChannels", { description: "Which push channels are set up on the server. The addresses are never returned." });
const Channel = z.enum(["ntfy", "discord", "webhook"]);

const none = z.null();

export function registerNotificationRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/notifications",
      tags: [TAG],
      summary: "The notification inbox",
      description: "Newest first, at most 200. `unread` counts every unread one, even with `unread=1` (which lists only those).",
      request: { query: z.object({ unread: z.enum(["1", "true", "0", "false"]).optional() }) },
      responses: { 200: json(z.object({ items: z.array(NotificationModel), unread: z.number().int() })), 401: errorResponses[401] },
    }),
    async (c) => {
      const { unread } = c.req.valid("query");
      return c.json(await listNotifications(c.get("deps").db, unread === "1" || unread === "true"), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/notifications/channels",
      tags: [TAG],
      summary: "Which push channels are set up",
      description: "ntfy (NTFY_URL), Discord (DISCORD_WEBHOOK_URL) and your own webhook (WEBHOOK_URL) are set in the server's environment. Only yes or no is returned.",
      responses: { 200: json(ChannelsModel), 401: errorResponses[401] },
    }),
    async (c) => c.json(c.get("deps").notifier!.channels(), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/notifications/test",
      tags: [TAG],
      summary: "Send a test notification",
      description: "Stores a test notification and sends it to each channel that is set up (the webhook gets an event called \"test\"). `sent` lists the channels that took it, `failed` the ones that didn't.",
      responses: {
        200: json(z.object({ result: z.object({ id: z.number().int(), sent: z.array(Channel), failed: z.array(Channel) }), activityId: none })),
        401: errorResponses[401],
      },
    }),
    async (c) => {
      const r = await c.get("deps").notifier!.notify({ kind: "test", title: "Test notification", body: "If you can read this, notifications from Game Tracker reach you.", url: "/" });
      return c.json({ result: r, activityId: null }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/notifications/test-digest",
      tags: [TAG],
      summary: "Send a digest now",
      description: "Builds the weekly digest for this week so far, stores it in the inbox and sends it to each channel that is set up.",
      responses: {
        200: json(z.object({ result: z.object({ id: z.number().int(), sent: z.array(Channel), failed: z.array(Channel) }), activityId: none })),
        401: errorResponses[401],
      },
    }),
    async (c) => {
      const d = c.get("deps");
      return c.json({ result: await sendDigest(d.db, d.notifier!, d.today(), true), activityId: null }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/notifications/read-all",
      tags: [TAG],
      summary: "Mark every notification read",
      responses: { 200: json(z.object({ result: z.object({ count: z.number().int() }), activityId: none })), 401: errorResponses[401] },
    }),
    async (c) => c.json({ result: { count: await markAllRead(c.get("deps").db) }, activityId: null }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/notifications/{id}/read",
      tags: [TAG],
      summary: "Mark a notification read",
      request: { params: IdParam },
      responses: { 200: json(z.object({ result: NotificationModel, activityId: none })), 401: errorResponses[401], 404: errorResponses[404] },
    }),
    async (c) => {
      const row = await markRead(c.get("deps").db, c.req.valid("param").id);
      if (!row) throw new NotFoundError("That notification doesn't exist (it may have been cleared).");
      return c.json({ result: row, activityId: null }, 200);
    },
  );
}

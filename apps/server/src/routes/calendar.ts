/** The play calendar: minutes per day and game, from the play sessions (Steam days and hand-logged time together). */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { PLAY_SOURCES, buildCalendar, checkCalendarRange, CALENDAR_MAX_DAYS, type PlayCalendarRow } from "@gt/core";
import { and, asc, eq, gte, isNull, lte } from "drizzle-orm";
import { games, playSessions, playthroughs } from "../db/schema.ts";
import type { AppEnv } from "../http/context.ts";
import { HoursModel } from "../http/models.ts";
import { ArtPrefsModel, errorResponses, IsoDate, json } from "../http/schemas.ts";
import { ValidationError } from "../services/errors.ts";
import { artPrefsOf } from "../db/mappers.ts";

const { 400: e400, 401: e401 } = errorResponses;

const EntryModel = z.object({
  id: z.number().int(),
  playthroughId: z.number().int(),
  minutes: z.number().int(),
  source: z.enum(PLAY_SOURCES),
  note: z.string().nullable(),
  hours: HoursModel.optional(),
});
const GameModel = z.object({
  gameId: z.number().int(),
  title: z.string(),
  platform: z.string().nullable(),
  status: z.enum(["backlog", "playing", "completed"]),
  artVersion: z.number().int(),
  artKinds: z.array(z.string()).openapi({ description: "Art on file (\"header\", \"hero\"); build the picture URL from gameId, kind and artVersion." }),
  artPrefs: ArtPrefsModel.nullable().optional(),
  minutes: z.number().int(),
  steamMin: z.number().int(),
  manualMin: z.number().int(),
  playthroughId: z.number().int().openapi({ description: "The playthrough with the newest entry that day." }),
  entries: z.array(EntryModel),
});
const CalendarModel = z
  .object({
    from: z.string(),
    to: z.string(),
    days: z.array(z.object({ date: z.string().openapi({ format: "date" }), minutes: z.number().int(), games: z.array(GameModel) })).openapi({ description: "Only days with play, oldest first." }),
    totalMin: z.number().int(),
    daysPlayed: z.number().int(),
  })
  .openapi("SessionCalendar");

export function registerCalendarRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/calendar",
      tags: ["Play time"],
      summary: "Play time per day and game",
      description: `Minutes played on each day in a date range (inclusive, at most ${CALENDAR_MAX_DAYS} days), one entry per game per day with the Steam and hand-logged split. Only days with play are listed. \`gameId\` narrows it to one game.`,
      request: { query: z.object({ from: IsoDate, to: IsoDate, gameId: z.coerce.number().int().positive().optional() }) },
      responses: { 200: json(CalendarModel), 400: e400, 401: e401 },
    }),
    async (c) => {
      const { from, to, gameId } = c.req.valid("query");
      const bad = checkCalendarRange(from, to);
      if (bad) throw new ValidationError(bad);
      const rows = await c
        .get("deps")
        .db.select({
          id: playSessions.id,
          playthroughId: playSessions.playthroughId,
          gameId: games.id,
          title: games.title,
          platform: games.platform,
          status: games.status,
          artVersion: games.artVersion,
          artKinds: games.artKinds,
          customCover: games.customCover,
          customBanner: games.customBanner,
          coverFocus: games.coverFocus,
          bannerFocus: games.bannerFocus,
          artFetched: games.artFetched,
          playedOn: playSessions.playedOn,
          minutes: playSessions.minutes,
          source: playSessions.source,
          note: playSessions.note,
          hours: playSessions.hours,
        })
        .from(playSessions)
        .innerJoin(playthroughs, eq(playthroughs.id, playSessions.playthroughId))
        .innerJoin(games, eq(games.id, playthroughs.gameId))
        .where(and(isNull(games.deletedAt), gte(playSessions.playedOn, from), lte(playSessions.playedOn, to), gameId != null ? eq(games.id, gameId) : undefined))
        .orderBy(asc(playSessions.playedOn), asc(playSessions.id));
      const withPrefs = rows.map(({ customCover, customBanner, coverFocus, bannerFocus, artFetched, ...r }) => ({ ...r, artPrefs: artPrefsOf({ customCover, customBanner, coverFocus, bannerFocus, artFetched }) }));
      return c.json(buildCalendar(withPrefs as PlayCalendarRow[], from, to), 200);
    },
  );
}

import { z } from "@hono/zod-openapi";
import { parseDuration } from "@gt/core";

/**
 * Shared OpenAPI/zod schemas. Durations are integer minutes; inputs also accept strings like "23h 50m".
 * A bare number in the API is MINUTES (unlike the UI duration field, where a bare number means hours).
 */
export const ArtFocusModel = z
  .object({
    x: z.number().min(0).max(100).openapi({ description: "Percent across the picture." }),
    y: z.number().min(0).max(100).openapi({ description: "Percent down the picture." }),
    zoom: z.number().min(1).max(2),
    fit: z.enum(["fill", "whole"]).openapi({ description: "fill: crop the picture to the spot around x and y. whole: show all of it over a blurred backdrop." }),
  })
  .openapi("ArtFocus");

export const ArtPrefsModel = z
  .object({
    cover: z.boolean().openapi({ description: "You have your own tall picture." }),
    banner: z.boolean().openapi({ description: "You have your own wide picture." }),
    coverFocus: ArtFocusModel.nullable(),
    bannerFocus: ArtFocusModel.nullable(),
    fetched: z.array(z.enum(["tall", "wide"])).openapi({ description: "With a picture of your own: the shapes of fetched art still on file for the other spots." }),
  })
  .openapi("ArtPrefs");

export const Minutes = z.number().int().min(0).openapi({ description: "Duration in whole minutes", example: 1430 });

export const DurationInput = z
  // Union first, parse after: a transform inside a union branch would hide parseDuration's hint behind "Invalid input".
  .union([z.number().int().min(0), z.string()])
  .transform((v, ctx) => {
    if (typeof v === "number") return v;
    const r = parseDuration(v);
    if (!r.ok) {
      ctx.addIssue({ code: "custom", message: r.error });
      return z.NEVER;
    }
    return r.minutes;
  })
  .openapi({
    description: 'Minutes as an integer, or a string such as "23h 50m", "23h", "50m", "23:50" or "23.5" (hours).',
    example: "1h 30m",
  });

export const NullableDurationInput = DurationInput.nullable();

export const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date format yyyy-mm-dd.")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "That date doesn't exist.")
  .openapi({ example: "2026-12-12", format: "date" });

export const IdParam = z.object({
  id: z.coerce.number().int().positive().openapi({ param: { name: "id", in: "path" }, example: 1 }),
});

export const ErrorSchema = z
  .object({ error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }) })
  .openapi("Error");

/** Standard error responses to spread into a route's `responses`. */
export const errorResponses = {
  400: { description: "Invalid input", content: { "application/json": { schema: ErrorSchema } } },
  401: { description: "Not signed in / missing or wrong bearer token", content: { "application/json": { schema: ErrorSchema } } },
  404: { description: "Not found", content: { "application/json": { schema: ErrorSchema } } },
  409: { description: "Conflict with the current state", content: { "application/json": { schema: ErrorSchema } } },
} as const;

export const json = <T extends z.ZodType>(schema: T, description = "OK") => ({
  description,
  content: { "application/json": { schema } },
});

/** Every mutation response carries the activity id so the UI can offer Undo. */
export const mutation = <T extends z.ZodType>(schema: T) =>
  z.object({ result: schema, activityId: z.number().int().openapi({ description: "Pass to POST /api/activity/{id}/undo to undo this change." }) });

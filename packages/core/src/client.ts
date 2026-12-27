/**
 * Client-safe entry (`@gt/core`): pure helpers, types and calculations. Nothing here may import zod, so the
 * web bundle stays free of it. Anything that builds a zod schema lives behind `@gt/core/server` (index.ts).
 */
export * from "./types.ts";
export * from "./titles.ts";
export * from "./tags.ts";
export * from "./names.ts";
export * from "./money.ts";
export * from "./durations.ts";
export * from "./dates.ts";
export * from "./format.ts";
export * from "./platforms.ts";
export * from "./limits.ts";
export * from "./art.ts";
export * from "./calc/index.ts";
export * from "./import/steam-licences.ts";
export * from "./import/steam-licence-list.ts";
// Types only (erased at build time, so zod is not pulled in).
export type * from "./import/seed.ts";

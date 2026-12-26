import { MAX_RESTORE_BYTES, RESTORE_TOO_LARGE } from "@gt/core";
import { OpenAPIHono } from "@hono/zod-openapi";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import { requireAuth } from "./auth/middleware.ts";
import { detailsFor } from "./enrich/details.ts";
import type { AppDeps, AppEnv } from "./http/context.ts";
import { compression } from "./http/compress.ts";
import { onError, validationHook, apiError, safePath } from "./http/errors.ts";
import { registerAchievementsRoutes } from "./routes/achievements.ts";
import { registerActivityRoutes } from "./routes/activity.ts";
import { registerAuthRoutes } from "./routes/auth.ts";
import { registerOidcRoutes } from "./routes/oidc.ts";
import { registerCalendarRoutes } from "./routes/calendar.ts";
import { feedHeaders, registerCalendarFeedRoutes } from "./routes/calendar-feed.ts";
import { registerCommandRoutes } from "./routes/command.ts";
import { registerDataRoutes } from "./routes/data.ts";
import { registerDataCheckRoutes } from "./routes/data-check.ts";
import { registerImportTemplateRoutes } from "./import/template.ts";
import { registerDocsRoutes } from "./routes/docs.ts";
import { registerEnrichRoutes } from "./routes/enrich.ts";
import { registerGameInfoRoutes } from "./routes/gameinfo.ts";
import { registerNewsRoutes } from "./routes/news.ts";
import { registerGamesRoutes } from "./routes/games.ts";
import { registerLookupRoutes } from "./routes/lookup.ts";
import { registerSearchRoutes } from "./routes/search.ts";
import { registerSettingsRoutes } from "./routes/settings.ts";
import { registerSetupRoutes } from "./routes/setup.ts";
import { registerStatsRoutes } from "./routes/stats.ts";
import { registerTagRoutes } from "./routes/tags.ts";
import { registerPeopleRoutes } from "./routes/people.ts";
import { registerInsightRoutes } from "./routes/insights.ts";
import { registerLicenceRoutes } from "./routes/licences.ts";
import { registerListRoutes } from "./routes/lists.ts";
import { registerProfileRoutes } from "./routes/profile.ts";
import { registerPlatformRoutes } from "./routes/platforms.ts";
import { registerPlayniteRoutes } from "./routes/playnite.ts";
import { registerSteamRoutes } from "./routes/steam.ts";
import { registerSuggestionRoutes } from "./routes/suggestions.ts";
import { registerTimeRoutes } from "./routes/time.ts";
import { registerTokenRoutes } from "./routes/tokens.ts";
import { Notifier, notifierConfigFromEnv } from "./notify/notifier.ts";
import { registerNotificationRoutes } from "./routes/notifications.ts";
import { registerRelatedRoutes } from "./routes/related.ts";
import { registerReleaseRoutes } from "./routes/releases.ts";
import { registerWishlistRoutes } from "./routes/wishlist.ts";

/**
 * Builds the HTTP app. Everything lives under BASE_PATH ("" for a subdomain, "/games" for a subpath).
 * Static UI serving is attached in main.ts so tests can run the API alone.
 */
export function createApp(given: AppDeps) {
  const deps: AppDeps = { ...given, notifier: given.notifier ?? new Notifier({ db: given.db, ...notifierConfigFromEnv(given.env) }) };
  const api = new OpenAPIHono<AppEnv>({ defaultHook: validationHook as never });
  api.onError(onError);
  api.use("*", async (c, next) => {
    c.set("deps", deps);
    await next();
  });
  // Before secureHeaders, so these are set after it and win.
  api.use("/api/calendar/feed/*", feedHeaders);
  api.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: "same-origin",
    }),
  );

  // Brotli/gzip for JSON and other text over ~1 KB. (The UI's static files are precompressed; see main.ts.)
  api.use("*", compression());

  api.get("/healthz", async (c) => {
    try {
      await deps.ping();
      return c.json({ status: "ok", version: deps.version, today: deps.today() });
    } catch (e) {
      console.error(`healthz: database unreachable: ${(e as Error).message}`);
      return c.json({ status: "error", message: "Database unreachable" }, 503);
    }
  });

  // Uploads stop at 25 MB, except a restore: an export with its pictures can be far larger. Its own limit comes after
  // sign-in, so nobody signed out gets a large body read.
  const restorePath = `${deps.env.BASE_PATH}/api/restore`;
  const uploadLimit = bodyLimit({ maxSize: 25 * 1024 * 1024, onError: (c) => c.json(apiError("too_large", "That upload is larger than 25 MB."), 413) });
  api.use("/api/*", (c, next) => (c.req.path === restorePath ? next() : uploadLimit(c, next)));
  api.use("/api/*", requireAuth);
  // The extra megabyte is for the form around the file.
  api.use("/api/restore", bodyLimit({ maxSize: MAX_RESTORE_BYTES + 1024 * 1024, onError: (c) => c.json(apiError("too_large", RESTORE_TOO_LARGE), 413) }));
  api.use("/api/*", async (c, next) => {
    await next();
    if (!c.res.headers.has("cache-control")) c.res.headers.set("cache-control", "no-store");
  });
  // Any successful change may have added games (create, import, promote, restore): let the art lookup check now.
  api.use("/api/*", async (c, next) => {
    await next();
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.res.status < 400) {
      deps.enricher?.kick();
      detailsFor(deps.db)?.kick();
    }
  });

  registerAuthRoutes(api);
  registerOidcRoutes(api);
  registerProfileRoutes(api);
  registerTokenRoutes(api);
  registerPlatformRoutes(api);
  registerGamesRoutes(api);
  registerRelatedRoutes(api);
  registerTagRoutes(api);
  registerPeopleRoutes(api);
  registerListRoutes(api);
  registerStatsRoutes(api);
  registerInsightRoutes(api);
  registerCalendarRoutes(api);
  registerCalendarFeedRoutes(api);
  registerAchievementsRoutes(api);
  registerLookupRoutes(api);
  registerSearchRoutes(api);
  registerSettingsRoutes(api);
  registerSetupRoutes(api);
  registerActivityRoutes(api);
  registerDataRoutes(api);
  registerDataCheckRoutes(api);
  registerImportTemplateRoutes(api);
  registerSteamRoutes(api);
  registerPlayniteRoutes(api);
  registerLicenceRoutes(api);
  registerSuggestionRoutes(api);
  registerTimeRoutes(api);
  registerEnrichRoutes(api);
  registerWishlistRoutes(api);
  registerNotificationRoutes(api);
  registerReleaseRoutes(api);
  registerCommandRoutes(api);
  registerGameInfoRoutes(api);
  registerNewsRoutes(api);
  registerDocsRoutes(api);

  api.notFound((c) =>
    c.req.path.includes("/api/")
      ? c.json(apiError("not_found", `There's no API route for ${c.req.method} ${safePath(c.req.path)}.`), 404)
      : c.text("Not found", 404),
  );

  if (!deps.env.BASE_PATH) return api;
  const root = new Hono();
  root.route(deps.env.BASE_PATH, api);
  root.get("/healthz", (c) => c.redirect(`${deps.env.BASE_PATH}/healthz`));
  return root;
}
